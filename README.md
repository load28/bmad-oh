# bmad-slack-orchestrator

Slack Assistant 패널에서 대화로, 대상 레포의 실제 BMAD method 스킬을 로컬 Claude Code CLI(stream-json)로 구동해
기획문서를 생성·수정하고 GitHub Issue/PR로만 반영하는 오케스트레이터.

## 아키텍처

Slack(Bolt, Socket Mode, Assistant 패널 + Block Kit) ↔ 오케스트레이터(Bun/TS: git worktree·diff·Octokit·SQLite·로컬 `claude` CLI spawn) ↔ BMAD(대상 레포의 `.claude/skills/bmad-*`, 그대로 호출).
오케스트레이터는 BMAD 로직을 재구현하지 않고, 시스템 프롬프트로 "언제 무엇을" 호출할지만 지휘한다.

## 사전 준비

1. 대상 레포에서 BMAD 설치: `npx bmad-method install` (BMAD v6 — `.claude/skills/bmad-*` + `_bmad/` 생성)
2. Slack 앱 생성:
   - Agents & AI Apps(Assistant) 기능 활성
   - Socket Mode 활성 (App-Level Token `xapp-`)
   - 슬래시 커맨드 등록: `/plan-new`, `/plan-issue`, `/plan-issues`, `/plan-pr`
   - Bot 권한(scopes): `assistant:write`, `chat:write`, `commands`, `im:history`
3. 로컬에 Claude Code CLI 설치 + 로그인(`claude` 명령이 PATH에 있어야 함; 경로가 다르면 `CLAUDE_CODE_PATH`로 지정)
4. `.env`의 키 이름을 참고해 `.env.local`에 실제 값 채우기(gitignored):
   `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET`, `GITHUB_TOKEN`, `TARGET_REPO_PATH`, `TARGET_REPO_SLUG`, `PLANNING_GLOB`(선택), `ANTHROPIC_API_KEY`(선택 — 비우면 로컬 claude 로그인 자격증명 사용)

## 실행

```bash
bun install
bun test                       # 단위/통합 테스트
bun run smoke:agent "기획문서 목록을 알려줘"   # 로컬 claude CLI 라이브 스모크 (claude 로그인 + TARGET_REPO_PATH 필요)
bun run start                  # Slack 봇 가동 (Socket Mode)
```

## OpenRouter로 모델 라우팅

claude CLI는 OpenRouter의 Anthropic 호환 엔드포인트로 그대로 붙는다(프록시 불필요).
.env.local에 아래를 설정하면 OpenRouter 경유로 동작한다:

- `ANTHROPIC_BASE_URL=https://openrouter.ai/api`
- `ANTHROPIC_API_KEY=<OpenRouter API 키>` (OpenRouter bearer 토큰으로 전달됨; 코드가 ANTHROPIC_AUTH_TOKEN으로 매핑)
- `MODEL=anthropic/claude-opus-4.8`

비워두면 로컬 claude 로그인 자격증명으로 Anthropic 직결(`MODEL` 기본값 `claude-opus-4-8`) 동작한다.
이전에 Anthropic 계정으로 Claude Code 로그인 이력이 있으면 OpenRouter 사용 시 캐시 세션 충돌이 날 수 있다.

## 흐름

어시스턴트 패널의 추천 프롬프트(또는 스레드에 `/plan-*` 입력)로 진입하거나, 채널에서 직접 슬래시 커맨드로 진입한다. 두 진입 경로 모두 동일한 `handleUserTurn` 핸들러로 처리된다.

- **신규 기획(`/plan-new`)**: 봇이 채널에 쓰레드 루트 메시지를 포스팅 → 사용자가 쓰레드에 설명 입력 → BMAD 생성 턴 → 작업트리 diff를 승인 블록으로 제시 → 승인 시 커밋·push·PR(이슈 없음).
- **이슈(`/plan-issue`)**: 봇이 채널에 쓰레드 루트 메시지를 포스팅 → 사용자가 쓰레드에 변경 설명 입력 → BMAD 검토 턴 → 요약을 `이슈로 등록/취소` 버튼으로 확인 → 등록 시 모든 기획문서를 현재 HEAD로 핀(`git ls-files`) → GitHub Issue 생성 + 핀 기록.
- **이슈→PR(`/plan-issues`·`/plan-pr`)**: 열린 이슈 멀티셀렉트 → 선택 이슈의 핀 대비 버전 팔로업(변경분이 있으면 재검토) → BMAD 적용 턴 → 승인 블록 → 승인 시 커밋·push·PR(선택 이슈 `Closes #n`, 본문에 버전 팔로업 노트 포함).
- 변경은 항상 worktree에서 작업 → 승인 게이트 → PR. 직접 커밋/푸시는 권한 게이트로 차단.
- BMAD가 충돌·공동수정·추가고려를 검토하고, 결정이 필요하면 Slack 버튼/스레드로 되묻는다.
- 채널 슬래시 커맨드(`/plan-new`·`/plan-issue`)가 동작하려면 봇이 해당 채널에 있고 `message.channels` 이벤트를 구독해야 한다.

## 알려진 제한 (MVP)

- 권한 구분 없음(누구나 이슈·PR).
- worktree 자동 정리 없음(`Worktree.remove` 존재하나 미호출).
- `onAsk` 대기 Promise에 타임아웃 없음(응답 없으면 해당 턴이 멈춤).
- 세션/초안 상태(`drafts`/`nextFlow`/`prFollowup`/`ownedThreads`)는 인메모리 Map/Set — 재시작 시 소실, 무한 증가(스레드 키 비eviction).
- stream-json 메시지 파싱은 `any` 기반(CLI 출력 스키마에 대한 타입 정의 없음).
- 라이브 미검증: 실제 Slack 앱/Octokit 경로는 토큰·BMAD 설치 레포가 있어야 첫 구동 확인 가능.

## 구조

`src/config.ts`(env), `src/session/db.ts`(SQLite), `src/git/{worktree,diff}.ts`, `src/github/client.ts`(포트+Octokit), `src/agent/{prompt,permissions,runner}.ts`, `src/slack/{blocks,interaction,assistant,app}.ts`, `src/orchestrator/{flows,followup,turn}.ts`.
설계·플랜: `docs/superpowers/specs/` 및 `docs/superpowers/plans/`.
