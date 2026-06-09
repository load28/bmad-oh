# BMAD-Slack Orchestrator — 설계 명세서

- 작성일: 2026-06-09
- 상태: 승인됨 (설계 단계 완료, 구현 플랜 대기)
- 한 줄 요약: Slack의 AI 에이전트/어시스턴트 기능을 입출력으로, Claude Agent SDK를 엔진으로 삼아, 대상 레포에 설치된 **실제 BMAD method 스킬을 그대로 구동**하여 기획문서의 생성·이슈·PR 라이프사이클을 대화로 관리하는 오케스트레이터.

---

## 1. 목적과 배경

PM과 이해관계자가 Slack에서 대화하는 것만으로, 특정 레포의 기획문서를 BMAD method 흐름에 따라 생성·수정하고, 그 결과를 **항상 GitHub PR을 통해서만** 반영한다. 핵심 가치는 BMAD가 가진 "함께 수정되어야 할 부분 / 추가로 고려할 부분 / 다른 기획과 충돌하는 부분"을 검토하고 **역으로 사용자에게 되묻는** 능력을 Slack 위에서 그대로 활용하는 것이다.

**비목표 (YAGNI)**
- BMAD 로직의 재구현 — 절대 하지 않는다. 실제 스킬을 호출만 한다.
- 권한/역할 구분 — 하지 않는다(누구나 이슈·PR 모두 사용).
- 다중 레포 동시 지원 — MVP는 고정 단일 레포.
- 공개 배포/멀티테넌시 — MVP는 Socket Mode 로컬 단일 프로세스.

---

## 2. 확정된 기술 결정

| 항목 | 결정 | 근거 |
|---|---|---|
| 실행 엔진 | **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`) | Claude Code 엔진을 라이브러리로 그대로 사용. 스킬 로딩·세션 resume·`canUseTool`·권한모드 지원 (✅ code.claude.com/docs/agent-sdk) |
| BMAD | 대상 레포의 `.claude/skills/bmad-*` (v6, 순수 스킬) + `_bmad/` | 재구현 없이 그대로 로드 |
| 대상 레포 | 고정 단일 레포, **오케스트레이터는 레포 비종속** (`TARGET_REPO_PATH` 주입) | MVP. BMAD는 사용자가 그 레포에 `npx bmad-method install`로 설치 |
| Slack UI | **Assistant 패널**(`assistant.threads`) + **추천 프롬프트**(`setSuggestedPrompts`) 1차 surface | 스크린샷의 사이드 패널 UX |
| 이슈/PR 백엔드 | **GitHub** (Issues + PR), Octokit | 표준 |
| Slack 연결 | **Socket Mode + 로컬 실행** | 공개 URL 불필요, 프로토타이핑 최적 |
| 런타임 | **TypeScript + Bun** | 선호 스택, Bolt·Agent SDK 모두 지원 |
| 상태 저장 | **SQLite** | 저마찰 프로토타이핑 선호 |
| 모델 | `claude-opus-4-8` | 최신·최고 성능, API 키 사용 |
| 버전 기준 | **Git 커밋 SHA 핀** | 문서 포맷 변경 불필요, 정확 |
| 격리 | 스레드별 **git worktree** | experimental sandbox 격리 원칙 |

---

## 3. 아키텍처

### 3.1 3-레이어 구조

```
┌─ Slack (얼굴) ──────────────┐     ┌─ 오케스트레이터 (TS+Bun) ─────────┐     ┌─ BMAD (브레인) ────┐
│ Assistant 패널 (스레드 대화) │     │ • thread_ts ↔ SDK session 매핑    │     │ 대상 레포의         │
│ 슬래시 커맨드 (/plan-*)       │◄───►│ • Git worktree 생성·커밋·PR       │◄───►│ .claude/skills/     │
│ Block Kit (버튼/셀렉트/모달)  │     │ • GitHub Issue/PR (Octokit)       │     │   bmad-* (그대로)   │
│ Socket Mode (로컬)           │     │ • Claude Agent SDK query() 구동   │     │ _bmad/ 워크플로우    │
└─────────────────────────────┘     │ • canUseTool → Slack UI 중계      │     └────────────────────┘
                                     │ • 버전 diff·이슈 핀 (SQLite)       │
                                     └────────────────────────────────────┘
