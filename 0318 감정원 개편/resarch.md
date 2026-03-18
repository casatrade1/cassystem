# CAS System (감정원) Deep Research

작성일: 2026-03-18  
분석 대상: `casatrade-main` (현재 기준 실코드)  
목표: `cassystem`(감정원) 백엔드+프론트 전면 개편을 위한 구조/리스크/마이그레이션 근거 확보

---

## 1. 조사 범위와 방법

이번 리서치는 문서 + 실코드 교차 검증 방식으로 진행했다.

- 프로젝트 문서: `documents/01~06`, `db-schema.md`
- 백엔드 실코드: `server/routes/appr`, `server/services/appr`, `server/utils/appr` + 연관 공용 모듈(`auth`, `session`, `DB`, `pages`, `pdfGenerator`)
- 프론트 실코드: `pages/appr/*.html`, `public/js/appr-admin/*.js`
- 구조/규모 정량:
  - `server/routes/appr`: 67 files / 5,432 LOC
  - `server/services/appr`: 1 file / 406 LOC
  - `server/utils/appr`: 1 file / 717 LOC
  - `pages/appr`: 14 files / 16,586 LOC
  - `public/js/appr-admin`: 7 files / 4,259 LOC
  - 감정원 라우트 정의: 50 endpoints (`router.get/post/put/delete` 기준)

핵심 결론: 감정원(`appr`)은 단독 앱이 아니라 공용 인증/세션/DB/정적서빙/PDF/관리자권한 모듈과 강결합된 "도메인 서브시스템"이다.

---

## 2. 현재 시스템 구조 (실행 관점)

### 2.1 서버 진입

- 실제 엔트리: `server/server.js` (root `server.js`는 thin wrapper)
- 주요 부트 순서:
  1. 앱 생성 (`server/app/createApp.js`)
  2. 세션 (`server/middleware/session.js`)
  3. API 마운트 (`server/routes/api.js`)
  4. 페이지 마운트 (`server/routes/pages.js`)
  5. Swagger + Job startup

### 2.2 감정원 도메인 라우팅

- API prefix: `/api/appr/*`
  - appraisals / restorations / payments / users / admin
- 페이지 prefix: `/appr/*`
  - `server/routes/pages/apprPages.js`
- 도메인 의존 prefix 주입:
  - `cassystem.com` 호스트일 때만 `domainPrefix` 미들웨어가 `/appr`를 자동 주입

즉, 로컬/스테이징에서 동일 동작을 보장하려면 호스트 헤더/리버스프록시 조건까지 맞춰야 한다.

---

## 3. 백엔드 딥 리서치

### 3.1 모듈 경계

- 감정 공개/유저 API: `server/routes/appr/appraisals/*`, `users.js`, `restorations/*`, `payments/*`
- 감정 관리자 API: `server/routes/appr/admin/*`
- 감정 서비스 레이어: `server/services/appr/admin/updateAppraisalById.js` (부분만 서비스화됨)
- 공용 감정 유틸: `server/utils/appr/index.js` (인증번호, QR, 워터마크, 이미지 마이그레이션)
- 인증/세션/권한 공용:
  - `server/routes/auth/*`
  - `server/utils/middleware.js`
  - `server/utils/adminAccess.js`, `adminAuth.js`
  - `server/middleware/session.js`

### 3.2 감정원 API 구성 (요약)

- Public/User:
  - 감정 생성/조회: `/api/appr/appraisals`
  - 감정서 조회/다운로드/QR: `/api/appr/appraisals/certificate/*`
  - 복원 서비스: `/api/appr/restorations*`
  - 결제: `/api/appr/payments/*`
  - 사용자 티어/구독: `/api/appr/users/*`
- Admin:
  - 감정 목록/상세/생성/수정/삭제 + bulk status/result/pdf
  - 배너/정가품가이드/복원서비스/복원요청/결제/회원 관리

### 3.3 DB 의존 테이블 (실코드 SQL 추출)

감정원 코드가 직접 접근하는 핵심 테이블:

- `users`
- `appr_users`
- `appraisals`
- `payments`
- `restoration_services`
- `restoration_requests`
- `main_banners`
- `authenticity_guides`

### 3.4 핵심 비즈니스 플로우

1. 감정 신청 (`appraisals/create`)  
- quicklink/offline/from_auction 타입 분기
- quicklink는 `appr_users.quick_link_credits_remaining` 선검증

