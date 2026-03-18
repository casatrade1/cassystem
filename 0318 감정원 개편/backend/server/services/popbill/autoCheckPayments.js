async function autoCheckPayments({ pool, popbillService, type }) {
  const isDeposit = type === "deposit";
  const label = isDeposit ? "입금" : "정산";

  const conn = await pool.getConnection();

  try {
    // pending 건수 조회
    const query = isDeposit
      ? `SELECT dt.*, u.email, u.phone, u.company_name, ua.account_type
         FROM deposit_transactions dt
         JOIN users u ON dt.user_id = u.id
         JOIN user_accounts ua ON ua.user_id = dt.user_id
         WHERE dt.status = 'pending' AND dt.retry_count < 12 
           AND dt.depositor_name IS NOT NULL AND dt.depositor_name != ''
         ORDER BY dt.created_at ASC 
         LIMIT 100`
      : `SELECT ds.*, u.business_number, u.company_name, u.email, u.phone
         FROM daily_settlements ds
         JOIN users u ON ds.user_id = u.id
         WHERE ds.payment_status = 'pending' AND ds.retry_count < 12
           AND ds.depositor_name IS NOT NULL AND ds.depositor_name != ''
         ORDER BY ds.settlement_date ASC
         LIMIT 100`;

    const [pendingItems] = await conn.query(query);
    console.log(`\n[${label} 자동확인] ${pendingItems.length}건 처리 시작`);

    for (const item of pendingItems) {
      try {
        await conn.beginTransaction();

        const startDate = new Date(
          isDeposit ? item.created_at : item.settlement_date,
        );
        startDate.setHours(0, 0, 0, 0);

        const matched = isDeposit
          ? await popbillService.checkPayment(item, startDate)
          : await popbillService.checkSettlement(item, startDate);

        if (matched) {
          const isUsed = await popbillService.isTransactionUsed(matched.tid);
          if (isUsed) {
            console.log(`⚠️ 중복 거래 감지: ${label} #${item.id}`);
            if (isDeposit) {
              await conn.query(
                "UPDATE deposit_transactions SET status = 'manual_review', retry_count = 12 WHERE id = ?",
                [item.id],
              );
            }
            await conn.commit();
            continue;
          }

          // 업데이트 실행
          if (isDeposit) {
            if (item.account_type === "corporate") {
              await conn.query(
                "UPDATE user_accounts SET daily_limit = daily_limit + ? WHERE user_id = ?",
                [item.amount, item.user_id],
              );
            } else {
              await conn.query(
                "UPDATE user_accounts SET deposit_balance = deposit_balance + ? WHERE user_id = ?",
                [item.amount, item.user_id],
              );
            }
            await conn.query(
              `UPDATE deposit_transactions 
               SET status = 'confirmed', processed_at = NOW(), matched_at = NOW(),
                   matched_amount = ?, matched_name = ?, retry_count = 0
               WHERE id = ?`,
              [matched.accIn, matched.remark2 || matched.remark1, item.id],
            );
          } else {
            await conn.query(
              `UPDATE daily_settlements 
               SET payment_status = 'paid', completed_amount = final_amount, paid_at = NOW(),
                   matched_at = NOW(), matched_amount = ?, matched_name = ?, retry_count = 0
               WHERE id = ?`,
              [matched.accIn, matched.remark2 || matched.remark1, item.id],
            );
          }

          await popbillService.markTransactionUsed(
            matched.tid,
            matched,
            type,
            item.id,
          );
          await conn.commit();
          console.log(
            `✅ ${label} #${item.id} 자동 완료 (${isDeposit ? item.amount : item.final_amount}원)`,
          );

          // 문서 자동 발행
          try {
            const [existingDocs] = await pool.query(
              "SELECT * FROM popbill_documents WHERE related_type = ? AND related_id = ? AND status = 'issued'",
              [type, item.id],
            );

            if (existingDocs.length === 0) {
              if (!isDeposit && item.business_number) {
                const taxResult = await popbillService.issueTaxinvoice(
                  item,
                  {
                    business_number: item.business_number,
                    company_name: item.company_name,
                    email: item.email,
                  },
                  "입찰결과 정산",
                );

                await pool.query(
                  `INSERT INTO popbill_documents 
                   (type, mgt_key, related_type, related_id, user_id, confirm_num, amount, status, created_at) 
                   VALUES ('taxinvoice', ?, ?, ?, ?, ?, ?, 'issued', NOW())`,
                  [
                    taxResult.invoicerMgtKey,
                    type,
                    item.id,
                    item.user_id,
                    taxResult.ntsConfirmNum,
                    isDeposit ? item.amount : item.final_amount,
                  ],
                );
              } else {
                const transactionData = isDeposit
                  ? item
                  : {
                      id: item.id,
                      amount: item.final_amount,
                      user_id: item.user_id,
                      processed_at: new Date(),
                    };

                const cashResult = await popbillService.issueCashbill(
                  transactionData,
                  {
                    email: item.email,
                    phone: item.phone,
                    company_name: item.company_name,
                  },
                  isDeposit ? "예치금 충전" : "입찰결과 정산",
                );

                await pool.query(
                  `INSERT INTO popbill_documents 
                   (type, mgt_key, related_type, related_id, user_id, confirm_num, amount, status, created_at) 
                   VALUES ('cashbill', ?, ?, ?, ?, ?, ?, 'issued', NOW())`,
                  [
                    cashResult.mgtKey,
                    type,
                    item.id,
                    item.user_id,
                    cashResult.confirmNum,
                    isDeposit ? item.amount : item.final_amount,
                  ],
                );
              }
            }
          } catch (docError) {
            console.error(`❌ 문서 발행 실패: ${label} #${item.id}`);
            const docType =
              !isDeposit && item.business_number ? "taxinvoice" : "cashbill";
            const mgtKey = `${docType.toUpperCase()}-FAILED-${item.id}-${Date.now()}`;

            try {
              await pool.query(
                `INSERT INTO popbill_documents 
                 (type, mgt_key, related_type, related_id, user_id, amount, status, error_message, created_at) 
                 VALUES (?, ?, ?, ?, ?, ?, 'failed', LEFT(?, 255), NOW())`,
                [
                  docType,
                  mgtKey,
                  type,
                  item.id,
                  item.user_id,
                  isDeposit ? item.amount : item.final_amount,
                  docError.message,
                ],
              );
            } catch (dbError) {
              // 무시
            }
          }
        } else {
          // 재시도 카운트 증가
          const newRetryCount = item.retry_count + 1;
          const needsManual = newRetryCount >= 12;

          if (isDeposit) {
            await conn.query(
              "UPDATE deposit_transactions SET status = ?, retry_count = ? WHERE id = ?",
              [
                needsManual ? "manual_review" : "pending",
                newRetryCount,
                item.id,
              ],
            );
          } else {
            await conn.query(
              "UPDATE daily_settlements SET retry_count = ? WHERE id = ?",
              [newRetryCount, item.id],
            );
          }

          await conn.commit();

          if (needsManual) {
            console.log(`⚠️ ${label} #${item.id} 수동 확인 필요 (12회 초과)`);
          }
        }
      } catch (error) {
        await conn.rollback();
        console.error(`❌ ${label} #${item.id} 처리 오류:`, error.message);
      }
    }
  } catch (err) {
    console.error(`❌ ${label} 자동확인 오류:`, err.message);
  } finally {
    conn.release();
  }
}

module.exports = { autoCheckPayments };