```

### 3.2 불변 원칙 (Architectural Invariant)

> **오케스트레이터는 BMAD의 검토·facilitation·문서작성 로직을 절대 재구현하지 않는다.**

오케스트레이터의 책임은 BMAD *주변*에만 있다:
1. Slack 입출력 (메시지·커맨드·Block Kit UI 중계)
2. git worktree / 커밋 / 버전 diff
3. GitHub Issue / PR
4. 세션·버전 상태 (SQLite)
5. BMAD 스킬을 **언제·어떤 순서로·무엇을 검토하며** 호출할지의 *지휘* (시스템 프롬프트)

BMAD 스킬 자체의 내용(충돌 검토 방식, PRD 작성법 등)은 손대지 않는다. 이것이 "흉내가 아니라 그대로 이용"의 코드 수준 보장이다.

---

## 4. BMAD 통합 방식

### 4.1 Agent SDK 호출 형태

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";

for await (const msg of query({
  prompt: userText,                       // 또는 async iterable
  options: {
    cwd: worktreePath,                    // 스레드별 worktree
    resume: sessionId,                    // 스레드 = 멀티턴 세션
    settingSources: ["project"],          // .claude/skills 로드
    skills: "all",                        // bmad-* 전부 사용 가능
    permissionMode: "acceptEdits",        // 문서 편집 자동 승인
    systemPrompt: { type: "preset", preset: "claude_code", append: ORCHESTRATION_RULES },
    canUseTool,                           // AskUserQuestion·위험동작 게이트
  },
})) { /* assistant/result 메시지 처리 → Slack */ }
```

- 세션 id는 `system/init` 또는 `result` 메시지의 `session_id`에서 캡처해 SQLite에 저장.
- 다음 Slack 메시지에서 `resume: sessionId`로 같은 대화 이어감.

### 4.2 "내 플로우를 에이전트에 녹인다" — `ORCHESTRATION_RULES`

`systemPrompt.append`로 워크플로우를 주입한다. 핵심 지시(요지):

> 너는 이 레포의 기획문서를 BMAD method로 관리하는 오케스트레이터다.
> - 변경 요청을 받으면 **반드시 적절한 bmad 스킬**(예: `bmad-correct-course`, `bmad-edit-prd`, `bmad-prd`, `bmad-create-prd`)을 호출해 처리한다. 직접 문서를 쓰지 말고 스킬의 흐름을 따른다.
> - 변경 시 항상 **① 기존 기획 중 함께 수정되어야 할 위치, ② 추가로 고려해야 할 점, ③ 다른 기획과 충돌하는 부분**을 검토한다.
> - 불확실하거나 사용자의 결정이 필요하면 `AskUserQuestion`으로 되묻는다. 선택지가 있으면 옵션을 제공한다.
> - 모든 수정/생성은 직접 커밋하지 않는다. worktree에서 작업 후 오케스트레이터의 승인 게이트를 거친다.
> - 이슈 기반이든 직접 변경이든 **동일한 검토 경로**를 따른다.

이로써 BMAD 스킬은 그대로 두고, "언제·무엇을·어떤 순서로"만 우리가 프롬프트로 지휘한다.

### 4.3 `canUseTool` → Slack UI 중계

`canUseTool(toolName, input)` 콜백에서:
- `toolName === "AskUserQuestion"`:
  - `input.questions[].options`가 있으면 → **Block Kit 버튼/셀렉트로 렌더** → 클릭 회수 → `{ behavior:"allow", updatedInput: { ...input, answers } }` 반환.
  - 옵션이 없으면(자유서술) → 스레드에 질문 텍스트 게시 → 다음 사용자 메시지를 답으로 사용.
- `toolName === "Bash"` 이고 `gh pr create`/직접 push 패턴 → **차단**(`behavior:"deny"`). PR 생성은 오케스트레이터가 승인 게이트 후 직접 수행.
- 그 외 파일 편집/읽기/안전한 git 조회 → 허용.

> 콜백은 query 반복 중 대기한다. Slack 응답(버튼 클릭/메시지)을 기다리는 Promise를 await하는 구조로, MVP 단일 프로세스에서 허용된다.

---

## 5. 핵심 플로우

1차 surface는 **Slack Assistant 패널**이다. 사용자가 앱(어시스턴트)을 열면 전용 사이드 스레드가 뜨고, `setSuggestedPrompts`로 진입 액션(신규 기획 / 이슈 올리기 / 열린 이슈 / PR 만들기)을 **추천 프롬프트 버튼**으로 제시한다. 슬래시 커맨드(`/plan-*`)는 동일 동작의 보조 진입점이다. 전 플로우는 이 어시스턴트 스레드 안에서 진행되며, **선택 가능한 입력은 Block Kit UI(버튼/셀렉트/모달)를 우선 사용한다.**

> 대상 레포는 `TARGET_REPO_PATH`로 주입받으며 오케스트레이터는 그 레포에 무엇이 설치됐는지 가정하지 않는다 — `.claude/skills/bmad-*`가 있으면 로드한다. BMAD 설치는 사용자가 해당 레포에서 `npx bmad-method install`로 수행한다(오케스트레이터 책임 아님).