2. 감정 결과 처리 (`admin/appraisals/updateById`, `bulkResult`)  
- result/status 변경 + quicklink 크레딧 차감 + 이미지/워터마크/QR/PDF 연동

3. 복원 요청 (`restorations/create`)  
- 감정번호 매핑 -> 서비스 선택 -> total_price 계산 -> estimated date 산출

4. 결제 (`payments/prepare` -> Nicepay -> `approve`/`webhook`)  
- 결제 row 생성
- 성공 시 구독/감정/복원 리소스 후처리

### 3.5 외부 연동

- NICEpay (결제)
- Daum Postcode (주소검색, 프론트)
- Sharp + watermark pipeline (이미지 처리)
- pdf-lib + fontkit + `public/appr_template.pdf` (감정서 생성)
- local filesystem 저장 (`public/images/*`, `public/certificates/*`)

---

## 4. 프론트 딥 리서치

### 4.1 페이지 구조

감정원 프론트는 SPA 프레임워크가 아니라 다중 HTML + 인라인 스크립트 중심이다.

- 대형 페이지:
  - `admin.html` 2,207 LOC
  - `request.html` 1,649 LOC
  - `result-detail.html` 1,615 LOC
  - `request-repair.html` 1,483 LOC
  - `mypage.html` 1,358 LOC
  - `issue.html` 1,316 LOC

### 4.2 스크립트 구성

- 관리자 분리 스크립트: `public/js/appr-admin/*.js`
  - 최대 파일: `appraisals.js` 1,810 LOC (전역 상태 + 모달 + 파일업로드 + bulk 처리)
- 그 외 페이지는 대부분 HTML 내부에 API 호출/상태 로직 내장

### 4.3 프론트-백엔드 결합 특징

- API path가 페이지 내부에 하드코딩되어 있으며 공통 API 클라이언트 계층이 얇다.
- 일부 페이지는 `/appr/...`가 아닌 루트 경로(`/authenticity`, `/issue/...`)를 사용하고, 도메인 prefix 미들웨어에 의존해 정상화된다.
- 결제 플로우는 3개 페이지(`issue`, `request-repair`, `mypage`)에서 유사 로직이 중복 구현됨.

---

## 5. 주요 리스크/결함 포인트

### P0 (개편 전 바로 확인/정리 권장)

1. `appraisals.id` 타입 불일치 가능성  
- 코드: UUID를 `id`에 직접 insert (`server/routes/appr/appraisals/create.js`:70~86)  
- 문서 스키마: `appraisals.id`는 `int auto_increment` (`documents/db-schema.md`:145)  
- 실제 운영 DB 스키마와 코드 중 하나가 어긋났을 가능성이 높아 선확인 필수.

2. 결제 콜백/리다이렉트 경로 불일치  
- 결제 준비 API는 `returnUrl = /appr/payment-callback` (`server/routes/appr/payments/prepare.js`:65~67)  
- 실제 페이지 라우트는 `/appr/payment-processing.html`만 등록 (`server/routes/pages/apprPages.js`:103~104)  
- 프론트 일부는 returnUrl을 `/api/appr/payments/approve`로 직접 지정 (`pages/appr/issue.html`:944, `request-repair.html`:903, `mypage.html`:1226)

3. 결제 연계 리소스 키 타입 불명확/불일치  
- `prepare`는 `related_resource_id`를 문자열로 저장 (`server/routes/appr/payments/prepare.js`:36~53)  
- 감정서 발급 후처리는 `UPDATE appraisals ... WHERE id = ?` (`server/routes/appr/payments/shared.js`:68~72)  
- 그런데 `issue.html`는 `related_resource_id`로 `certificateNumber`를 넘김 (`pages/appr/issue.html`:1119)  
- 결과적으로 결제 성공 후 후처리 누락 가능성.

4. 이미지 처리 유틸의 동적 import 초기화 타이밍 위험  
- `p-limit`을 async IIFE로 늦게 로드 (`server/utils/appr/index.js`:7~10)  
- 즉시 `processUploadedImages`가 호출되면 `pLimit` undefined 가능성 (`server/utils/appr/index.js`:282)

### P1 (개편 설계에 반드시 반영)

