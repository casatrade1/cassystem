class HttpError extends Error {
  constructor(status, body) {
    super(body?.message || "Request failed");
    this.status = status;
    this.body = body;
  }
}

async function updateAppraisalById({ appraisalId, body, files, deps }) {
  const {
    pool,
    path,
    fs,
    generateQRCode,
    processUploadedImages,
    ensureWatermarkOnExistingImages,
    isWatermarked,
    structureImageData,
    normalizeImageData,
  } = deps;

  let conn;
  try {
    const {
      brand,
      model_name,
      category,
      appraisal_type,
      product_link,
      platform,
      purchase_year,
      components_included,
      delivery_info,
      remarks,
      certificate_number,
      tccode,
      result,
      result_notes,
      suggested_restoration_services,
      deleted_image_ids,
      final_image_order,
    } = body;

    conn = await pool.getConnection();

    // 감정 정보 조회
    const [appraisalRows] = await conn.query(
      "SELECT * FROM appraisals WHERE id = ?",
      [appraisalId],
    );

    if (appraisalRows.length === 0) {
      throw new HttpError(404, {
        success: false,
        message: "해당 감정 정보를 찾을 수 없습니다.",
      });
    }

    const appraisal = appraisalRows[0];

    // 이미지 처리 로직
    let finalImages = [];

    // 1. 기존 이미지 정규화
    let existingImages = appraisal.images
      ? normalizeImageData(appraisal.images)
      : [];

    // (선택적이지만 권장) 기존 이미지에 워터마크가 없는 경우 이 시점에 적용
    const needsWatermarkUpdate = existingImages.some(
      (img) => !isWatermarked(img.url),
    );
    if (needsWatermarkUpdate) {
      const existingImageUrls = existingImages.map((img) => img.url);
      const watermarkedUrls =
        await ensureWatermarkOnExistingImages(existingImageUrls);
      // 워터마크가 적용된 URL로 기존 이미지 정보 업데이트
      existingImages.forEach((img, index) => {
        img.url = watermarkedUrls[index];
      });
    }

    // 2. 신규 업로드 파일 처리 - 임시 ID와 매칭
    let newImageUrls = [];
    if (files && files.images && files.images.length > 0) {
      newImageUrls = await processUploadedImages(
        files.images,
        path.join(process.cwd(), "public", "images", "appraisals"),
        { skipExisting: true },
      );
    }

    // 3. 삭제 및 순서 정보 파싱
    const deletedIds = deleted_image_ids ? JSON.parse(deleted_image_ids) : [];
    const orderInfo = final_image_order ? JSON.parse(final_image_order) : [];

    // 4. 최종 이미지 목록 재구성
    finalImages = []; // 기존 선언된 변수 재사용
    const existingImageMap = new Map(
      existingImages.map((img) => [img.id, img]),
    );
    let newImageIndex = 0; // 새 이미지 인덱스 추적

    if (orderInfo.length > 0) {
      orderInfo.forEach((orderItem, index) => {
        if (orderItem.isNew) {
          // 새 이미지: 업로드 순서대로 매칭
          if (newImageIndex < newImageUrls.length) {
            // ✅ structureImageData와 동일한 ID 생성 방식 사용
            finalImages.push({
              id: `img-${Date.now()}-${newImageIndex}`,
              url: newImageUrls[newImageIndex],
              order: index,
            });
            newImageIndex++;
          }
        } else {
          // 기존 이미지: 삭제되지 않은 것만 추가
          if (
            !deletedIds.includes(orderItem.id) &&
            existingImageMap.has(orderItem.id)
          ) {
            const existingImg = existingImageMap.get(orderItem.id);
            finalImages.push({ ...existingImg, order: index });
          }
        }
      });
    } else {
      // 순서 정보가 없는 경우의 fallback
      existingImages.forEach((img) => {
        if (!deletedIds.includes(img.id)) {
          finalImages.push(img);
        }
      });
      // 새 이미지 추가 - structureImageData와 동일한 방식
      if (newImageUrls.length > 0) {
        const newImageStructures = structureImageData(newImageUrls);
        newImageStructures.forEach((img, index) => {
          finalImages.push({
            ...img,
            order: finalImages.length + index,
          });
        });
      }
    }

    // 5. 삭제된 이미지 파일들 실제 삭제
    if (deletedIds.length > 0) {
      setImmediate(() => {
        existingImages
          .filter((img) => deletedIds.includes(img.id))
          .forEach((img) => {
            try {
              const filePath = path.join(process.cwd(), "public", img.url);
              if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
                console.log(`삭제된 이미지 파일: ${filePath}`);
              }
            } catch (error) {
              console.error(`파일 삭제 오류 (${img.url}):`, error);
            }
          });
      });
    }

    // 인증서 번호 검증 (기존과 동일)
    if (
      certificate_number &&
      certificate_number !== appraisal.certificate_number
    ) {
      const normalizedNumber = certificate_number.toLowerCase();
      const certPattern = /^cas\\d+$/i;
      if (!certPattern.test(normalizedNumber)) {
        throw new HttpError(400, {
          success: false,
          message: "감정 번호는 CAS + 숫자 형식이어야 합니다. (예: CAS04312)",
        });
      }

      const [existing] = await conn.query(
        "SELECT certificate_number FROM appraisals WHERE certificate_number = ? AND id != ?",
        [normalizedNumber, appraisalId],
      );

      if (existing.length > 0) {
        throw new HttpError(400, {
          success: false,
          message: "이미 존재하는 감정 번호입니다.",
        });
      }
    }

    // QR 코드 및 PDF 처리
    let qrcode_url = appraisal.qrcode_url;
    let certificate_url = appraisal.certificate_url;

    if (files && files.pdf && files.pdf.length > 0) {
      certificate_url = `/images/appraisals/${files.pdf[0].filename}`;
    }

    const finalCertificateNumber =
      certificate_number || appraisal.certificate_number;
    if (finalCertificateNumber && !qrcode_url) {
      qrcode_url = await generateQRCode(finalCertificateNumber);
    }

    // 업데이트 필드 구성 (기존과 동일)
    const updateData = {};
    const updateFields = [];
    const updateValues = [];

    if (brand !== undefined) {
      updateFields.push("brand = ?");
      updateValues.push(brand);
      updateData.brand = brand;
    }

    if (model_name !== undefined) {
      updateFields.push("model_name = ?");
      updateValues.push(model_name);
      updateData.model_name = model_name;
    }

    if (category !== undefined) {
      updateFields.push("category = ?");
      updateValues.push(category);
      updateData.category = category;
    }

    if (appraisal_type !== undefined) {
      updateFields.push("appraisal_type = ?");
      updateValues.push(appraisal_type);
      updateData.appraisal_type = appraisal_type;
    }

    if (product_link !== undefined) {
      updateFields.push("product_link = ?");
      updateValues.push(product_link);
      updateData.product_link = product_link;
    }

    if (platform !== undefined) {
      updateFields.push("platform = ?");
      updateValues.push(platform);
      updateData.platform = platform;
    }

    if (purchase_year !== undefined) {
      updateFields.push("purchase_year = ?");
      updateValues.push(purchase_year ? parseInt(purchase_year) : null);
      updateData.purchase_year = purchase_year
        ? parseInt(purchase_year)
        : null;
    }

    if (components_included !== undefined) {
      updateFields.push("components_included = ?");
      updateValues.push(
        components_included ? JSON.stringify(components_included) : null,
      );
      updateData.components_included = components_included;
    }

    if (delivery_info !== undefined) {
      updateFields.push("delivery_info = ?");
      updateValues.push(delivery_info ? JSON.stringify(delivery_info) : null);
      updateData.delivery_info = delivery_info;
    }

    if (remarks !== undefined) {
      updateFields.push("remarks = ?");
      updateValues.push(remarks);
      updateData.remarks = remarks;
    }

    if (certificate_number !== undefined) {
      updateFields.push("certificate_number = ?");
      updateValues.push(
        certificate_number ? certificate_number.toLowerCase() : null,
      );
      updateData.certificate_number = certificate_number
        ? certificate_number.toLowerCase()
        : null;
    }

    if (tccode !== undefined) {
      updateFields.push("tccode = ?");
      updateValues.push(tccode);
      updateData.tccode = tccode;
    }

    if (result) {
      updateFields.push("result = ?");
      updateValues.push(result);
      updateData.result = result;

      if (result !== "pending") {
        updateFields.push("status = 'completed'");
        updateData.status = "completed";
      } else {
        updateFields.push("status = 'in_review'");
        updateData.status = "in_review";
      }
    }

    if (result_notes !== undefined) {
      updateFields.push("result_notes = ?");
      updateValues.push(result_notes);
      updateData.result_notes = result_notes;
    }

    // 이미지 필드 업데이트 - 통일된 방식 사용
    updateFields.push("images = ?");
    updateValues.push(finalImages.length > 0 ? JSON.stringify(finalImages) : null);
    updateData.images = finalImages;

    if (certificate_url) {
      updateFields.push("certificate_url = ?");
      updateValues.push(certificate_url);
      updateData.certificate_url = certificate_url;
    }

    if (qrcode_url) {
      updateFields.push("qrcode_url = ?");
      updateValues.push(qrcode_url);
      updateData.qrcode_url = qrcode_url;
    }

    if (suggested_restoration_services) {
      try {
        const serviceIds =
          typeof suggested_restoration_services === "string"
            ? JSON.parse(suggested_restoration_services)
            : suggested_restoration_services;

        updateFields.push("suggested_restoration_services = ?");
        updateValues.push(JSON.stringify(serviceIds));
        updateData.suggested_restoration_services = serviceIds;
      } catch (error) {
        console.error("복원 서비스 JSON 파싱 오류:", error);
      }
    }

    // 크레딧 차감 처리 (기존과 동일)
    let creditInfo = { deducted: false, remaining: 0 };

    if (result && result !== "pending" && !appraisal.credit_deducted) {
      if (appraisal.appraisal_type === "quicklink") {
        const [userRows] = await conn.query(
          "SELECT * FROM appr_users WHERE user_id = ?",
          [appraisal.user_id],
        );

        if (userRows.length > 0) {
          const user = userRows[0];
          const newCredits = Math.max(0, user.quick_link_credits_remaining - 1);

          await conn.query(
            "UPDATE appr_users SET quick_link_credits_remaining = ? WHERE user_id = ?",
            [newCredits, appraisal.user_id],
          );

          creditInfo = { deducted: true, remaining: newCredits };
          updateFields.push("credit_deducted = ?");
          updateValues.push(true);
          updateData.credit_deducted = true;
        }
      }

      updateFields.push("appraised_at = ?");
      updateValues.push(new Date());
      updateData.appraised_at = new Date();
    }

    if (updateFields.length === 0) {
      throw new HttpError(400, {
        success: false,
        message: "업데이트할 정보가 없습니다.",
      });
    }

    // 업데이트 쿼리 실행
    const query = `UPDATE appraisals SET ${updateFields.join(", ")} WHERE id = ?`;
    updateValues.push(appraisalId);

    await conn.query(query, updateValues);

    return {
      success: true,
      appraisal: {
        id: appraisalId,
        certificate_number: finalCertificateNumber,
        ...updateData,
      },
      credit_info: creditInfo,
    };
  } finally {
    if (conn) conn.release();
  }
}

module.exports = {
  updateAppraisalById,
  HttpError,
};