### 5.1 `/plan-new` — 신규 기획 생성 (PM)
1. 모달로 문서 종류·제목 입력.
2. 스레드 생성 → 오케스트레이터가 BMAD 생성 플로우(`bmad-product-brief`→`bmad-prd`…) 유도.
3. BMAD facilitation 질문은 Block Kit/텍스트로 중계, 사용자 응답을 resume으로 전달.
4. 문서 완성 → worktree 커밋 → diff 요약 → 승인 버튼 → PR.

### 5.2 `/plan-issue` — 변경요청을 이슈로 (누구나)
1. 스레드에서 대화로 "어떤 방향으로 바꿀지" 정리(BMAD가 충돌/고려사항 검토하며 질문).
2. 정리된 이슈 초안을 **버튼(등록/수정/취소)** 으로 확인.
3. 등록 시 → 대상 문서들의 **현재 HEAD SHA를 핀**으로 이슈 본문 + SQLite에 기록 → GitHub Issue 생성.

### 5.3 `/plan-issues` — 열린 이슈 조회 (PM)
- 열린 이슈를 **섹션 + 버튼** 리치 리스트로 표시. 각 항목에 "PR로 만들기" 액션.

### 5.4 `/plan-pr` — 이슈 기반/직접 PR (PM)
1. **멀티셀렉트**로 이슈 선택: 0개(직접 변경)·1개·여러 개 가능.
2. (직접 변경이면) 스레드에서 변경 의도를 대화로 수집.
3. **버전 팔로업 검토** (§6) 후 동일 BMAD 검토 경로 실행 — 충돌/공동수정/추가고려를 검토하고 필요시 질문.
4. worktree에서 문서 수정·커밋 → **diff 요약을 스레드에 표시** → **승인 버튼**.
5. 승인 시 브랜치 push + Octokit으로 PR 생성, 묶인 이슈에 `Closes #n` 링크.

---

## 6. 버전 팔로업 (핵심 난이도)

문제: 이슈는 "버전 N(=SHA_pin) 기준"으로 제기됐는데, PR 생성 시점에 문서가 이미 N+k로 바뀌어 있을 수 있다. 그 사이 변경분을 반영하지 않으면 충돌하거나 낡은 내용을 덮어쓴다.

알고리즘:
1. **핀 기록**: 이슈 생성 시 대상 문서별 `HEAD SHA`를 SQLite `issue_pins(issue_number, doc_path, pinned_sha)`에 저장(이슈 본문에도 명시).
2. **PR 시점 비교**: `/plan-pr`에서 선택된 각 이슈의 `pinned_sha`를 현재 `main HEAD`와 비교.
3. **변경 감지**: `git diff <pinned_sha>..HEAD -- <doc_path>`가 비어있지 않으면 → 그 diff를 BMAD 검토 컨텍스트에 주입.
4. **처음부터 재검토**: 오케스트레이터는 "원래 이슈 의도 + 그 사이 문서 변경분(diff) + 현재 최신 문서"를 함께 BMAD 스킬에 넘겨, 최신 버전 기준으로 **재검토**하고 새로 생긴 충돌을 다시 질문한다.
5. **여러 이슈 묶기**: 선택된 모든 이슈의 핀을 비교, 변경분을 모두 포함해 보수적으로 재검토.

> 재검토 역시 BMAD 스킬을 호출해서 수행한다(우리가 충돌 판단 로직을 짜지 않는다). 우리는 diff 수집과 컨텍스트 조립만 담당.

---

## 7. 상태 모델 (SQLite)

```sql
-- 스레드 = BMAD 세션
CREATE TABLE threads (
  thread_ts     TEXT PRIMARY KEY,   -- Slack 스레드 식별자
  session_id    TEXT,               -- Agent SDK 세션 id (resume용)
  worktree_path TEXT,
  flow          TEXT,               -- new | issue | pr
  base_sha      TEXT,               -- worktree 생성 시점 main HEAD
  created_at    TEXT
);

-- 이슈가 기준 삼은 문서 버전 핀
CREATE TABLE issue_pins (
  issue_number  INTEGER,
  doc_path      TEXT,
  pinned_sha    TEXT,
  PRIMARY KEY (issue_number, doc_path)
);

-- /plan-pr 에서 묶인 이슈
CREATE TABLE pr_issues (
  thread_ts     TEXT,
  issue_number  INTEGER,
  PRIMARY KEY (thread_ts, issue_number)
);
```

---

## 8. 프로젝트 구조

