async function issueSettlementDocumentsIfNeeded({
  pool,
  settlement,
  settlementId,
  finalAmount,
  isFullyPaid,
}) {
  if (!isFullyPaid) return null;

  let documentIssueResult = null;

  try {
    const popbillService = require("../../utils/popbill");

    // 이미 발행된 문서가 있는지 확인
    const [existingDocs] = await pool.query(
      "SELECT * FROM popbill_documents WHERE related_type = 'settlement' AND related_id = ? AND status = 'issued'",
      [settlementId],
    );

    if (existingDocs.length === 0) {
      // business_number 유무에 따라 세금계산서 또는 현금영수증 발행
      if (settlement.business_number) {
        // 세금계산서 발행
        console.log(
          `[자동 발행] 세금계산서 발행 시작 (정산 ID: ${settlementId})`,
        );
        const taxResult = await popbillService.issueTaxinvoice(
          settlement,
          {
            business_number: settlement.business_number,
            company_name: settlement.company_name,
            email: settlement.email,
          },
          "입찰결과 정산",
        );

        // DB 저장
        await pool.query(
          `INSERT INTO popbill_documents 
           (type, mgt_key, related_type, related_id, user_id, confirm_num, amount, status, created_at) 
           VALUES ('taxinvoice', ?, 'settlement', ?, ?, ?, ?, 'issued', NOW())`,
          [
            taxResult.invoicerMgtKey,
            settlementId,
            settlement.user_id,
            taxResult.ntsConfirmNum,
            finalAmount,
          ],
        );

        documentIssueResult = {
          type: "taxinvoice",
          status: "issued",
          confirmNum: taxResult.ntsConfirmNum,
          mgtKey: taxResult.invoicerMgtKey,
        };

        console.log(
          `✅ 세금계산서 자동 발행 완료 (승인번호: ${taxResult.ntsConfirmNum})`,
        );
      } else {
        // 현금영수증 발행
        console.log(
          `[자동 발행] 현금영수증 발행 시작 (정산 ID: ${settlementId})`,
        );

        // 정산 데이터를 현금영수증 발행용 트랜잭션 형식으로 변환
        const transactionData = {
          id: settlementId,
          amount: finalAmount,
          user_id: settlement.user_id,
          processed_at: new Date(),
        };

        const cashResult = await popbillService.issueCashbill(
          transactionData,
          {
            email: settlement.email,
            phone: settlement.phone,
            company_name: settlement.company_name,
          },
          "입찰결과 정산",
        );

        // DB 저장
        await pool.query(
          `INSERT INTO popbill_documents 
           (type, mgt_key, related_type, related_id, user_id, confirm_num, amount, status, created_at) 
           VALUES ('cashbill', ?, 'settlement', ?, ?, ?, ?, 'issued', NOW())`,
          [
            cashResult.mgtKey,
            settlementId,
            settlement.user_id,
            cashResult.confirmNum,
            finalAmount,
          ],
        );

        documentIssueResult = {
          type: "cashbill",
          status: "issued",
          confirmNum: cashResult.confirmNum,
          mgtKey: cashResult.mgtKey,
        };

        console.log(
          `✅ 현금영수증 자동 발행 완료 (승인번호: ${cashResult.confirmNum})`,
        );
      }
    } else {
      console.log(`[자동 발행] 이미 발행된 문서 존재 (정산 ID: ${settlementId})`);
      documentIssueResult = {
        status: "already_issued",
        existing: existingDocs[0],
      };
    }
  } catch (error) {
    // 발행 실패 시 DB에 실패 상태 기록
    console.error(
      `❌ 문서 자동 발행 실패 (정산 ID: ${settlementId}):`,
      error.message,
    );

    const docType = settlement.business_number ? "taxinvoice" : "cashbill";
    const mgtKey = `${docType.toUpperCase()}-FAILED-${settlementId}-${Date.now()}`;

    try {
      await pool.query(
        `INSERT INTO popbill_documents 
         (type, mgt_key, related_type, related_id, user_id, amount, status, error_message, created_at) 
         VALUES (?, ?, 'settlement', ?, ?, ?, 'failed', ?, NOW())`,
        [
          docType,
          mgtKey,
          settlementId,
          settlement.user_id,
          finalAmount,
          error.message,
        ],
      );
    } catch (dbError) {
      console.error(
        `❌ 발행 실패 기록 저장 오류 (정산 ID: ${settlementId}):`,
        dbError.message,
      );
    }

    documentIssueResult = {
      type: docType,
      status: "failed",
      error: error.message,
    };
  }

  return documentIssueResult;
}

module.exports = {
  issueSettlementDocumentsIfNeeded,
};
