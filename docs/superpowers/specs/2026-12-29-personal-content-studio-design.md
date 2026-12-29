# OpenScene 개인 콘텐츠 스튜디오 피벗 설계 (UX & 자체 배포 엔진)

- **작성일**: 2026-12-29
- **기준 커밋**: `8c529d2` (`dev` / `sjungwon03/chore-sync-dev`)
- **기획 출처**: GPT-6.3-Astra 읽기 전용 아키텍처·UX 분석 + 사용자 의사결정 확정
- **상태**: 설계 확정 (구현 전, P0 착수 대기)
- **연결 실행 계획**: [2026-12-29-personal-content-studio.md](../plans/2026-12-29-personal-content-studio.md)

> 이 문서는 **신설 제안**과 **현재 코드베이스(`8c529d2`)에 이미 존재하는 구현**을 명확히 구분해 기술합니다.

## 0. 피벗 목표 및 확정 의사결정

OpenScene을 범용 AI 영상 편집기에서 **개인용 올인원 콘텐츠 제작·배포 스튜디오**로 재편한다.

1. **자체 구현 Postiz형 멀티 SNS 배포** (외부 Postiz 서버 연동 없음; Electron `main`이 개인용 발행 원장 소유)
2. **프롬프트 기반 외부 영상 서치 및 다운로드** (`yt-dlp` 추출기 분리, 출처·권리 provenance 보존)
3. **오픈소스 프로젝트 마케팅 이미지·영상 제작** (레포/URL/README/릴리즈 태그 → 카드뉴스·OG·썸네일·모션 데모 영상)
4. **외부 영상 리믹스 → SNS 부업 워크플로우** (소싱 → 전사/하이라이트 → 변형 편집 → 비율별 산출물 → 플랫폼별 카피 → 예약 배포)

### 확정된 5대 기본 결정 (사용자 승인 완료)