```
bmad-slack-orchestrator/
  src/
    slack/         # Bolt 앱(Socket Mode), 커맨드 핸들러, Block Kit 빌더
    agent/         # Agent SDK query 래퍼, canUseTool→Slack 중계, 세션 캡처
    git/           # worktree 생성/정리, 커밋, 버전 diff
    github/        # Octokit: 이슈 생성/조회, PR 생성, Closes 링크
    session/       # SQLite 접근(threads/issue_pins/pr_issues)
    orchestrator/  # 플로우 조립 + ORCHESTRATION_RULES 시스템 프롬프트
    config.ts      # env 로드, TARGET_REPO 경로
  .env             # 키 템플릿(키 이름만)
  .env.local       # 실제 시크릿 (gitignored)
  package.json
  tsconfig.json
```

각 모듈은 단일 책임 + 명확한 인터페이스로 격리(예: `git/`는 "worktree·커밋·diff"만, BMAD/Slack을 모름).

---

## 9. 설정 / 시크릿

`.env` (키 이름만, 커밋됨) / `.env.local` (실제 값, gitignored):
```
SLACK_BOT_TOKEN=
SLACK_APP_TOKEN=          # Socket Mode (xapp-)
SLACK_SIGNING_SECRET=
ANTHROPIC_API_KEY=
GITHUB_TOKEN=             # repo 권한 (이슈/PR)
TARGET_REPO_PATH=        # BMAD 설치된 대상 레포 로컬 경로
TARGET_REPO_SLUG=        # owner/repo (Octokit)
```

Slack 앱 매니페스트: Assistant(`assistant.threads`) 기능 활성 + 슬래시 커맨드 `/plan-new`, `/plan-issue`, `/plan-issues`, `/plan-pr` 등록 + Socket Mode 활성.

---

## 10. 에러 처리

| 상황 | 처리 |
|---|---|
| Agent SDK `result.subtype` 에러(`error_max_turns` 등) | 스레드에 사유 명시, 세션 보존 후 재시도 안내 |
| 세션 만료/유실 | 새 세션 시작 안내, 이전 worktree 상태 보존 |
| worktree 충돌/더티 | 충돌 파일 표시, 사용자 선택(폐기/수동해결) |
| GitHub 권한/충돌(409) | 메시지·request_id 표시 |
| Slack 응답 타임아웃(canUseTool 대기) | 일정 시간 후 스레드에 재촉/취소 안내 |
| 버전 팔로업 중 재검토 충돌 | BMAD 질문을 그대로 사용자에게 surface |

---

## 11. 테스트 전략

- **통합 우선**: git worktree·커밋·diff, Octokit 흐름은 **testcontainers**(실제 git 레포 픽스처, 모킹 지양)로 검증.
- Agent SDK 호출은 얇은 래퍼로 감싸 계약 테스트(스킬 로딩·세션 resume·canUseTool 분기).
- 버전 팔로업 로직(§6)은 픽스처 레포에서 "이슈 핀 → 문서 변경 → diff 주입" 시나리오를 골든 테스트.
- Slack Block Kit 빌더는 순수 함수로 분리해 스냅샷 테스트.

---

## 12. 단계적 구현 순서 (구현 플랜에서 상세화)

1. 스캐폴드(Bun/TS) + config + SQLite 스키마 + 대상 레포 연결 확인.
2. Agent SDK 래퍼: 고정 레포 worktree에서 BMAD 스킬 1개 호출 + 세션 resume 검증.
3. Slack Bolt(Socket Mode) Assistant 스레드 ↔ SDK 세션 왕복(텍스트만).
4. `canUseTool` → Block Kit(AskUserQuestion 옵션→버튼) 중계.
5. `/plan-new` 전체 경로 → worktree 커밋 → 승인 → PR.
6. `/plan-issue` + 이슈 핀 기록.
7. `/plan-issues` 리치 리스트 + `/plan-pr` 멀티셀렉트.
8. 버전 팔로업(§6) 재검토.
9. 에러 처리·격리 정리.

---

## 부록 A. 참고 사실 출처

- ✅ Agent SDK: 스킬 로딩(`settingSources`+`skills`), `cwd`, 세션 `resume`, `canUseTool`(AskUserQuestion·권한 게이트), `systemPrompt` preset+append — code.claude.com/docs/en/agent-sdk.
- ✅ BMAD v6 구조: `aia/.claude/skills/bmad-*`(44개 순수 스킬, `.claude/commands` 없음), `_bmad/_config/bmad-help.csv`(메뉴코드↔스킬·phase·선후행) — 로컬 확인.
- ✅ 모델 `claude-opus-4-8` — claude-api 스킬 모델 카탈로그.
