const { v4: uuidv4 } = require("uuid");

function normalizeImageData(images) {
  if (!images) return [];

  try {
    const parsed = JSON.parse(images);

    if (!Array.isArray(parsed)) return [];
    if (parsed.length === 0) return [];

    // 새 구조 확인 (첫 번째 요소가 객체이고 id 속성을 가짐)
    const isNewFormat = parsed.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof item.id === "string" &&
        typeof item.url === "string",
    );

    if (isNewFormat) {
      // 새 구조인 경우 order 필드 보장
      return parsed.map((item, index) => ({
        id: item.id,
        url: item.url,
        order: typeof item.order === "number" ? item.order : index,
      }));
    }

    // Legacy 구조 (문자열 배열) 변환
    const isLegacyFormat = parsed.every((item) => typeof item === "string");

    if (isLegacyFormat) {
      return parsed.map((url, index) => ({
        id: `legacy-${uuidv4()}-${index}`, // UUID 사용으로 중복 방지
        url: url,
        order: index,
      }));
    }

    console.warn("인식할 수 없는 이미지 데이터 형식:", parsed);
    return [];
  } catch (error) {
    console.error("이미지 데이터 파싱 오류:", error);
    return [];
  }
}

module.exports = { normalizeImageData };