1. 공개 감정목록 노출 범위  
- 로그인 없이 전체 감정 목록 조회 허용 (`server/routes/appr/appraisals/list.js`:6~48)

2. 세션 쿠키 하드코딩  
- `secure: true`, `sameSite: none` 고정 (`server/middleware/session.js`:39~42)  
- 로컬 HTTP/테스트 환경에서 세션 유지 이슈를 유발할 수 있음.

3. 이미지 파일 삭제 path 처리 버그  
- `path.join(process.cwd(), "public", img.url)`에서 `img.url` 절대경로면 join 기준이 깨짐 (`server/services/appr/admin/updateAppraisalById.js`:154)

4. 도메인 종속 라우팅 결합  
- `cassystem.com` 호스트일 때만 `/appr` 자동 prefix (`server/routes/pages/domainPrefix.js`:5~13)  
- 로컬/멀티도메인/새 앱 전환 시 경로 불일치 가능성 큼.

5. 비밀번호 해시 전략 약함  
- 단순 SHA-256 해시 (`server/routes/auth/shared.js`:6~8)  
- salt+work factor 기반 알고리즘(bcrypt/argon2)로 교체 권장.

---

## 6. 개편 아키텍처 제안 (권장안)

### 6.1 목표

- 감정원 도메인을 독립 서비스/앱 수준으로 분리
- 도메인별 책임 분리 + 계약(API/DTO) 고정
- 결제/감정/복원 트랜잭션 무결성 강화
- 프론트 대형 인라인 스크립트 해소

### 6.2 백엔드 권장 구조

`modular monolith` 우선 권장 (필요시 이후 분리)

- `modules/auth`
- `modules/memberships` (`users + appr_users`)
- `modules/appraisals`
- `modules/certificates` (QR/PDF)
- `modules/restorations`
- `modules/payments`
- `modules/admin`
- `modules/media` (upload/watermark/storage abstraction)

핵심 규칙:

- 라우트는 얇게, 서비스/도메인 레이어 중심
- 모든 결제 후처리는 idempotent handler로 통합
- 파일 저장은 local path 하드코딩 제거 (storage adapter)
- 상태 전이는 enum + transition guard로 강제

### 6.3 프론트 권장 구조

- `pages/appr/*.html` 인라인 JS 분리
- 공통 API 클라이언트/상태 레이어 생성
- 결제 플로우(prepare -> redirect -> verify)를 단일 모듈로 통합
- admin UI는 최소 탭 단위 컴포넌트 분리부터 시작

### 6.4 데이터 정합성 우선 과제

1. `appraisals.id` 타입 표준 확정 (INT or UUID)  
2. `payments.related_resource_id` 참조 규칙 확정 (appraisal_id vs certificate_number 혼용 금지)  
3. `payments` 상태머신 단일화 (`pending -> completed/failed/...`)  
4. 감정 결과/크레딧 차감/결제 후처리 트랜잭션 경계 재정의

---

## 7. 단계별 실행 로드맵 (추천)

### Phase 0. 스냅샷/안전장치

- 현재 API contract 스냅샷
- DB 스키마 실측 (운영 기준)
- 결제 시나리오 E2E 로그 수집

### Phase 1. 백엔드 정리

- 결제 플로우 단일화
- appraisals key 정합성 확정
- 업로드/이미지 처리 모듈 안정화
- 공개/인증 API 권한 정책 재정의

### Phase 2. 프론트 분리

- payment/appraisal/restoration 스크립트 공통화
- admin 탭별 모듈 분해
- 라우트 절대경로(`/appr/*`) 표준화

### Phase 3. 독립 배포 준비

- cassystem 전용 env/domain/cookie 정책
- 관측성(에러/결제/업로드) 대시보드
- 점진 릴리즈(운영 트래픽 분할)

---

## 8. 이번 작업에서 복사할 감정원 코드 범위

신규 폴더 `0318 감정원 개편`에는 아래를 저장한다.

- `resarch.md` (본 문서)
- 백엔드:
  - `server/` (감정원+의존 공용 모듈 포함)
  - `server.js`
  - `package.json`, `package-lock.json`, `.env.example`
- 프론트:
  - `pages/appr/`
  - `public/` (감정원 페이지 실행/리소스 의존성 포함)

비고: 감정원은 공용 인프라와 결합되어 있어, 누락 방지를 위해 백엔드는 `server` 전체를 기준으로 복사한다.
