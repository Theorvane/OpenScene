# OpenScene 개인 콘텐츠 스튜디오 구현 계획

- **작성일**: 2026-12-29
- **설계 문서**: [2026-12-29-personal-content-studio-design.md](../specs/2026-12-29-personal-content-studio-design.md)
- **기준 커밋**: `8c529d2` (`dev`)
- **우선 채널**: `YouTube · Instagram Reels · TikTok 받은편지함(remoteDraft)` (글 중심 필요 시 `Bluesky` 우선 추가)
- **지연 허용**: 15분 이내 자동 실행, 초과 시 수동 검토 (외부 공개 호스팅 비활성, 유료 생성 매회 승인)

## 착수 전 공통 절차 (`AGENTS.md` 준수)

1. `gh auth login` 후 열린 GitHub 이슈·PR 및 `feat/desktop-workspace-baseline` 병합 상태 확인.
2. 각 항목(`A`~`Q`)을 개별 GitHub 이슈로 등록하고 `<type>/<issue-number>-<short-description>` 브랜치에서 작업 (`dev`/`main` 직접 커밋 금지).
3. 각 PR마다 루트 `npm run typecheck`, `npm test`, `npm run build` 및 Windows/macOS/Linux CI 확인.
4. 호환 식별자(`window-loom-*`, `openvideo-*`, `openvideo.`, `openvideo-mcp-server`, `VIDEO_TOOL_*`, `window.videoTool`, `local_qwen`, `tech.theorvane.openvideo`, `OpenVideoMcpServer`, `getOpenVideoMcpDefinition`)는 변경하지 않는다.

---

## P0 — 개인용 예약 배포 최소 경로 (A → H)

| ID | 작업 | 선행 | 주요 대상 파일 | 완료 판정 기준 |
| --- | --- | --- | --- | --- |
| **A** | 범위·배선 정합화 | - | `AGENTS.md`, `docs/hybrid-ai-editor-direction.md`, `src/shared/productScope.ts`, `src/main/inactiveGeneration.ts`, `src/main/index.ts`, `tests/inactiveGeneration.test.ts` | 기능별 활성/비활성 정책 단일 소스화, `openGoogleFlowChrome` 중복 등록 해소, REA `paidExecutionAllowed: false` 차단 및 음성 승인 회귀 통과 |
| **B** | 6레일 탐색 골격 & Home 연결 | A | `src/renderer/src/appPages.ts`, `src/renderer/src/appWorkspaces.ts`, `src/renderer/src/App.tsx`, `src/renderer/src/AppShell.tsx`, `src/renderer/src/ProjectsPage.tsx` | 무프로젝트 진입, 기존 폴더 열기 독립 액션, `workspaceIsVisible` 분기 분리, 미저장 전환 중단, 기존 `EditVersionTabs`·공유 채팅·`tests/rendererTheme.test.ts` 통과 |
| **C** | 배포 계약·어댑터 분리 | A | `src/shared/publishing.ts`, `src/main/publishOAuth.ts`, `src/main/publishVideo.ts` | `PublishAdapter` 인터페이스 도입, `OAuthPlatform`·Instagram 분기 제거, 3개 플랫폼별 영수증(`uploaded`/`published`/`remoteDraft`) 및 미지원 조합 거부 단위 테스트 |
| **D** | SQLite 원장 & 미디어 고정 | C | `src/main/exportIpcService.ts`, `src/main/publishingService.ts`, 신설 `src/main/publishStore.ts` | 번들 Electron SQLite 3개 OS 패키징 검증, `Account`·`Post/Revision`·`Target`·`Media`·`Approval`·`Job/Attempt/Receipt` 스키마, 재시작·원본 변경 후 해시 동일, 디스크 부족 시 부분 저장 0건 |
| **E** | 다중 계정 & 키 마이그레이션 | D | `src/main/credentialStore.ts`, `src/preload/index.ts`, `src/renderer/src/PublishingAccountsSettings.tsx`, `src/renderer/src/SettingsWorkspace.tsx` | `@publishing/{platform}` → `@publishing/{platform}/{uuid}` 저널 기반 이전(중단·재실행 안전), 같은 플랫폼 2계정 공존, 해제 후 재등장 방지, `safeStorage` 불가 시 저장/예약 차단 |
| **F** | Composer & 초안 흐름 | B, D, E | `src/renderer/src/editor/ExportDelivery.tsx`, `src/renderer/src/VideoResultActions.tsx`, 신설 Publish Composer UI | 완료 MP4 → 초안 생성, `공통 → 플랫폼 → 계정` 오버라이드 보존, 실시간 규격 검증, 승인 취소 시 외부 호출 0건 |
| **G** | 스케줄러 & Queue/History 목록 | F | `src/main/index.ts`, `src/main/publishingService.ts`, 신설 `src/main/publishScheduler.ts` | 가짜 시계 테스트로 동시 선점·임대 갱신·절전 복귀·15분 지연 경계·429/`Retry-After`·401 1회 갱신·타임아웃 `reconcile`/`unknown`·부분 성공 복구 검증 |
| **H** | Chat + TypeMCP 승인 공통화 | F, G | `src/main/openVideoMcpServer.ts`, `src/main/mcpToolDispatch.ts`, `src/main/agentChatTools.ts`, `src/renderer/src/AgentChatPanel.tsx` | 읽기/범위 승인/건별 필수 단일 정책 파생, `main` 1회성 승인 증표, 초안 요청 시 전송 0건, 직접 `mcpExecuteTool`·과거 승인 재사용 거부 |

