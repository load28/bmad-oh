# bmad-slack-orchestrator

Slack Assistant 패널에서 대화로, 대상 레포의 실제 BMAD method 스킬을 Claude Agent SDK로 구동해
기획문서를 생성·수정하고 GitHub Issue/PR로만 반영하는 오케스트레이터.

## 아키텍처

Slack(Bolt, Socket Mode, Assistant 패널 + Block Kit) ↔ 오케스트레이터(Bun/TS: git worktree·diff·Octokit·SQLite·Agent SDK 구동) ↔ BMAD(대상 레포의 `.claude/skills/bmad-*`, 그대로 호출).
오케스트레이터는 BMAD 로직을 재구현하지 않고, 시스템 프롬프트로 "언제 무엇을" 호출할지만 지휘한다.

## 사전 준비

1. 대상 레포에서 BMAD 설치: `npx bmad-method install` (BMAD v6 — `.claude/skills/bmad-*` + `_bmad/` 생성)
2. Slack 앱 생성:
   - Agents & AI Apps(Assistant) 기능 활성
   - Socket Mode 활성 (App-Level Token `xapp-`)
   - 슬래시 커맨드 등록: `/plan-new`, `/plan-issue`, `/plan-issues`, `/plan-pr`
   - Bot 권한(scopes): `assistant:write`, `chat:write`, `commands`, `im:history`
3. `.env`의 키 이름을 참고해 `.env.local`에 실제 값 채우기(gitignored):
   `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `SLACK_SIGNING_SECRET`, `ANTHROPIC_API_KEY`, `GITHUB_TOKEN`, `TARGET_REPO_PATH`, `TARGET_REPO_SLUG`, `PLANNING_GLOB`(선택)

## 실행

```bash
bun install
bun test                       # 단위/통합 테스트
bun run smoke:agent "기획문서 목록을 알려줘"   # Agent SDK 라이브 스모크 (ANTHROPIC_API_KEY + TARGET_REPO_PATH 필요)
bun run start                  # Slack 봇 가동 (Socket Mode)
```

## 흐름

- 어시스턴트 추천 프롬프트 또는 `/plan-*`로 진입: 신규 기획 / 이슈 / 이슈 목록 / PR.
- 변경은 항상 worktree에서 작업 → 승인 → PR. 직접 커밋/푸시 금지(권한 게이트로 차단).
- 이슈는 기준 커밋 SHA를 핀으로 기록. PR 생성 시점에 문서가 바뀌었으면 변경분을 반영해 처음부터 재검토(버전 팔로업).
- BMAD가 충돌·공동수정·추가고려를 검토하고, 결정이 필요하면 Slack 버튼/스레드로 되묻는다.

## 알려진 제한 (MVP)

- 권한 구분 없음(누구나 이슈·PR).
- worktree 자동 정리 없음(`Worktree.remove` 존재하나 미호출).
- `onAsk` 대기 Promise에 타임아웃 없음(응답 없으면 해당 턴이 멈춤).
- `pr_approve`의 `followupNote`는 현재 빈 값(향후 confirm 단계의 BMAD 편집 결과를 연결 예정).
- Agent SDK 옵션 객체는 일부 `as any` 캐스트 사용.
- `/plan-issue`·`/plan-new`는 현재 대화 안내까지만 — 실제 이슈 등록(computePins→gh.createIssue→setIssuePins) 조립은 다음 단계.

## 구조

`src/config.ts`(env), `src/session/db.ts`(SQLite), `src/git/{worktree,diff}.ts`, `src/github/client.ts`(포트+Octokit), `src/agent/{prompt,permissions,runner}.ts`, `src/slack/{blocks,interaction,assistant,app}.ts`, `src/orchestrator/{flows,followup,turn}.ts`.
설계·플랜: `docs/superpowers/specs/` 및 `docs/superpowers/plans/`.