| 항목 | 확정 정책 |
| --- | --- |
| **우선 전달처 3개** | 기존 `YouTube · Instagram Reels · TikTok 받은편지함(remoteDraft)`부터 완주. 텍스트 중심 운영 시 `Bluesky`를 P2 최상단으로 앞당김. |
| **예약 지연 허용 시간** | **15분 이내 지연**만 승인 범위 안에서 자동 실행. 이후는 수동 검토(`지금 실행` / `재예약` / `건너뛰기`). 앱 종료·절전 중 정시 실행 보장 없음. |
| **허용 소스 및 권리 기준** | 본인·허가 자료부터 열고 자동 접근 허용과 재사용 허용을 각각 구분해 확인. [YouTube 약관](https://www.youtube.com/static?template=terms) 및 [수익 창출 정책](https://support.google.com/youtube/answer/1311392?hl=en)에 따라 CC 표기나 자막·TTS 추가만으로 수익화를 보장하지 않음. |
| **외부 공개 미디어 호스팅 / 유료 생성** | 외부 공개 미디어 호스팅 **비활성** 기본 (로컬 경로나 임시 공개 서버 제공 안 함; 직접 업로드 불가 채널은 파일+카피 내보내기). 유료 생성(Flow/TTS 등)은 **매회 건별 승인**. |
| **1차 마일스톤 완료 기준** | ① 릴리즈 1건(카드 세트 PNG + 데모 영상)과 ② 허가 영상 1건(쇼츠)을 각각 계정별 초안에 연결하고, 1개 대상의 실패만 복구해 **중복 전송이 0건**인지 검증. |

---

## 1. 현재 구조 진단 (`8c529d2`)

- **단일 화면 병목**:
  - `src/renderer/src/appPages.ts`의 `APP_PAGE_IDS`는 `projects / edit / settings`, 기본값은 `edit`, 프로젝트 필수 화면은 없다.
  - `src/renderer/src/appWorkspaces.ts`의 `APP_WORKSPACE_IDS`는 `edit` 하나다.
  - `src/renderer/src/App.tsx`의 `setActivePage('projects')`는 저장 후 `openProjectFolder('editing')`를 호출하므로 `ProjectsPage.tsx` 목록이 여기서 렌더링되지 않는다.
  - 왼쪽 메뉴의 `shorts` / `timeline` / `canvas`와 `productionMode`의 `shortStudio` / `shotStudio`도 모두 `edit`으로 이동한다. 여러 프로젝트의 일정·실패를 훑거나 작성 중이던 글로 복귀하기 어렵다.
- **배포 엔진 한계**:
  - `src/main/publishingService.ts`의 `key(platform)`은 `@publishing/${platform}` 단일 키이며 `accounts()`는 플랫폼당 1개만 읽는다.
  - 단일 `uploading` 플래그가 전체 업로드를 잠그고 `ExportIpcService.completedOutput` MP4 1건만 업로드할 수 있다.
- **범위·배선 불일치 (P0-A 필수 해소)**:
  - `AGENTS.md`, `docs/hybrid-ai-editor-direction.md`, `src/shared/productScope.ts`(`INACTIVE_MEDIA_GENERATION`), `src/main/inactiveGeneration.ts`(`registerInactiveGeneration`)는 생성 기능을 비활성으로 설명·차단한다.
  - 반면 실제 `src/main/index.ts`는 519행에서 같은 `openGoogleFlowChrome` 채널에 `googleFlowCli.login()`을 연결하고, 650행 `setGoogleFlowVideo`, 687~698행 HyperFrames·음성·Flow 승인 목록을 구성한다. `src/renderer/src/App.tsx`(385~399·477행)에도 `Generate video` 진입점이 있고, `tests/inactiveGeneration.test.ts`가 Flow 도구와 승인 정책을 검사한다.
  - 한편 `src/shared/reaGeneration.ts`의 `paidExecutionAllowed`는 `false`다. 이 차이를 전 기능 유료 활성화로 해석하지 않고, 기능별 활성·미설정·비활성 정책을 **단일 소스**에서 파생하며 중복 IPC 등록을 제거해야 한다.

---

## 2. 정보 구조(IA)와 내비게이션 개편

### 2.1 셸 레이아웃
- **고정 왼쪽 레일 6개** + **접이식 문맥 패널** + **중앙 작업면** + **필요 시 여는 오른쪽 검사기**(최소 창에서는 `Sheet`로 접음).
- **상단 바**: `전체/캠페인 필터`, `프로젝트 > 편집 버전`, `현재 계정 범위`, `진행 작업함`, `승인함`.
- 전역 큐 배지는 캠페인 필터와 무관하게 전체 실패 건수를 항상 표시한다.

| 메뉴 | 프로젝트 조건 | 주 작업 | 빈 상태(Empty state) |
| --- | --- | --- | --- |
| **Home / Projects** | 없음 | 캠페인·최근 작업·오늘 일정·실패 요약 | 홍보 시작 / 리믹스 시작 / 기존 폴더 열기 |
| **Source / Discover** | 탐색 자유 (임포트 시 선택·생성) | 프롬프트 영상 검색·URL·로컬 파일·출처 검토 | 예시 검색, 허용 소스, 런타임 진단 |
| **Create** | 템플릿 탐색 자유 (저장·생성 전 생성) | 카드뉴스·OG·썸네일·모션 데모 영상 | README 붙여넣기 / 캡처 추가 |
| **Edit** | 빈 진입 유지 (편집 시 필요) | 채팅(Shorts)·Timeline·Canvas·비율별 파생본 | 가져오기 / Source 열기 |
| **Publish** | 없음 (실행 시 계정 필요) | 초안·일정/캘린더·이력/재시도 | 텍스트 초안부터 작성 (계정 연결은 나중) |
| **Settings** | 없음 | 다중 계정·런타임·모델/음성·승인·트레이·저장소 | 미설정 항목별 확인 방법과 대체 경로 |

### 2.2 데이터 계층 및 상태 복원
- **계층**: `개인 워크스페이스 > 캠페인(선택) > 프로젝트 패밀리 > 편집 버전 > 고정 산출물`
- 글(`Post`)은 캠페인에 독립적으로 속하고 여러 산출물을 참조한다. 기존 프로젝트와 단독 텍스트는 `미분류`에 둔다.
- 캠페인 유형(`OSS 홍보` / `외부 영상 리믹스`)은 시작 양식에만 쓰고 한 프로젝트에서 두 흐름을 섞을 수 있다. 캠페인 삭제 시 연결만 해제하고, 소스 삭제가 예약된 스냅샷을 바꾸지 않는다.
- **복원**: 페이지, 하위 탭, 선택 ID, 스크롤을 함께 복원한다. 첫 실행은 `Home`, 이후는 마지막 위치로 복귀한다.
- **잠금 축소**: 프로젝트 전환은 저장 실패 시 중단하고 승인 중인 대상은 고정한다. 장기 작업은 전역 작업함으로 보내고 `AppShell`의 `isBusy`/`pendingApproval` 잠금을 관련 변경에만 한정한다.
- 프로젝트 공유 채팅, `EditVersionTabs`, 자막 파일, 성과물 트리는 그대로 유지한다.

### 2.3 단축키
- `Ctrl/Cmd+K`: 이동 검색 (내부 `1~6`으로 페이지 선택)
- `Esc`: 오른쪽 검사기 닫기
- 캘린더: 방향키 이동, `Enter`로 날짜 열기
- 기존 편집 단축키 충돌 검사, 입력 포커스 중 비활성화, 뒤로 가기 시 포커스 복원을 적용한다.
- **게시 실행에는 단축키를 두지 않는다.**

---

## 3. 화면별 상세 UX & 와이어프레임

### 3.1 Home / Projects
```text
+ 전체 캠페인 v | 오늘 예약 3 | 검토 필요 2 | 최근 작업 이어가기 +
| OSS 홍보       | 저장소 / 릴리즈 -> 카드 5장 + 데모 영상          |
| 외부 영상 리믹스 | URL / 파일 -> 출처 검토 -> 하이라이트             |
| 캠페인 트리    | 버전 / 최근 렌더 / 연결된 초안 | 다음 일정·실패    |
+ 새 캠페인      | 기존 프로젝트 폴더 열기        | 전체 큐 보기      +
```
- `검토 필요` 클릭 시 해당 계정·실패 원인으로 필터된 `Publish / History`로 이동한다.
- 홍보 템플릿은 태그와 CTA, 리믹스 템플릿은 사용 근거와 목표 길이부터 묻는다.

### 3.2 Source / Discover (`yt-dlp` 소싱 & provenance)
```text
+ 영상 검색 | URL·저장소 | 로컬 | 보관함                             +
| [CC로 재사용할 수 있는 로봇 시연 영상 5개] [쿼리 검토] [검색]      |
| 허용 출처 v | CC 표시만 | 길이 | 해상도 | 언어 | 중복 제외         |
| [미리보기] 제목 / 업로더 / 길이 / 화질 | CC 표기·근거 보기 | 선택 |
| [미리보기] 제목 / 업로더 / 길이 / 화질 | 미확인·검토 필요   | 보류 |
+ 선택 2건 / 예상 용량 / 대상 프로젝트 | 승인 후 받기 | 큐·취소     +
```
- 프롬프트를 수정 가능한 쿼리로 변환하고 외부 전송 검색어·도메인을 사전에 표시한다.
- **검색 제공자와 `yt-dlp` 추출기를 분리**한다. YouTube는 허용된 공식 검색 경로를 우선하고 자동 접근·다운로드가 허용된 소스만 추출기에 연결한다.
- 목록 메타데이터가 비면 상세 조회하며 CC 엄격 필터는 미확인을 제외한다. 5건 미만이면 실제 건수와 이유를 표시한다.
- 미리보기는 허용된 썸네일·공식 링크에서 시작한다.
- **`main` 실행 경계**: 검증된 런타임 + 고정 argv + 사용자 설정 무시 + 단일 항목 + 시간/크기/동시성 제한. 임의 CLI 옵션·쿠키·플레이리스트 전달 금지. 허용 호스트·리디렉션·하위 요청까지 통제 가능한 추출기만 활성화하고 불가능하면 파일 가져오기로 안내한다.
- **임포트 순서**: `임시 저장 → 형식·길이·크기 검증 → assertAssetSelectionCount / assertAssetImportQuota → 중복 해시 확인 → 자산 등록`. 취소·실패 시 부분 파일을 정리한다.
- **Provenance 계승**: 원 URL, 정규 URL, 제공자 ID, 업로더, 라이선스 원문·링크·확인 시각, 다운로드 UTC, 승인 근거, 해시, 사용 구간, 편집 내역을 자산 → 파생본 → 게시 스냅샷까지 연결한다. `CC 표기`, `다운로드 허용`, `상업·변형 허용`, `제3자 음악·초상 확인`을 분리 표시하며, 필수 출처문이 카피에서 빠지면 재검토한다.

### 3.3 Create / Marketing Studio
```text
+ GitHub·문서 URL / README / 릴리즈 태그 [읽기] | 근거·브랜드       +
| 템플릿         | 01 문제 -> 02 변경 -> 03 시연 -> 04 설치 -> 05 CTA |
| 캐러셀·OG      | [카드 편집 / 안전 영역 / 실제 캡처] | 색·폰트·출처  |
| 썸네일·숏폼    | [모션·길이·내레이션]                 | 비용·승인    |
+ 9:16  16:9  1:1  4:5 | PNG 세트 | 편집본 만들기 | 배포 초안       +
```
- `readWebsiteForVideo`(`src/main/websiteProductionSource.ts`)는 공개 웹 메타데이터의 출발점으로 재사용하고, GitHub README·릴리즈 수집은 별도 읽기 어댑터로 추가한다. `commit/tag`와 문장별 근거를 고정하며 문서 내 명령은 실행하지 않는다.
- 실제 UI는 캡처·녹화로 증명하고 생성 이미지는 장식으로 구분한다.
- 카드 문서 하나에서 페이지 순서·텍스트·대체문구(ALT)·크롭을 편집하고 로컬 PNG와 모션 장면을 각각 출력한다.
- `HyperframesTitleDialog`의 정적 미리보기와 `renderHyperframesTitle`의 편집 가능한 자식 결과를 재사용하되, **PNG 세트·4:5·다중 장면**은 신설한다.
- 선택한 장면만 Nano Banana 이미지, Veo 삽입 영상, OpenAI/ElevenLabs TTS로 보강한다. 전송 자료·제공자·예상 비용(또는 미확인)·할당량을 건별 확인한다. **생성 없이도 로컬 템플릿과 녹화만으로 완주 가능해야 한다.**

### 3.4 Edit (기존 강점 유지 + 배포 연결)
```text
+ 프로젝트 > 원본 > 편집 2 | 채팅 / Timeline / Canvas / Shorts      +
| 소스·출처 | Program Monitor / 노드 / 전사 구간 | 파생본·자막·권리 |
| 후보 1~5  | 선택 구간·수정 이유·TTS·해설        | 비율별 안전 영역 |
+ 트랙 / 자막 / AutoClip 결과 | 저장·렌더 | 배포 초안으로 보내기    +
```
- 기존 `shorts` 값은 채팅으로 보존한다. `shortStudio`와 `RequestedShortsWorkflow`의 후보 검토를 한 진입점으로 묶는다.
- 흐름: `전사 → 후보 확인 → 선택한 편집본만 materialize → 직접 해설·맥락·자막·음성 검토 → Canvas 적용 → 저장 → FFmpeg 출력`.
- 원본 버전과 비율별 자식 버전을 연결하고 자막 줄바꿈·인물 크롭을 개별 수정한다. 원본 변경 시 `이전 버전 기반`을 표시한다.
- 초안은 렌더 중에도 작성할 수 있지만 완료 파일 검증 전 예약은 차단한다. 기존 예약본 교체에는 재승인이 필요하다.

### 3.5 Publish (자체 구현 Postiz형 3개 서브뷰)

**① Queue / Calendar**
```text
+ 일정 [목록/주/월] | 작성 | 초안·이력 | 전체 계정 v | Asia/Seoul +
| 월 10:00 YT @dev 업로드 예정 | 화 12:00 IG @brand 예약           |
| 수 18:00 TT @a 받은편지함 전달 | 지연 2건 [지금 검토]              |
+ 충돌·쿼터 경고 | 다음 실행 | 앱 종료 시 중단 | 일시정지          +
```
- 드래그와 키보드 날짜 편집 모두 변경 전후 시각·계정·시간대를 확인한다. 동일 계정 중복 시각 경고, DST 중복 시간 오프셋 선택, 미존재 시각 거부.

**② Composer**
```text
+ [x] YT @dev [x] IG @brand [ ] IG @personal [x] TT @clips         +
| 공통 제목·본문·링크 | 계정별 탭 / 공통값 복원 | 실제 비율 미리보기 |
| 텍스트 / 영상 / 이미지 / 캐러셀 순서·ALT     | 글자·길이·용량·권리 |
| 공개 범위 / 아동용 여부 / 계정별 시각        | 오류 1 / 경고 2     |
+ 자동 저장 | 검증 | 예약 검토 | 지금 보내기 검토                    +
```
- `공통값 → 플랫폼 → 계정` 순으로 상속하며 덮어쓴 필드는 공통 수정으로 지우지 않는다.
- URL 가중치·문자 계산, MIME·코덱·픽셀·비율·장수·길이·용량·필수 공개 옵션을 어댑터 기준으로 입력 중 + 전송 직전 검증한다. 잘라내기나 채널 제외는 사용자가 선택한다.
- 최종 확인 `Sheet`에 계정별 최종 카피·첨부·공개 상태·시각·실제 효과를 나열한다.

**③ History / Drafts**
```text
+ 초안 | 진행 | 부분 성공 | 실패 | 결과 불명 | 완료 | 검색           +
| 릴리즈 v2 | YT 접수 / IG 게시 / TT 사용자 마무리 | 상세 펼치기     |
+ 원격 ID·링크 / 시도 시각 / 오류 이유 | 상태 재조회 | 실패만 재시도 +
```
- 로컬 초안과 원격 받은편지함을 분리한다. 성공 건은 잠그고 수정은 새 초안으로 복제한다. 예약 취소가 이미 올라간 게시물을 삭제하지는 않는다.

### 3.6 Settings
```text
+ 계정 | 런타임 | 모델·음성 | 승인·알림 | 저장소                    +
| Instagram @A 정상 / @B 만료 임박 [재연결] [계정 추가] [연결 해제] |
| yt-dlp / FFmpeg·ffprobe / whisper.cpp / Chrome·Flow / HyperFrames |
+ 설치 여부·버전·진단·복구 | 로그인·권한 | 트레이·시작 설정          +
```
- 계정마다 인증 방식·권한·만료일(또는 확인 불가)·대기 작업 수를 표시한다.
- 연결 해제 전 영향 목록을 보여주고 다른 계정으로 대체하지 않는다. 설치·최초 브라우저 다운로드는 별도 동의 후 진행한다.

---

## 4. 자체 구현 Postiz형 배포 엔진 아키텍처

**경로**: `UI / Chat → shared 검증 계약 → preload 제한 window.videoTool → main(승인 · publishStore · publishScheduler) → PublishAdapter`

### 4.1 저장소 (`userData` 로컬 SQLite 권장)
번들 Electron 지원과 Windows/macOS/Linux 패키징을 먼저 검증한다. 동기화·별도 서버 의존성은 없다.

| 엔티티 (신설 제안) | 주요 필드 및 제약 |
| --- | --- |
| `Account` | `id(UUID)`, `platform`, `remoteId`, `label`, `authMode`, `scopes`, `expiresAt?`, `health`, `credentialRef`, `unique(platform, remoteId)` |
| `Campaign` / `CampaignProject` | `id`, `name`, `type`, `timezone` / `campaignId`, `rootProjectId` (기존 프로젝트 ID 유지) |
| `SourceEvidence` | `id`, `assetId`, 원본·권리 필드, `parentEvidenceIds`, `reviewState` |
| `Post` / `Revision` | `id`, `campaignId?`, `activeRevision` / `postId`, `rev`, 공통 본문·제목, `createdAt`, `contentHash` (승인본 불변) |
| `Target` | `id`, `postId`, `rev`, `accountId`, `format`, `overrides`, `visibility`, `audience`, `localTime`, `zone`, `dueUtc`, `deliveryMode`, `validationVersion` |
| `Media` / `Attachment` | `id`, 해시, `main` 보관 키, `mime`, `bytes`, `width`, `height`, `duration?`, `editId?`, `evidenceIds` / `revision·target`, `mediaId`, `ordinal`, `alt`, `crop` |
| `Approval` | 대상별 최종 해시, 승인 시각, 실행·재시도 범위, 취소 시각 (비밀값 저장 금지) |
| `Job` / `Attempt` / `Receipt` | `targetId`, `state`, `nextRunAt`, `leaseOwner·until`, `attemptNo`, `dedupeKey(unique)` / 단계·오류 분류·시각 / `remoteId`, `kind`, `url?`, `checkedAt` |

- `ExportIpcService.completedOutput`의 `jobId`를 해석해 `main`에서 해시 검증 후 전용 보관소로 복사한다 (`completedOutputs` Map 의존 제거). 참조 중 파일은 정리에서 제외하고 크래시 후 고아 파일만 회수한다.
- 승인 레코드와 대상별 작업은 한 트랜잭션으로 생성하고 네트워크 결과는 개별 반영한다.

### 4.2 다중 계정 자격증명 마이그레이션
- 기존 `@publishing/${platform}` → `@publishing/${platform}/${uuid}` (`platform + remoteId` 기반 안정적 로컬 UUID 매핑).
- 이전 중 쓰기 잠금 → 검증 → 암호화 복사 → 재읽기 대조 → 원장 확정 → 완료 마커 순으로 기록한다. 저널 기반으로 중단 재개를 지원하고 이미 갱신된 새 키를 덮지 않는다.
- 구키는 전환 기간 미이전 건에만 읽고 검증 후 정리한다. 해제 시 구키·신키·삭제 표시를 함께 관리해 재등장을 막는다.
- 구 `disconnectPublishingAccount(platform)`은 단일 계정일 때만 허용하고 다중이면 명시 선택을 요구한다.
- 일반 자격증명 조회·쓰기에서 `PUBLISH_CREDENTIAL_PREFIX` 차단을 유지한다. `safeStorage` 보안 백엔드가 없으면 저장·예약을 차단하고 복구 안내를 제공한다.

### 4.3 상태 머신 및 스케줄러
- **정상 흐름**: `draft → validated → approved → scheduled → claimed → uploading → processing → published / uploaded / remoteDraft`
- **분기 상태**: `retryWait`, `needsAuth`, `needsReview`, `unknown`, `failed`, `cancelled`
- `uploaded`는 접수 완료, `remoteDraft`는 사용자 마무리 대기이며 공개 완료와 다르다. 상위 `Post` 상태는 대상별 결과에서 계산한다.
- 시작·절전 복귀·시계 변경·다음 기한 타이머·주기 보정 시 `dueUtc`를 조회한다. 트랜잭션 조건부 선점, 임대 갱신, 계정별 직렬화, 플랫폼별 동시성·쿼터 제한을 둔다. 재인증은 같은 계정만 잠근다.
- **중복 방지**: `targetId + revision + 승인된 전송 의도`로 고정 키를 만들어 지원 API에 전달하고 원격 세션·컨테이너 ID를 단계마다 보존한다(비밀 업로드 URL은 암호화). 타임아웃·임대 만료 시 `reconcile`부터 수행하며 확인 불가면 `unknown`으로 보류한다.
- **백오프**: `Retry-After` 우선, 없으면 `1 / 5 / 20 / 60분 + jitter`. `401`은 갱신 1회 후 재연결, 권한·규격 오류는 수정 대기, 쿼터 소진은 복구 시각까지 보류. 승인 유효시간 초과 시 자동 재시도 중단. 수동 재전송은 새 승인으로 기록.
- **지연·종료 정책**: 확정된 **15분** 이내 지연만 자동 실행, 이후는 수동 검토. 현재 `src/main/index.ts`는 마지막 창 종료 시 비 macOS에서 quit, `before-quit`에서 `publishingService.shutdown()`을 호출한다. 선택형 트레이·로그인 실행은 OS별 지원 여부와 실제 상태를 표시한다. 명시 종료 시 선점 중지·체크포인트·중단·임대 회수를 수행한다. 정시 보장이 필요하면 공식 원격 예약 지원 채널만 별도 동의로 사전 전송한다.

### 4.4 `PublishAdapter` 인터페이스 및 플랫폼 매트릭스
인터페이스: `connect` / `refresh` / `capabilities(account)` / `validate(resolvedTarget, media)` / `prepareUpload` / `transfer` / `submit` / `reconcile` / `cancelIfSupported`

| 플랫폼 | 현재 근거 / 제안 범위 | 제약 및 대응 |
| --- | --- | --- |
| **YouTube** | OAuth `youtube.upload`·`readonly`, resumable 영상, 제목·공개 범위·아동용 | 처리·실제 공개 상태 재조회, 검증·쿼터 부족 시 보류 |
| **TikTok** | `video.upload` + `inbox/video/init`만 사용 | [TikTok 공식 가이드](https://developers.tiktok.com/doc/content-sharing-guidelines/)상 개인·팀 관리 도구 및 타 플랫폼 임의 복제는 Direct Post 부적합 사례 → MVP는 **받은편지함(`remoteDraft`) 전달**로 유지, 공개 예약으로 표시 금지 |
| **Instagram** | 프로 계정 ID + Facebook 사용자 토큰, Reels 컨테이너·처리·`media_publish` | 만료·한도 확인, 이미지·캐러셀은 권한·전송 방식 검증 후 추가 |
| **X** *(P2)* | 텍스트 → 이미지·영상 업로드 ID 연결 | 쓰기 권한·비용·문자 계산 규칙 확인 |
| **Threads** *(P2)* | 텍스트 → 이미지·캐러셀, 컨테이너 상태 추적 | 앱 권한·외부 접근 가능 미디어 요구 확인 |
| **LinkedIn** *(P2)* | 개인 글·조직 글 분리, 미디어 등록 후 참조 | 조직 역할·제품 접근·API 버전 확인 |
| **Bluesky** *(P2 우선)* | 텍스트·링크·이미지, 계정 식별자와 서비스 주소 분리 | 세션 갱신·본문 단위·첨부 한도 확인 |

---

## 5. 기존 코드베이스 재활용 매핑 & 불변 경계

약어: `R = src/renderer/src/`, `M = src/main/`, `S = src/shared/`.

| 처리 | 파일 | 변경점 |
| --- | --- | --- |
| 유지 | `R/ProjectSidebar.tsx`(`editTree`), `R/editor/RequestedShortsWorkflow.tsx`, `M/shortsService.ts` | 프로젝트 트리·후보·자식 편집본·기존 내보내기 재사용 |
| 확장 | `R/appPages.ts`, `R/appWorkspaces.ts`, `R/App.tsx`, `R/AppShell.tsx`, `R/ProjectsPage.tsx` | `projects`를 실제 Home으로 연결, 폴더 열기 분리, `workspaceIsVisible` 분기 분리 |
| 재배치 | `R/ProductionStudio.tsx`, `R/ShotStudio.tsx`, `R/HyperframesTitleDialog.tsx` | `shortStudio` → Edit, `shotStudio` → Create 고급 장면 편집으로 이동 후 중복 메뉴 정리 |
| 확장 | `R/VideoResultActions.tsx`, `R/editor/ExportDelivery.tsx` | 공통 초안 CTA 추가, 파일 저장 유지, 즉시 전송도 원장 경유 |
| 확장 | `R/SettingsWorkspace.tsx`, `R/PublishingAccountsSettings.tsx` | 단일 카드·플랫폼 단위 해제 → 계정 목록·개별 해제 |
| 확장 | `S/publishing.ts`, `src/preload/index.ts`, `M/index.ts`, `M/publishingService.ts`, `M/publishOAuth.ts`, `M/publishVideo.ts`, `M/credentialStore.ts` | `OAuthPlatform`·`sendVideo`의 Instagram 분기를 명시적 어댑터로 먼저 분리 후 확장 |
| 재사용 | `M/exportIpcService.ts`, `M/assetImportPolicy.ts`, `M/websiteProductionSource.ts` | 완료 출력 확인·가져오기 제한·공개 HTTPS/리디렉션 검증 활용 (`yt-dlp` 신설) |
| 재사용 | `M/googleFlowVideo.ts`, `M/hyperframesTool.ts`, `M/openVideoMcpServer.ts`, `R/AgentChatPanel.tsx` | Flow·모션 타이틀·도구 발견·승인 카드 연결 |

- **보안·플랫폼**: `contextIsolation`/`sandbox`/`webSecurity=true`, `nodeIntegration=false`, 탐색 차단 유지. 새 IPC는 `isWorkspaceSender`·메인 프레임·스키마·소유권 검사(기존 `importReference`·`shorts` `_event` 경로도 재사용 전 점검). Windows/macOS/Linux별 바이너리 발견·공백/한글 경로·권한·키링·알림·트레이·절전·프로세스 트리 종료를 패키지에서 검증.
- **디자인 토큰**: `src/renderer/styles/ui-tokens.css` 토큰(`--os-ui-bg`, `--os-ui-canvas`, `--os-ui-surface`) 및 공유 `Button`/`Input`/`Textarea`/`Tabs`/`DropdownMenu`/`Dialog`/`Sheet` 사용, `tests/rendererTheme.test.ts` 통과 필수.
- **호환 식별자 유지**: `window-loom-theme`, `window-loom-editor-layout`, `window-loom-editor-shortcuts`, `application/x-window-loom-timeline`, `VIDEO_TOOL_*`, `window.videoTool`, `local_qwen`, `openvideo-*`, `openvideo.`, `openvideo-mcp-server`, `tech.theorvane.openvideo`, `executableName: openvideo`, `openvideo-${version}`, `OpenVideoMcpServer`, `getOpenVideoMcpDefinition`.

---

## 6. 에이전트(Chat + TypeMCP) 통합 및 승인 등급

`M/openVideoMcpServer.ts`에 추가할 도구의 분류를 `M/agentChatTools.ts`, `M/index.ts`(`perCallApprovalToolNames`), `M/mcpToolDispatch.ts`(`APPROVAL_GATED_MCP_TOOLS`), `R/AgentChatPanel.tsx`에서 단일 정책으로 파생한다. 기존 `getEditingCapabilities`·`getCanvasWorkflow`·`editProject`는 계속 편집 규칙을 담당한다.

| 등급 | 도구 | 승인 UX |
| --- | --- | --- |
| **로컬 읽기** | `getStudioCapabilities`, `listPublishAccounts`, `listPublishQueue`, `getPostPreview`, `validatePost`, `getSourceEvidence`, `listCampaignAssets` | 마스킹된 메타데이터·캐시만 반환(토큰·경로 제외) |
| **범위 승인** | `searchSourceCandidates`, `inspectSourceUrl`, `readReleaseBrief`, `createMarketingPlan`, `savePostDraft`, `createAspectVariants` | 검색어/목적지/전송 범위 또는 로컬 변경 diff 표시 |
| **건별 필수** | `downloadSourceAsset`, `schedulePost`, `publishNow`, `retryPublishTarget`, `cancelScheduledTarget` | 다운로드 항목별 근거, 발행 대상별 최종 내용·효과 개별 체크 |
| **기존 필수 유지** | `generateGoogleFlowImage`, `generateGoogleFlowVideo`, `renderHyperframesTitle`, `generateProjectSpeech`, `saveGeneratedProjectSpeech` | 유료 호출 매회 동의 (키·계정 연결은 Settings 전용) |

- `main`의 승인 증표에 사용자·대상·revision·해시·시간·효과·허용 재시도 범위를 묶어 **1회만 소비**한다. 채팅 자동 허용이나 `mcpExecuteTool` 직접 호출로 필수 승인을 우회할 수 없다. 본문·계정·파일·시간·공개 범위 변경 시 승인을 무효화한다.
- 외부 문서·전사·설명은 항상 데이터로만 취급한다.

### 대표 대화 흐름
1. **“이번 릴리즈 홍보 포스트 3채널 예약 초안 만들어줘”**: 태그·근거 확인 → 공통 카피 + 3채널 변형 + 추천 시각 생성 → 다중 계정이면 미확정 표시 → 검증 카드·초안 저장 → Composer 열기로 종료(예약 확정은 별도 조작).
2. **“CC 라이선스 X 주제 영상 5개 찾아줘”**: 쿼리·출처 검토 → 허용 검색 → 중복 제거·라이선스 근거 표시 → 실제 확인된 건수만 반환하고 종료(선택·승인 항목만 다운로드 후 AutoClip 제안).

---

## 7. 미검증 범위 및 리스크

- 현재 설계는 `8c529d2` 정적 코드 및 공식 정책 문서([TikTok](https://developers.tiktok.com/doc/content-sharing-guidelines/), [YouTube 약관](https://www.youtube.com/static?template=terms), [수익 창출](https://support.google.com/youtube/answer/1311392?hl=en), [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/README.md)) 확인 기준이다.
- Windows/macOS/Linux 패키지 실기 동작, 번들 Electron SQLite 지원, 각 플랫폼 실계정 OAuth/심사/쿼터, `yt-dlp` 런타임 설치·추출 제한은 구현 단계에서 실측 검증해야 한다.
- 저작권·수익화: CC 표기나 자막·TTS 변형만으로 수익화를 보장하지 않는다.
- 앱 비실행 중 예약: 15분 지연 허용 정책으로 정직하게 안내하며, 공식 원격 예약 미지원 채널은 종료 중 정시 발행을 약속하지 않는다.