---

## P1 — 두 제작 흐름 완주 (I → N)

| ID | 작업 | 선행 | 주요 대상 파일 | 완료 판정 기준 |
| --- | --- | --- | --- | --- |
| **I** | Source 검색 (읽기 전용) | B, H | `src/main/websiteProductionSource.ts`, `src/main/openVideoMcpServer.ts`, 신설 `src/shared/externalMedia.ts`·`Source` UI | 프롬프트 → 수정 가능 쿼리, 검색 제공자/`yt-dlp` 추출기 분리, CC 엄격 필터 시 미확인 제외, 검색만 할 때 다운로드 0건 |
| **J** | `yt-dlp` 승인 다운로드 & Provenance | I | `src/main/assetImportPolicy.ts`, `src/main/index.ts`, 신설 `src/main/ytDlpService.ts` | 고정 argv/호스트·리디렉션 제한, 임시 저장 → `assertAssetImportQuota` → 해시 중복 검사, 취소 시 부분 파일 정리, 출처·라이선스 파생본 계승 |
| **K** | 외부 영상 리믹스 연결 | J, F | `src/renderer/src/ProductionStudio.tsx`, `src/renderer/src/editor/RequestedShortsWorkflow.tsx`, `src/main/shortsService.ts` | 후보 선택 → `9:16`·`16:9` 자식 편집본 → 출처문 포함 계정별 초안 생성(필수 출처 누락 경고), `shortStudio` 중복 메뉴 정리 |
| **L** | 오픈소스 릴리즈 카드 제작 | B, D | `src/main/websiteProductionSource.ts`, `src/renderer/src/HyperframesTitleDialog.tsx`, 신설 `Create` 스튜디오 UI | 고정 태그/commit 기반 GitHub README·릴리즈 수집(명령 실행 금지), 카드 5장 PNG·OG·썸네일 출력, 한글 넘침/안전 영역 검사 |
| **M** | 혼합 미디어 배포 | C, F, L | `src/shared/publishing.ts`, `src/main/publishVideo.ts`, `src/main/publishStore.ts` | 텍스트·단일 이미지·순서 있는 캐러셀(ALT) 계약 및 미지원 조합 거부. 첫 실제 채널은 접근 가능한 텍스트·이미지 어댑터 1개, Instagram 캐러셀은 별도 PR 검증 |
| **N** | 캘린더 뷰 | G | `src/renderer/src/App.tsx`, `src/renderer/src/AppShell.tsx`, Publish Calendar UI | 주·월·목록 동일 데이터 소스, 드래그·키보드 이동 시 확인 다이얼로그, 시간대 이동·DST 중복/미존재 처리·변경 시 재승인 |

---

## P2 — 확장 및 운영 마감 (O → Q)

| ID | 작업 | 선행 | 주요 대상 파일 | 완료 판정 기준 |
| --- | --- | --- | --- | --- |
| **O** | 모션 데모 & 선택형 생성 | K, L, H | `src/renderer/src/ShotStudio.tsx`, `src/main/hyperframesTool.ts`, `src/main/googleFlowVideo.ts` | `9:16`·`16:9`·`1:1`·`4:5` 모션 렌더, 유료 호출 거절 후에도 로컬 템플릿으로 완주, TTS 호출 단위 동의 |
| **P** | 신규 채널 어댑터(채널별 PR) | M | `src/shared/publishing.ts`, `src/main/publishOAuth.ts`, `src/main/publishVideo.ts` | `Bluesky`·`LinkedIn`·`Threads`·`X` 중 미구현 채널별 독립 PR: 승인·토큰 갱신·미디어·영수증·한도 계약 및 실계정 검증 |
| **Q** | 백그라운드·트레이 & OS 마감 | G, N | `src/main/index.ts`, `src/renderer/src/SettingsWorkspace.tsx` | Windows/macOS/Linux 마지막 창 닫기·명시 종료(체크포인트/임대 회수)·로그인 실행·업데이트 재시작·알림 거부 검증 |

---

## 1차 마일스톤 인수 체크리스트

- [ ] 릴리즈 1건에서 카드 세트(PNG) + 데모 영상을 생성해 계정별 초안에 연결
- [ ] 허가 영상 1건에서 쇼츠를 추출해 출처문과 함께 계정별 초안에 연결
- [ ] 다중 계정(최소 2개 대상) 발행 중 1개 대상만 실패시킨 뒤 해당 대상만 복구 → **중복 전송 0건** 확인
- [ ] 앱 종료·재시작 및 15분 초과 지연 시 자동 전송하지 않고 `수동 검토` 상태로 전환됨을 확인
- [ ] 루트 `npm run typecheck`, `npm test`, `npm run build` 및 `tests/rendererTheme.test.ts` 통과
