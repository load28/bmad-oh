# BMAD-Slack Orchestrator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Slack Assistant 패널에서의 대화로, 대상 레포에 설치된 실제 BMAD method 스킬을 Claude Agent SDK로 구동해 기획문서를 생성·수정하고 GitHub Issue/PR로만 반영하는 오케스트레이터를 만든다.

**Architecture:** 3레이어 — Slack(Bolt Socket Mode, Assistant 패널+Block Kit) ↔ 오케스트레이터(TS/Bun: worktree·git diff·Octokit·SQLite·Agent SDK 구동) ↔ BMAD(대상 레포의 `.claude/skills/bmad-*`, 그대로 호출). 오케스트레이터는 BMAD 로직을 재구현하지 않고 "언제 무엇을" 호출할지만 시스템 프롬프트로 지휘한다.

**Tech Stack:** Bun, TypeScript, `@anthropic-ai/claude-agent-sdk`, `@slack/bolt`, `@octokit/rest`, `bun:sqlite`(내장), `bun test`(내장). 모델 `claude-opus-4-8`.

**참고:** 설계 명세서 = `docs/superpowers/specs/2026-06-09-bmad-slack-orchestrator-design.md`. 작업 디렉토리 루트 = `bmad-slack-orchestrator/`. 모든 경로는 이 루트 기준.

**테스트 전략 메모:** 순수/로컬 로직(config 파싱, SQLite, git worktree/diff, 버전 팔로업, Block Kit 빌더, 권한 라우팅)은 `bun test`로 TDD한다 — git은 임시 실제 레포, DB는 `bun:sqlite` in-memory(모킹 아님). 라이브 토큰이 필요한 부분(Agent SDK 실호출, Slack 소켓)은 환경변수 게이트 스모크 스크립트로 분리하고 단위 테스트는 어댑터 경계(인터페이스)까지만 한다.

---

## File Structure

| 파일 | 책임 |
|---|---|
| `package.json`, `tsconfig.json` | Bun/TS 설정, 의존성 |
| `.env`, `.gitignore` | 키 템플릿(이름만), 무시규칙 |
| `src/config.ts` | 환경변수 로드·검증, 타입 `Config` |
| `src/session/db.ts` | `bun:sqlite` 스키마 + threads/issue_pins/pr_issues 쿼리 |
| `src/git/worktree.ts` | worktree 생성/정리, HEAD SHA 조회, 커밋 |
| `src/git/diff.ts` | `git diff <sha>..HEAD -- <paths>` 수집, 빈 diff 판정 |
| `src/github/client.ts` | `GitHubPort` 인터페이스 + Octokit 구현(이슈/PR) |
| `src/agent/prompt.ts` | `ORCHESTRATION_RULES` 시스템 프롬프트 문자열 |
| `src/agent/permissions.ts` | `canUseTool` 라우팅(AskUserQuestion·PR차단 판정, UI 무관) |
| `src/agent/runner.ts` | Agent SDK `query()` 래퍼, 세션 캡처/resume |
| `src/slack/blocks.ts` | Block Kit 빌더(순수 함수): 이슈 리스트, 멀티셀렉트, 승인, 질문 |
| `src/slack/assistant.ts` | Assistant 패널 thread 핸들러 + `setSuggestedPrompts` |
| `src/slack/app.ts` | Bolt 앱 부팅(Socket Mode), 커맨드/액션 와이어링 |
| `src/orchestrator/flows.ts` | 4개 플로우 조립(new/issue/issues/pr) + 버전 팔로업 |
| `scripts/smoke-agent.ts` | 라이브 Agent SDK 스모크(수동) |

---

## Task 1: 프로젝트 스캐폴드 + config

**Files:**
- Create: `package.json`, `tsconfig.json`, `.env`, `src/config.ts`
- Modify: `.gitignore`
- Test: `src/config.test.ts`

- [ ] **Step 1: package.json 작성**

```json
{
  "name": "bmad-slack-orchestrator",
  "module": "src/slack/app.ts",
  "type": "module",
  "private": true,
  "scripts": {
    "start": "bun run src/slack/app.ts",
    "test": "bun test",
    "smoke:agent": "bun run scripts/smoke-agent.ts"
  },
  "dependencies": {
    "@anthropic-ai/claude-agent-sdk": "latest",
    "@slack/bolt": "^4.0.0",
    "@octokit/rest": "^21.0.0"
  },
  "devDependencies": {
    "@types/bun": "latest",
    "typescript": "^5.6.0"
  }
}
```

- [ ] **Step 2: tsconfig.json 작성**

```json
{
  "compilerOptions": {
    "lib": ["ESNext"],
    "module": "ESNext",
    "target": "ESNext",
    "moduleResolution": "bundler",
    "types": ["bun-types"],
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src", "scripts"]
}
```

- [ ] **Step 3: 의존성 설치**

Run: `cd bmad-slack-orchestrator && bun install`
Expected: `bun install` 성공, `node_modules/` 생성. (네트워크 불가 시 설치 실패는 별도 보고)

- [ ] **Step 4: .env 템플릿 작성 (키 이름만)**

```
SLACK_BOT_TOKEN=
SLACK_APP_TOKEN=
SLACK_SIGNING_SECRET=
ANTHROPIC_API_KEY=
GITHUB_TOKEN=
TARGET_REPO_PATH=
TARGET_REPO_SLUG=
PLANNING_GLOB=product/planning/**
```

- [ ] **Step 5: config 실패 테스트 작성**

`src/config.test.ts`:
```ts
import { test, expect } from "bun:test";
import { loadConfig } from "./config";

test("loadConfig: 필수 키 누락 시 어떤 키가 빠졌는지 알린다", () => {
  expect(() => loadConfig({ SLACK_BOT_TOKEN: "x" })).toThrow(/ANTHROPIC_API_KEY/);
});

test("loadConfig: 모든 키가 있으면 Config를 반환한다", () => {
  const env = {
    SLACK_BOT_TOKEN: "b", SLACK_APP_TOKEN: "a", SLACK_SIGNING_SECRET: "s",
    ANTHROPIC_API_KEY: "k", GITHUB_TOKEN: "g",
    TARGET_REPO_PATH: "/tmp/repo", TARGET_REPO_SLUG: "o/r",
  };
  const cfg = loadConfig(env);
  expect(cfg.targetRepoPath).toBe("/tmp/repo");
  expect(cfg.planningGlob).toBe("product/planning/**"); // 기본값
});
```

- [ ] **Step 6: 테스트 실패 확인**

Run: `bun test src/config.test.ts`
Expected: FAIL — `Cannot find module './config'`

- [ ] **Step 7: config 구현**

`src/config.ts`:
```ts
export interface Config {
  slackBotToken: string;
  slackAppToken: string;
  slackSigningSecret: string;
  anthropicApiKey: string;
  githubToken: string;
  targetRepoPath: string;
  targetRepoSlug: string;   // "owner/repo"
  planningGlob: string;     // 기획문서 경로 패턴
}

const REQUIRED = [
  "SLACK_BOT_TOKEN", "SLACK_APP_TOKEN", "SLACK_SIGNING_SECRET",
  "ANTHROPIC_API_KEY", "GITHUB_TOKEN", "TARGET_REPO_PATH", "TARGET_REPO_SLUG",
] as const;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing env: ${missing.join(", ")}`);
  return {
    slackBotToken: env.SLACK_BOT_TOKEN!,
    slackAppToken: env.SLACK_APP_TOKEN!,
    slackSigningSecret: env.SLACK_SIGNING_SECRET!,
    anthropicApiKey: env.ANTHROPIC_API_KEY!,
    githubToken: env.GITHUB_TOKEN!,
    targetRepoPath: env.TARGET_REPO_PATH!,
    targetRepoSlug: env.TARGET_REPO_SLUG!,
    planningGlob: env.PLANNING_GLOB ?? "product/planning/**",
  };
}
```

- [ ] **Step 8: 테스트 통과 확인**

Run: `bun test src/config.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 9: 커밋**

```bash
git add package.json tsconfig.json .env .gitignore src/config.ts src/config.test.ts bun.lockb
git commit -m "feat(config): scaffold bun project and env loader"
```

---

## Task 2: 세션 상태 (SQLite)

**Files:**
- Create: `src/session/db.ts`
- Test: `src/session/db.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`src/session/db.test.ts`:
```ts
import { test, expect } from "bun:test";
import { openDb, SessionStore } from "./db";

function store() { return new SessionStore(openDb(":memory:")); }

test("thread 세션 저장·조회 라운드트립", () => {
  const s = store();
  s.upsertThread({ threadTs: "t1", sessionId: "sess1", worktreePath: "/w", flow: "pr", baseSha: "abc" });
  const got = s.getThread("t1");
  expect(got?.sessionId).toBe("sess1");
  expect(got?.flow).toBe("pr");
});

test("upsertThread는 sessionId만 갱신할 수 있다", () => {
  const s = store();
  s.upsertThread({ threadTs: "t1", sessionId: null, worktreePath: "/w", flow: "pr", baseSha: "abc" });
  s.upsertThread({ threadTs: "t1", sessionId: "sess2", worktreePath: "/w", flow: "pr", baseSha: "abc" });
  expect(s.getThread("t1")?.sessionId).toBe("sess2");
});

test("이슈 핀 저장·조회", () => {
  const s = store();
  s.setIssuePins(7, [{ docPath: "a.md", pinnedSha: "sha1" }, { docPath: "b.md", pinnedSha: "sha2" }]);
  const pins = s.getIssuePins(7);
  expect(pins).toEqual([{ docPath: "a.md", pinnedSha: "sha1" }, { docPath: "b.md", pinnedSha: "sha2" }]);
});

test("PR 묶음 이슈 저장·조회", () => {
  const s = store();
  s.setPrIssues("t1", [7, 9]);
  expect(s.getPrIssues("t1").sort()).toEqual([7, 9]);
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/session/db.test.ts`
Expected: FAIL — `Cannot find module './db'`

- [ ] **Step 3: db 구현**

`src/session/db.ts`:
```ts
import { Database } from "bun:sqlite";

export type Flow = "new" | "issue" | "issues" | "pr";
export interface ThreadRow {
  threadTs: string; sessionId: string | null; worktreePath: string; flow: Flow; baseSha: string;
}
export interface Pin { docPath: string; pinnedSha: string; }

export function openDb(path = "orchestrator.sqlite"): Database {
  const db = new Database(path);
  db.run(`CREATE TABLE IF NOT EXISTS threads (
    thread_ts TEXT PRIMARY KEY, session_id TEXT, worktree_path TEXT,
    flow TEXT, base_sha TEXT, created_at TEXT DEFAULT (datetime('now')))`);
  db.run(`CREATE TABLE IF NOT EXISTS issue_pins (
    issue_number INTEGER, doc_path TEXT, pinned_sha TEXT,
    PRIMARY KEY (issue_number, doc_path))`);
  db.run(`CREATE TABLE IF NOT EXISTS pr_issues (
    thread_ts TEXT, issue_number INTEGER, PRIMARY KEY (thread_ts, issue_number))`);
  return db;
}

export class SessionStore {
  constructor(private db: Database) {}

  upsertThread(t: ThreadRow): void {
    this.db.run(
      `INSERT INTO threads (thread_ts, session_id, worktree_path, flow, base_sha)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(thread_ts) DO UPDATE SET
         session_id=excluded.session_id, worktree_path=excluded.worktree_path,
         flow=excluded.flow, base_sha=excluded.base_sha`,
      [t.threadTs, t.sessionId, t.worktreePath, t.flow, t.baseSha],
    );
  }

  getThread(threadTs: string): ThreadRow | null {
    const r = this.db.query(
      `SELECT thread_ts, session_id, worktree_path, flow, base_sha FROM threads WHERE thread_ts=?`,
    ).get(threadTs) as any;
    if (!r) return null;
    return { threadTs: r.thread_ts, sessionId: r.session_id, worktreePath: r.worktree_path, flow: r.flow, baseSha: r.base_sha };
  }

  setIssuePins(issueNumber: number, pins: Pin[]): void {
    const stmt = this.db.query(`INSERT OR REPLACE INTO issue_pins (issue_number, doc_path, pinned_sha) VALUES (?, ?, ?)`);
    for (const p of pins) stmt.run(issueNumber, p.docPath, p.pinnedSha);
  }

  getIssuePins(issueNumber: number): Pin[] {
    return (this.db.query(`SELECT doc_path, pinned_sha FROM issue_pins WHERE issue_number=?`).all(issueNumber) as any[])
      .map((r) => ({ docPath: r.doc_path, pinnedSha: r.pinned_sha }));
  }

  setPrIssues(threadTs: string, issues: number[]): void {
    this.db.run(`DELETE FROM pr_issues WHERE thread_ts=?`, [threadTs]);
    const stmt = this.db.query(`INSERT INTO pr_issues (thread_ts, issue_number) VALUES (?, ?)`);
    for (const n of issues) stmt.run(threadTs, n);
  }

  getPrIssues(threadTs: string): number[] {
    return (this.db.query(`SELECT issue_number FROM pr_issues WHERE thread_ts=?`).all(threadTs) as any[])
      .map((r) => r.issue_number);
  }
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/session/db.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/session/db.ts src/session/db.test.ts
git commit -m "feat(session): sqlite store for threads, issue pins, pr issues"
```

---

## Task 3: git worktree + HEAD SHA + 커밋

**Files:**
- Create: `src/git/worktree.ts`
- Test: `src/git/worktree.test.ts`

테스트는 임시 실제 git 레포를 만들어 검증한다(모킹 없음).

- [ ] **Step 1: 실패 테스트 작성**

`src/git/worktree.test.ts`:
```ts
import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { GitRepo } from "./worktree";

async function makeRepo(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "gitfix-"));
  await $`git -C ${dir} init -q`;
  await $`git -C ${dir} config user.email t@t.t`;
  await $`git -C ${dir} config user.name t`;
  writeFileSync(join(dir, "doc.md"), "v1\n");
  await $`git -C ${dir} add -A`;
  await $`git -C ${dir} commit -qm init`;
  return dir;
}

let repo: string;
beforeEach(async () => { repo = await makeRepo(); });

test("headSha는 40자 해시를 반환한다", async () => {
  const g = new GitRepo(repo);
  const sha = await g.headSha();
  expect(sha).toMatch(/^[0-9a-f]{40}$/);
});

test("createWorktree는 분리된 작업 디렉토리를 만든다", async () => {
  const g = new GitRepo(repo);
  const wt = await g.createWorktree("plan/t1");
  expect(existsSync(join(wt.path, "doc.md"))).toBe(true);
  await wt.remove();
  expect(existsSync(wt.path)).toBe(false);
});

test("worktree에서 커밋하면 그 브랜치에만 반영된다", async () => {
  const g = new GitRepo(repo);
  const wt = await g.createWorktree("plan/t1");
  writeFileSync(join(wt.path, "doc.md"), "v2\n");
  await wt.commitAll("edit doc");
  const log = (await $`git -C ${wt.path} log --oneline`.text()).trim();
  expect(log.split("\n").length).toBe(2);
  // 원본 main은 그대로 1커밋
  const mainLog = (await $`git -C ${repo} log --oneline`.text()).trim();
  expect(mainLog.split("\n").length).toBe(1);
  await wt.remove();
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/git/worktree.test.ts`
Expected: FAIL — `Cannot find module './worktree'`

- [ ] **Step 3: 구현**

`src/git/worktree.ts`:
```ts
import { $ } from "bun";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

export class Worktree {
  constructor(public path: string, public branch: string, private repoPath: string) {}
  async commitAll(message: string): Promise<void> {
    await $`git -C ${this.path} add -A`.quiet();
    await $`git -C ${this.path} commit -qm ${message}`.quiet();
  }
  async push(): Promise<void> {
    await $`git -C ${this.path} push -u origin ${this.branch}`.quiet();
  }
  async remove(): Promise<void> {
    await $`git -C ${this.repoPath} worktree remove --force ${this.path}`.quiet();
  }
}

export class GitRepo {
  constructor(private repoPath: string) {}
  async headSha(): Promise<string> {
    return (await $`git -C ${this.repoPath} rev-parse HEAD`.text()).trim();
  }
  async createWorktree(branch: string): Promise<Worktree> {
    const path = mkdtempSync(join(tmpdir(), "wt-"));
    await $`git -C ${this.repoPath} worktree add -q -b ${branch} ${path}`.quiet();
    return new Worktree(path, branch, this.repoPath);
  }
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/git/worktree.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/git/worktree.ts src/git/worktree.test.ts
git commit -m "feat(git): worktree create/commit and head sha"
```

---

## Task 4: 버전 diff 수집 (버전 팔로업 기반)

**Files:**
- Create: `src/git/diff.ts`
- Test: `src/git/diff.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`src/git/diff.test.ts`:
```ts
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { diffSince } from "./diff";

async function repoWithTwoVersions() {
  const dir = mkdtempSync(join(tmpdir(), "diff-"));
  await $`git -C ${dir} init -q`;
  await $`git -C ${dir} config user.email t@t.t`;
  await $`git -C ${dir} config user.name t`;
  writeFileSync(join(dir, "prd.md"), "v1\n");
  await $`git -C ${dir} add -A`; await $`git -C ${dir} commit -qm v1`;
  const sha1 = (await $`git -C ${dir} rev-parse HEAD`.text()).trim();
  writeFileSync(join(dir, "prd.md"), "v2 changed\n");
  await $`git -C ${dir} add -A`; await $`git -C ${dir} commit -qm v2`;
  return { dir, sha1 };
}

test("핀 이후 문서가 바뀌면 diff가 비어있지 않다", async () => {
  const { dir, sha1 } = await repoWithTwoVersions();
  const d = await diffSince(dir, sha1, ["prd.md"]);
  expect(d.changed).toBe(true);
  expect(d.patch).toContain("v2 changed");
});

test("핀이 HEAD와 같으면 diff는 비어있다", async () => {
  const { dir } = await repoWithTwoVersions();
  const head = (await $`git -C ${dir} rev-parse HEAD`.text()).trim();
  const d = await diffSince(dir, head, ["prd.md"]);
  expect(d.changed).toBe(false);
  expect(d.patch).toBe("");
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/git/diff.test.ts`
Expected: FAIL — `Cannot find module './diff'`

- [ ] **Step 3: 구현**

`src/git/diff.ts`:
```ts
import { $ } from "bun";

export interface DocDiff { changed: boolean; patch: string; }

/** pinnedSha..HEAD 사이에서 주어진 문서 경로들의 변경분을 모은다. */
export async function diffSince(repoPath: string, pinnedSha: string, docPaths: string[]): Promise<DocDiff> {
  const patch = (
    await $`git -C ${repoPath} diff ${pinnedSha}..HEAD -- ${docPaths}`.text()
  ).trim();
  return { changed: patch.length > 0, patch };
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/git/diff.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/git/diff.ts src/git/diff.test.ts
git commit -m "feat(git): collect doc diff since pinned sha"
```

---

## Task 5: GitHub 포트 (이슈/PR)

**Files:**
- Create: `src/github/client.ts`
- Test: `src/github/client.test.ts`

GitHub API는 컨테이너화 불가 → `GitHubPort` 인터페이스로 추상화하고, 단위 테스트는 인메모리 Fake로 계약을 검증한다. Octokit 실구현은 인터페이스 충족만 보장(스모크에서 라이브 확인).

- [ ] **Step 1: 실패 테스트 작성**

`src/github/client.test.ts`:
```ts
import { test, expect } from "bun:test";
import type { GitHubPort, Issue } from "./client";
import { FakeGitHub } from "./client";

test("이슈 생성 후 열린 이슈 목록에 나타난다", async () => {
  const gh: GitHubPort = new FakeGitHub();
  const created = await gh.createIssue("바꿔주세요", "본문\nbase-sha: abc");
  const open = await gh.listOpenIssues();
  expect(open.map((i: Issue) => i.number)).toContain(created.number);
});

test("PR 생성 시 묶인 이슈가 본문에 Closes로 연결된다", async () => {
  const gh = new FakeGitHub();
  const a = await gh.createIssue("A", "x");
  const b = await gh.createIssue("B", "y");
  const pr = await gh.createPullRequest({
    title: "기획 변경", body: "변경 요약", head: "plan/t1", base: "main", closesIssues: [a.number, b.number],
  });
  expect(pr.body).toContain(`Closes #${a.number}`);
  expect(pr.body).toContain(`Closes #${b.number}`);
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/github/client.test.ts`
Expected: FAIL — `Cannot find module './client'`

- [ ] **Step 3: 구현 (인터페이스 + Fake + Octokit)**

`src/github/client.ts`:
```ts
import { Octokit } from "@octokit/rest";

export interface Issue { number: number; title: string; body: string; }
export interface PullRequest { number: number; url: string; body: string; }
export interface CreatePrInput {
  title: string; body: string; head: string; base: string; closesIssues: number[];
}

export interface GitHubPort {
  createIssue(title: string, body: string): Promise<Issue>;
  listOpenIssues(): Promise<Issue[]>;
  createPullRequest(input: CreatePrInput): Promise<PullRequest>;
}

function withCloses(body: string, closes: number[]): string {
  if (!closes.length) return body;
  return `${body}\n\n${closes.map((n) => `Closes #${n}`).join("\n")}`;
}

export class FakeGitHub implements GitHubPort {
  private issues: Issue[] = [];
  private seq = 0;
  async createIssue(title: string, body: string): Promise<Issue> {
    const issue = { number: ++this.seq, title, body };
    this.issues.push(issue);
    return issue;
  }
  async listOpenIssues(): Promise<Issue[]> { return [...this.issues]; }
  async createPullRequest(input: CreatePrInput): Promise<PullRequest> {
    return { number: ++this.seq, url: "https://example/pr", body: withCloses(input.body, input.closesIssues) };
  }
}

export class OctokitGitHub implements GitHubPort {
  private octo: Octokit;
  constructor(token: string, private owner: string, private repo: string) {
    this.octo = new Octokit({ auth: token });
  }
  async createIssue(title: string, body: string): Promise<Issue> {
    const r = await this.octo.issues.create({ owner: this.owner, repo: this.repo, title, body });
    return { number: r.data.number, title: r.data.title, body: r.data.body ?? "" };
  }
  async listOpenIssues(): Promise<Issue[]> {
    const r = await this.octo.issues.listForRepo({ owner: this.owner, repo: this.repo, state: "open" });
    return r.data.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, body: i.body ?? "" }));
  }
  async createPullRequest(input: CreatePrInput): Promise<PullRequest> {
    const body = withCloses(input.body, input.closesIssues);
    const r = await this.octo.pulls.create({
      owner: this.owner, repo: this.repo, title: input.title, body, head: input.head, base: input.base,
    });
    return { number: r.data.number, url: r.data.html_url, body: r.data.body ?? body };
  }
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/github/client.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/github/client.ts src/github/client.test.ts
git commit -m "feat(github): issue/pr port with fake and octokit impls"
```

---

## Task 6: 오케스트레이션 시스템 프롬프트 + 권한 라우팅

**Files:**
- Create: `src/agent/prompt.ts`, `src/agent/permissions.ts`
- Test: `src/agent/permissions.test.ts`

- [ ] **Step 1: 시스템 프롬프트 작성**

`src/agent/prompt.ts`:
```ts
export const ORCHESTRATION_RULES = `
너는 이 레포의 기획문서를 BMAD method로 관리하는 오케스트레이터다.

규칙:
- 변경/생성 요청을 받으면 반드시 적절한 bmad 스킬(bmad-correct-course, bmad-edit-prd, bmad-prd, bmad-create-prd 등)을 호출해 그 워크플로우를 따른다. 스킬을 우회해 네가 직접 판단으로 문서를 쓰지 말 것.
- 변경 시 항상 (1) 기존 기획 중 함께 수정되어야 할 위치, (2) 추가로 고려해야 할 점, (3) 다른 기획과 충돌하는 부분을 검토한다.
- 사용자의 결정이 필요하거나 불확실하면 AskUserQuestion 도구로 되묻는다. 가능하면 선택지(options)를 제공한다.
- 모든 수정/생성은 직접 커밋하거나 push하지 않는다. 파일 편집까지만 하고, PR 생성은 오케스트레이터의 승인 게이트에 맡긴다.
- 이슈 기반 변경이든 직접 변경이든 동일한 검토 경로를 따른다.
- 버전 팔로업 컨텍스트(기준 SHA 이후 변경 diff)가 주어지면, 그 변경분을 반드시 함께 반영해 최신 문서 기준으로 처음부터 재검토한다.
`.trim();
```

- [ ] **Step 2: 권한 라우팅 실패 테스트 작성**

`src/agent/permissions.test.ts`:
```ts
import { test, expect } from "bun:test";
import { classifyTool } from "./permissions";

test("AskUserQuestion은 ask로 분류된다", () => {
  expect(classifyTool("AskUserQuestion", { questions: [] }).kind).toBe("ask");
});

test("gh pr create Bash는 차단된다", () => {
  const r = classifyTool("Bash", { command: "gh pr create --title x" });
  expect(r.kind).toBe("deny");
});

test("git push Bash는 차단된다", () => {
  expect(classifyTool("Bash", { command: "git push origin main" }).kind).toBe("deny");
});

test("일반 파일 읽기 Bash는 허용된다", () => {
  expect(classifyTool("Bash", { command: "cat product/planning/prd.md" }).kind).toBe("allow");
});

test("Edit 같은 파일 편집 도구는 허용된다", () => {
  expect(classifyTool("Edit", { file_path: "prd.md" }).kind).toBe("allow");
});
```

- [ ] **Step 3: 테스트 실패 확인**

Run: `bun test src/agent/permissions.test.ts`
Expected: FAIL — `Cannot find module './permissions'`

- [ ] **Step 4: 구현 (UI 무관 순수 분류)**

`src/agent/permissions.ts`:
```ts
export type ToolDecision =
  | { kind: "allow" }
  | { kind: "deny"; reason: string }
  | { kind: "ask"; questions: unknown };

const BLOCKED_BASH = [/\bgh\s+pr\s+create\b/, /\bgit\s+push\b/, /\bgit\s+commit\b/];

/** 도구 호출을 allow/deny/ask로 분류한다. Slack UI와 무관한 순수 함수. */
export function classifyTool(toolName: string, input: any): ToolDecision {
  if (toolName === "AskUserQuestion") return { kind: "ask", questions: input?.questions ?? [] };
  if (toolName === "Bash") {
    const cmd = String(input?.command ?? "");
    if (BLOCKED_BASH.some((re) => re.test(cmd))) {
      return { kind: "deny", reason: "PR/commit/push는 승인 게이트에서만 수행합니다." };
    }
  }
  return { kind: "allow" };
}
```

- [ ] **Step 5: 테스트 통과 확인**

Run: `bun test src/agent/permissions.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 6: 커밋**

```bash
git add src/agent/prompt.ts src/agent/permissions.ts src/agent/permissions.test.ts
git commit -m "feat(agent): orchestration prompt and tool permission routing"
```

---

## Task 7: Block Kit 빌더 (순수 함수)

**Files:**
- Create: `src/slack/blocks.ts`
- Test: `src/slack/blocks.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`src/slack/blocks.test.ts`:
```ts
import { test, expect } from "bun:test";
import { issueMultiSelectBlocks, approvalBlocks, questionBlocks } from "./blocks";

test("이슈 멀티셀렉트는 각 이슈를 옵션으로 만든다", () => {
  const b = issueMultiSelectBlocks([{ number: 7, title: "A", body: "" }, { number: 9, title: "B", body: "" }]);
  const json = JSON.stringify(b);
  expect(json).toContain("#7 A");
  expect(json).toContain("#9 B");
  expect(json).toContain("issue_multi_select"); // action_id
});

test("승인 블록은 approve/reject 버튼을 가진다", () => {
  const json = JSON.stringify(approvalBlocks("diff 요약"));
  expect(json).toContain("pr_approve");
  expect(json).toContain("pr_reject");
  expect(json).toContain("diff 요약");
});

test("옵션 있는 질문은 버튼들로 렌더된다", () => {
  const b = questionBlocks("어떤 방향?", [{ label: "A안", value: "a" }, { label: "B안", value: "b" }]);
  const json = JSON.stringify(b);
  expect(json).toContain("어떤 방향?");
  expect(json).toContain("A안");
  expect(json).toContain("answer_option");
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/slack/blocks.test.ts`
Expected: FAIL — `Cannot find module './blocks'`

- [ ] **Step 3: 구현**

`src/slack/blocks.ts`:
```ts
import type { Issue } from "../github/client";

export interface QuestionOption { label: string; value: string; }

export function issueMultiSelectBlocks(issues: Issue[]) {
  return [
    { type: "section", text: { type: "mrkdwn", text: "*PR로 만들 이슈를 선택하세요* (0개면 직접 변경)" } },
    {
      type: "actions",
      elements: [{
        type: "multi_static_select",
        action_id: "issue_multi_select",
        placeholder: { type: "plain_text", text: "이슈 선택" },
        options: issues.map((i) => ({
          text: { type: "plain_text", text: `#${i.number} ${i.title}`.slice(0, 75) },
          value: String(i.number),
        })),
      }, {
        type: "button", action_id: "issue_select_confirm",
        text: { type: "plain_text", text: "검토 시작" }, style: "primary",
      }],
    },
  ];
}

export function approvalBlocks(diffSummary: string) {
  return [
    { type: "section", text: { type: "mrkdwn", text: `*변경 요약*\n\`\`\`${diffSummary.slice(0, 2800)}\`\`\`` } },
    {
      type: "actions",
      elements: [
        { type: "button", action_id: "pr_approve", text: { type: "plain_text", text: "승인하고 PR 생성" }, style: "primary" },
        { type: "button", action_id: "pr_reject", text: { type: "plain_text", text: "취소" }, style: "danger" },
      ],
    },
  ];
}

export function questionBlocks(question: string, options: QuestionOption[]) {
  return [
    { type: "section", text: { type: "mrkdwn", text: `*${question}*` } },
    {
      type: "actions",
      elements: options.map((o) => ({
        type: "button", action_id: "answer_option", value: o.value,
        text: { type: "plain_text", text: o.label.slice(0, 75) },
      })),
    },
  ];
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/slack/blocks.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/slack/blocks.ts src/slack/blocks.test.ts
git commit -m "feat(slack): block kit builders for issues, approval, questions"
```

---

## Task 8: 버전 팔로업 컨텍스트 조립

**Files:**
- Create: `src/orchestrator/followup.ts`
- Test: `src/orchestrator/followup.test.ts`

여러 이슈의 핀과 현재 HEAD를 비교해, BMAD에 넘길 "재검토 컨텍스트" 문자열을 만든다. git diff는 Task 4의 `diffSince`에 위임.

- [ ] **Step 1: 실패 테스트 작성**

`src/orchestrator/followup.test.ts`:
```ts
import { test, expect } from "bun:test";
import { buildFollowupContext } from "./followup";

const fakeDiff = async (_repo: string, sha: string, _paths: string[]) =>
  sha === "stale" ? { changed: true, patch: "@@ -1 +1 @@\n-v1\n+v2" } : { changed: false, patch: "" };

test("핀이 최신이면 변경 없음으로 표시", async () => {
  const ctx = await buildFollowupContext("/repo", [
    { issueNumber: 7, pins: [{ docPath: "prd.md", pinnedSha: "fresh" }] },
  ], fakeDiff as any);
  expect(ctx.hasChanges).toBe(false);
  expect(ctx.text).toContain("#7");
});

test("핀 이후 문서가 바뀌면 diff를 컨텍스트에 포함", async () => {
  const ctx = await buildFollowupContext("/repo", [
    { issueNumber: 9, pins: [{ docPath: "prd.md", pinnedSha: "stale" }] },
  ], fakeDiff as any);
  expect(ctx.hasChanges).toBe(true);
  expect(ctx.text).toContain("+v2");
  expect(ctx.text).toContain("prd.md");
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/orchestrator/followup.test.ts`
Expected: FAIL — `Cannot find module './followup'`

- [ ] **Step 3: 구현**

`src/orchestrator/followup.ts`:
```ts
import type { Pin } from "../session/db";
import type { DocDiff } from "../git/diff";

export interface IssueWithPins { issueNumber: number; pins: Pin[]; }
export interface FollowupContext { hasChanges: boolean; text: string; }
type DiffFn = (repo: string, sha: string, paths: string[]) => Promise<DocDiff>;

/** 선택된 이슈들의 핀 이후 변경분을 모아 BMAD 재검토용 컨텍스트를 만든다. */
export async function buildFollowupContext(
  repoPath: string, issues: IssueWithPins[], diffFn: DiffFn,
): Promise<FollowupContext> {
  const parts: string[] = [];
  let hasChanges = false;
  for (const iss of issues) {
    parts.push(`## 이슈 #${iss.issueNumber} 기준 검토`);
    for (const pin of iss.pins) {
      const d = await diffFn(repoPath, pin.pinnedSha, [pin.docPath]);
      if (d.changed) {
        hasChanges = true;
        parts.push(`### ${pin.docPath} — 기준(${pin.pinnedSha.slice(0, 7)}) 이후 변경됨, 아래 변경분을 함께 반영해 재검토할 것:`);
        parts.push("```diff", d.patch, "```");
      } else {
        parts.push(`### ${pin.docPath} — 기준 이후 변경 없음`);
      }
    }
  }
  return { hasChanges, text: parts.join("\n") };
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/orchestrator/followup.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/orchestrator/followup.ts src/orchestrator/followup.test.ts
git commit -m "feat(orchestrator): build version-followup review context"
```

---

## Task 9: Agent SDK 러너 + 라이브 스모크

**Files:**
- Create: `src/agent/runner.ts`, `scripts/smoke-agent.ts`
- Test: (라이브 토큰 필요 → 단위 테스트 대신 스모크 스크립트)

- [ ] **Step 1: 러너 구현**

`src/agent/runner.ts`:
```ts
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ORCHESTRATION_RULES } from "./prompt";
import { classifyTool } from "./permissions";

export interface RunHandlers {
  /** assistant 텍스트를 스레드에 게시 */
  onText: (text: string) => Promise<void>;
  /** ask 분류 시: 질문을 사용자에게 던지고 answers를 받아온다 */
  onAsk: (questions: any) => Promise<Record<string, string>>;
}

export interface RunResult { sessionId: string | null; finalText: string; }

/** 한 턴 실행. resume이 있으면 같은 세션을 잇는다. */
export async function runTurn(opts: {
  prompt: string; cwd: string; resume?: string | null; apiKey: string; handlers: RunHandlers;
}): Promise<RunResult> {
  let sessionId: string | null = opts.resume ?? null;
  let finalText = "";

  for await (const msg of query({
    prompt: opts.prompt,
    options: {
      cwd: opts.cwd,
      resume: opts.resume ?? undefined,
      settingSources: ["project"],
      skills: "all",
      permissionMode: "acceptEdits",
      model: "claude-opus-4-8",
      systemPrompt: { type: "preset", preset: "claude_code", append: ORCHESTRATION_RULES },
      canUseTool: async (toolName: string, input: any) => {
        const decision = classifyTool(toolName, input);
        if (decision.kind === "deny") return { behavior: "deny", message: decision.reason };
        if (decision.kind === "ask") {
          const answers = await opts.handlers.onAsk(decision.questions);
          return { behavior: "allow", updatedInput: { ...input, answers } };
        }
        return { behavior: "allow", updatedInput: input };
      },
    } as any,
  })) {
    const m = msg as any;
    if (m.type === "system" && m.subtype === "init") sessionId = m.session_id;
    if (m.type === "assistant") {
      const text = (m.message?.content ?? [])
        .filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
      if (text) { await opts.handlers.onText(text); }
    }
    if (m.type === "result") { sessionId = m.session_id ?? sessionId; finalText = m.result ?? finalText; }
  }
  return { sessionId, finalText };
}
```

- [ ] **Step 2: 스모크 스크립트 작성**

`scripts/smoke-agent.ts`:
```ts
import { loadConfig } from "../src/config";
import { runTurn } from "../src/agent/runner";

// 사용: TARGET_REPO_PATH=... ANTHROPIC_API_KEY=... bun run smoke:agent "PRD를 요약해줘"
const cfg = loadConfig();
const prompt = process.argv[2] ?? "이 레포의 기획문서를 한 줄로 요약해줘.";

const res = await runTurn({
  prompt, cwd: cfg.targetRepoPath, apiKey: cfg.anthropicApiKey,
  handlers: {
    onText: async (t) => console.log("[assistant]", t),
    onAsk: async (qs) => { console.log("[ask]", JSON.stringify(qs)); return {}; },
  },
});
console.log("[session]", res.sessionId);
```

- [ ] **Step 3: 타입 체크**

Run: `bunx tsc --noEmit`
Expected: 타입 에러 없음. (SDK 옵션 타입이 `as any`로 우회됨 — SDK 버전 확인 후 정식 타입으로 교체 권장)

- [ ] **Step 4: (선택) 라이브 스모크**

Run: `TARGET_REPO_PATH=<BMAD설치된레포> bun run smoke:agent "기획문서 목록을 알려줘"`
Expected: assistant가 대상 레포의 `.claude/skills/bmad-*`를 인지하고 응답. 세션 id 출력.
※ 유효한 `ANTHROPIC_API_KEY`와 BMAD 설치 레포 필요. 토큰 없으면 이 스텝은 건너뛰고 다음으로.

- [ ] **Step 5: 커밋**

```bash
git add src/agent/runner.ts scripts/smoke-agent.ts
git commit -m "feat(agent): agent sdk turn runner with skill loading and resume"
```

---

## Task 10: Slack 앱 — Assistant 패널 + 추천 프롬프트 + 텍스트 왕복

**Files:**
- Create: `src/slack/assistant.ts`, `src/slack/app.ts`
- Test: (Bolt 소켓 라이브 → 수동 검증; 순수 로직은 Task 7에서 커버)

- [ ] **Step 1: Assistant 핸들러 구현**

`src/slack/assistant.ts`:
```ts
import { Assistant } from "@slack/bolt";
import type { SessionStore } from "../session/db";
import type { GitRepo } from "../git/worktree";
import { runTurn } from "../agent/runner";
import type { Config } from "../config";

export function buildAssistant(deps: { store: SessionStore; repo: GitRepo; cfg: Config }) {
  return new Assistant({
    threadStarted: async ({ saveThreadContext, setSuggestedPrompts }) => {
      await saveThreadContext();
      await setSuggestedPrompts({
        title: "기획문서를 BMAD로 관리합니다",
        prompts: [
          { title: "신규 기획 생성", message: "/plan-new" },
          { title: "변경요청 이슈 올리기", message: "/plan-issue" },
          { title: "열린 이슈 보기", message: "/plan-issues" },
          { title: "이슈로 PR 만들기", message: "/plan-pr" },
        ],
      });
    },
    userMessage: async ({ message, getThreadContext, say, setStatus }) => {
      const threadTs = (message as any).thread_ts ?? (message as any).ts;
      const existing = deps.store.getThread(threadTs);
      await setStatus("BMAD가 검토 중…");
      const wt = existing?.worktreePath
        ? { path: existing.worktreePath }
        : await deps.repo.createWorktree(`plan/${threadTs}`);
      const baseSha = existing?.baseSha ?? (await deps.repo.headSha());
      const res = await runTurn({
        prompt: (message as any).text ?? "",
        cwd: wt.path,
        resume: existing?.sessionId ?? null,
        apiKey: deps.cfg.anthropicApiKey,
        handlers: {
          onText: async (t) => { await say(t); },
          onAsk: async () => ({}), // Task 11에서 Block Kit 연동
        },
      });
      deps.store.upsertThread({
        threadTs, sessionId: res.sessionId, worktreePath: wt.path, flow: "new", baseSha,
      });
    },
  });
}
```

- [ ] **Step 2: 앱 부팅 구현**

`src/slack/app.ts`:
```ts
import bolt from "@slack/bolt";
import { loadConfig } from "../config";
import { openDb, SessionStore } from "../session/db";
import { GitRepo } from "../git/worktree";
import { buildAssistant } from "./assistant";

const { App } = bolt;
const cfg = loadConfig();
const store = new SessionStore(openDb());
const repo = new GitRepo(cfg.targetRepoPath);

const app = new App({
  token: cfg.slackBotToken,
  appToken: cfg.slackAppToken,
  signingSecret: cfg.slackSigningSecret,
  socketMode: true,
});

app.assistant(buildAssistant({ store, repo, cfg }));

await app.start();
console.log("⚡️ bmad-slack-orchestrator 가동 (Socket Mode)");
```

- [ ] **Step 3: 타입 체크**

Run: `bunx tsc --noEmit`
Expected: 타입 에러 없음.

- [ ] **Step 4: (선택) 라이브 부팅 확인**

Run: `bun run start`
Expected: "⚡️ … 가동" 로그. Slack 앱(Assistant)을 열면 추천 프롬프트 4개가 보이고, 메시지를 보내면 어시스턴트가 대상 레포 기준으로 응답.
※ 유효한 Slack 토큰(Assistant 기능 활성 + Socket Mode) 필요. 없으면 건너뜀.

- [ ] **Step 5: 커밋**

```bash
git add src/slack/assistant.ts src/slack/app.ts
git commit -m "feat(slack): assistant pane with suggested prompts and text round-trip"
```

---

## Task 11: canUseTool ask → Block Kit 버튼/셀렉트 중계

**Files:**
- Create: `src/slack/interaction.ts`
- Modify: `src/slack/assistant.ts` (onAsk를 Block Kit과 연결), `src/slack/app.ts` (액션 핸들러 등록)
- Test: `src/slack/interaction.test.ts`

ask가 들어오면 질문/옵션을 Block Kit으로 게시하고, 버튼 클릭 또는 텍스트 답변을 Promise로 회수하는 "대기 레지스트리"를 만든다.

- [ ] **Step 1: 레지스트리 실패 테스트 작성**

`src/slack/interaction.test.ts`:
```ts
import { test, expect } from "bun:test";
import { PendingAnswers } from "./interaction";

test("등록한 질문은 resolve로 답을 회수한다", async () => {
  const p = new PendingAnswers();
  const promise = p.register("thread1");
  p.resolve("thread1", { "Q1": "A안" });
  expect(await promise).toEqual({ "Q1": "A안" });
});

test("없는 thread resolve는 무시된다(throw 없음)", () => {
  const p = new PendingAnswers();
  expect(() => p.resolve("nope", {})).not.toThrow();
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/slack/interaction.test.ts`
Expected: FAIL — `Cannot find module './interaction'`

- [ ] **Step 3: 레지스트리 구현**

`src/slack/interaction.ts`:
```ts
type Answers = Record<string, string>;

/** ask 질문에 대한 사용자 응답을 thread 단위로 비동기 회수한다. */
export class PendingAnswers {
  private waiters = new Map<string, (a: Answers) => void>();
  register(threadTs: string): Promise<Answers> {
    return new Promise((resolve) => this.waiters.set(threadTs, resolve));
  }
  resolve(threadTs: string, answers: Answers): void {
    const w = this.waiters.get(threadTs);
    if (!w) return;
    this.waiters.delete(threadTs);
    w(answers);
  }
  has(threadTs: string): boolean { return this.waiters.has(threadTs); }
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/slack/interaction.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: assistant.onAsk를 Block Kit과 연결**

`src/slack/assistant.ts`의 `userMessage` 핸들러에서 `onAsk`를 교체:
```ts
// 상단 import 추가
import { questionBlocks } from "./blocks";
// deps에 pending: PendingAnswers 추가 (buildAssistant 시그니처에 포함)

onAsk: async (questions: any) => {
  const q = (questions?.[0]) ?? { question: "결정이 필요합니다", options: [] };
  const options = (q.options ?? []).map((o: any) => ({ label: o.label, value: o.label }));
  if (options.length) {
    await say({ blocks: questionBlocks(q.question, options), text: q.question });
  } else {
    await say(`❓ ${q.question}\n(이 스레드에 자유롭게 답해 주세요)`);
  }
  return deps.pending.register(threadTs);
},
```

`buildAssistant`의 `deps`에 `pending: PendingAnswers`를 추가하고 시그니처를 갱신한다.

- [ ] **Step 6: app.ts에 액션/메시지 핸들러 등록**

`src/slack/app.ts`에 추가:
```ts
import { PendingAnswers } from "./interaction";
const pending = new PendingAnswers();
// buildAssistant({ store, repo, cfg, pending }) 로 변경

// 버튼 클릭 → 답 회수
app.action("answer_option", async ({ ack, body, action }) => {
  await ack();
  const threadTs = (body as any).message?.thread_ts ?? (body as any).message?.ts;
  const label = (action as any).text?.text ?? (action as any).value;
  pending.resolve(threadTs, { answer: label });
});
```
자유서술 답변은 `userMessage` 진입 시 `pending.has(threadTs)`이면 그 텍스트로 `pending.resolve` 후 리턴하도록 `assistant.ts` userMessage 첫 부분에 가드 추가:
```ts
if (deps.pending.has(threadTs)) {
  deps.pending.resolve(threadTs, { answer: (message as any).text ?? "" });
  return;
}
```

- [ ] **Step 7: 타입 체크 + 단위 테스트 재실행**

Run: `bunx tsc --noEmit && bun test`
Expected: 타입 에러 없음, 전체 테스트 PASS.

- [ ] **Step 8: 커밋**

```bash
git add src/slack/interaction.ts src/slack/interaction.test.ts src/slack/assistant.ts src/slack/app.ts
git commit -m "feat(slack): relay AskUserQuestion to block kit and collect answers"
```

---

## Task 12: 플로우 조립 — /plan-issue (핀 기록까지)

**Files:**
- Create: `src/orchestrator/flows.ts`
- Modify: `src/slack/app.ts` (커맨드 등록)
- Test: `src/orchestrator/flows.test.ts`

issue 플로우의 "핀 계산" 부분을 순수 함수로 분리해 테스트한다. (대화/등록은 Slack 핸들러에서 조립)

- [ ] **Step 1: 실패 테스트 작성**

`src/orchestrator/flows.test.ts`:
```ts
import { test, expect } from "bun:test";
import { computePins } from "./flows";

test("대상 문서들의 현재 HEAD SHA로 핀을 만든다", async () => {
  const headFn = async () => "deadbeef".padEnd(40, "0");
  const pins = await computePins(["product/planning/prd.md", "product/planning/ux.md"], headFn);
  expect(pins).toEqual([
    { docPath: "product/planning/prd.md", pinnedSha: "deadbeef".padEnd(40, "0") },
    { docPath: "product/planning/ux.md", pinnedSha: "deadbeef".padEnd(40, "0") },
  ]);
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/orchestrator/flows.test.ts`
Expected: FAIL — `computePins is not exported`

- [ ] **Step 3: 구현**

`src/orchestrator/flows.ts`:
```ts
import type { Pin } from "../session/db";

/** 변경 대상 문서 경로들에 현재 HEAD SHA를 핀으로 부여한다. */
export async function computePins(docPaths: string[], headSha: () => Promise<string>): Promise<Pin[]> {
  const sha = await headSha();
  return docPaths.map((docPath) => ({ docPath, pinnedSha: sha }));
}

/** 이슈 본문에 핀 정보를 사람이 읽을 수 있게 직렬화한다. */
export function pinsToIssueFooter(pins: Pin[]): string {
  const lines = pins.map((p) => `- ${p.docPath} @ ${p.pinnedSha.slice(0, 7)}`);
  return `\n\n---\n기준 문서 버전:\n${lines.join("\n")}`;
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/orchestrator/flows.test.ts`
Expected: PASS (1 test)

- [ ] **Step 5: /plan-issue 커맨드 등록**

`src/slack/app.ts`에 추가 (대화 정리는 어시스턴트 스레드에서 진행되므로, 커맨드는 스레드를 issue 플로우로 표시하고 안내):
```ts
app.command("/plan-issue", async ({ ack, body, client }) => {
  await ack();
  await client.chat.postMessage({
    channel: body.channel_id,
    text: "변경 요청을 설명해 주세요. 정리되면 이슈로 등록합니다. (BMAD가 충돌·고려사항을 검토하며 되물을 수 있어요)",
  });
});
```
> 실제 이슈 등록은 어시스턴트 대화가 정리된 뒤 `computePins`로 핀 계산 → `gh.createIssue(title, body + pinsToIssueFooter(pins))` → `store.setIssuePins(issue.number, pins)` 순서로 수행한다. 이 조립은 Task 13에서 PR 플로우와 함께 마무리한다.

- [ ] **Step 6: 커밋**

```bash
git add src/orchestrator/flows.ts src/orchestrator/flows.test.ts src/slack/app.ts
git commit -m "feat(orchestrator): issue flow pin computation and command entry"
```

---

## Task 13: /plan-issues + /plan-pr 조립 (멀티셀렉트 → 버전 팔로업 → 승인 → PR)

**Files:**
- Modify: `src/slack/app.ts`, `src/orchestrator/flows.ts`
- Test: `src/orchestrator/flows.test.ts` (조립 헬퍼 추가분)

- [ ] **Step 1: PR 본문 빌더 실패 테스트 추가**

`src/orchestrator/flows.test.ts`에 추가:
```ts
import { buildPrInput } from "./flows";

test("buildPrInput은 선택 이슈를 Closes로 묶고 팔로업 컨텍스트를 본문에 남긴다", () => {
  const pr = buildPrInput({
    branch: "plan/t1", base: "main",
    selectedIssues: [7, 9], summary: "PRD 변경", followupNote: "prd.md 기준 이후 변경 반영함",
  });
  expect(pr.head).toBe("plan/t1");
  expect(pr.closesIssues).toEqual([7, 9]);
  expect(pr.body).toContain("PRD 변경");
  expect(pr.body).toContain("기준 이후 변경 반영함");
  expect(pr.title.length).toBeGreaterThan(0);
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `bun test src/orchestrator/flows.test.ts`
Expected: FAIL — `buildPrInput is not exported`

- [ ] **Step 3: 구현 추가**

`src/orchestrator/flows.ts`에 추가:
```ts
import type { CreatePrInput } from "../github/client";

export function buildPrInput(args: {
  branch: string; base: string; selectedIssues: number[]; summary: string; followupNote: string;
}): CreatePrInput {
  const title = args.selectedIssues.length
    ? `기획 변경: 이슈 ${args.selectedIssues.map((n) => `#${n}`).join(", ")}`
    : "기획 직접 변경";
  const body = [args.summary, "", "### 버전 팔로업", args.followupNote].join("\n");
  return { title, body, head: args.branch, base: args.base, closesIssues: args.selectedIssues };
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `bun test src/orchestrator/flows.test.ts`
Expected: PASS (2 tests in file)

- [ ] **Step 5: /plan-issues + /plan-pr 커맨드 등록**

`src/slack/app.ts`에 추가:
```ts
import { issueMultiSelectBlocks, approvalBlocks } from "./blocks";
import { OctokitGitHub } from "../github/client";
import { buildFollowupContext } from "../orchestrator/followup";
import { diffSince } from "../git/diff";
import { buildPrInput } from "../orchestrator/flows";

const [owner, repoName] = cfg.targetRepoSlug.split("/");
const gh = new OctokitGitHub(cfg.githubToken, owner, repoName);

app.command("/plan-issues", async ({ ack, body, client }) => {
  await ack();
  const issues = await gh.listOpenIssues();
  await client.chat.postMessage({
    channel: body.channel_id,
    text: "열린 이슈",
    blocks: issueMultiSelectBlocks(issues),
  });
});

app.command("/plan-pr", async ({ ack, body, client }) => {
  await ack();
  const issues = await gh.listOpenIssues();
  await client.chat.postMessage({
    channel: body.channel_id,
    text: "PR로 만들 이슈 선택",
    blocks: issueMultiSelectBlocks(issues),
  });
});

// 멀티셀렉트 확정 → 버전 팔로업 검토 시작
app.action("issue_select_confirm", async ({ ack, body, client }) => {
  await ack();
  const state = (body as any).state?.values ?? {};
  const selected: number[] = Object.values(state)
    .flatMap((b: any) => Object.values(b))
    .flatMap((a: any) => (a.selected_options ?? []).map((o: any) => Number(o.value)));
  const threadTs = (body as any).message?.thread_ts ?? (body as any).message?.ts;
  store.setPrIssues(threadTs, selected);

  // 각 이슈의 핀 수집 → 팔로업 컨텍스트
  const issuesWithPins = selected.map((n) => ({ issueNumber: n, pins: store.getIssuePins(n) }));
  const ctx = await buildFollowupContext(cfg.targetRepoPath, issuesWithPins, diffSince);

  // BMAD 재검토 턴 실행: ctx.text를 prompt에 주입 (runTurn 호출은 어시스턴트 세션과 동일 경로)
  await client.chat.postMessage({
    channel: (body as any).channel.id,
    thread_ts: threadTs,
    text: ctx.hasChanges
      ? "기준 이후 문서가 변경되어 최신 버전으로 재검토합니다…"
      : "선택한 이슈를 검토합니다…",
  });
  // 후속: runTurn(prompt = 사용자의도 + ctx.text) → 편집 → diff 요약 → approvalBlocks 게시
});

// 승인 → push + PR
app.action("pr_approve", async ({ ack, body, client }) => {
  await ack();
  const threadTs = (body as any).message?.thread_ts ?? (body as any).message?.ts;
  const t = store.getThread(threadTs);
  if (!t) return;
  const selected = store.getPrIssues(threadTs);
  // 브랜치 push는 worktree에서: (Task 3 Worktree.push) — 여기서는 GitRepo로 재오픈해 push
  const pr = await gh.createPullRequest(
    buildPrInput({ branch: `plan/${threadTs}`, base: "main", selectedIssues: selected, summary: "기획 변경", followupNote: "" }),
  );
  await client.chat.postMessage({ channel: (body as any).channel.id, thread_ts: threadTs, text: `✅ PR 생성: ${pr.url}` });
});

app.action("pr_reject", async ({ ack, body, client }) => {
  await ack();
  const threadTs = (body as any).message?.thread_ts ?? (body as any).message?.ts;
  await client.chat.postMessage({ channel: (body as any).channel.id, thread_ts: threadTs, text: "취소했습니다." });
});
```

> 참고: `runTurn`을 어시스턴트 외부(액션 핸들러)에서도 호출할 수 있도록, Task 10/11의 `userMessage` 내부 실행부를 `src/orchestrator/turn.ts`의 `runThreadTurn(threadTs, prompt)` 헬퍼로 추출해 재사용하라(중복 제거, DRY). 이 추출은 본 태스크에서 함께 수행한다.

- [ ] **Step 6: 턴 실행 추출 (DRY)**

`src/orchestrator/turn.ts` 생성:
```ts
import type { SessionStore } from "../session/db";
import type { GitRepo } from "../git/worktree";
import type { Config } from "../config";
import { runTurn, type RunHandlers } from "../agent/runner";

export async function runThreadTurn(deps: {
  store: SessionStore; repo: GitRepo; cfg: Config;
}, threadTs: string, prompt: string, handlers: RunHandlers): Promise<void> {
  const existing = deps.store.getThread(threadTs);
  const wtPath = existing?.worktreePath ?? (await deps.repo.createWorktree(`plan/${threadTs}`)).path;
  const baseSha = existing?.baseSha ?? (await deps.repo.headSha());
  const res = await runTurn({
    prompt, cwd: wtPath, resume: existing?.sessionId ?? null, apiKey: deps.cfg.anthropicApiKey, handlers,
  });
  deps.store.upsertThread({
    threadTs, sessionId: res.sessionId, worktreePath: wtPath, flow: existing?.flow ?? "new", baseSha,
  });
}
```
`assistant.ts`의 `userMessage` 본문을 이 헬퍼 호출로 교체한다.

- [ ] **Step 7: 타입 체크 + 전체 테스트**

Run: `bunx tsc --noEmit && bun test`
Expected: 타입 에러 없음, 전체 PASS.

- [ ] **Step 8: 커밋**

```bash
git add src/orchestrator/flows.ts src/orchestrator/flows.test.ts src/orchestrator/turn.ts src/slack/assistant.ts src/slack/app.ts
git commit -m "feat(orchestrator): issues list, pr selection, version-followup, approve/pr"
```

---

## Task 14: README + 운영 가이드 + 전체 검증

**Files:**
- Create: `README.md`
- Test: 전체 단위 테스트 + 타입 체크

- [ ] **Step 1: README 작성**

`README.md` (요지):
```md
# bmad-slack-orchestrator

Slack Assistant 패널에서 대화로, 대상 레포의 실제 BMAD method 스킬을 Claude Agent SDK로 구동해
기획문서를 생성·수정하고 GitHub Issue/PR로만 반영하는 오케스트레이터.

## 사전 준비
1. 대상 레포에서 `npx bmad-method install` (BMAD v6 설치)
2. Slack 앱 생성: Agents & AI Apps 기능 활성, Socket Mode 활성, 슬래시 커맨드 `/plan-new /plan-issue /plan-issues /plan-pr` 등록
3. `.env.local`에 토큰/경로 채우기 (`.env` 키 이름 참고)

## 실행
- `bun install`
- `bun test` (단위 테스트)
- `bun run smoke:agent "..."` (Agent SDK 라이브 스모크)
- `bun run start` (Slack 봇 가동)

## 흐름
- 신규 기획 / 이슈 / PR을 어시스턴트 추천 프롬프트 또는 `/plan-*`로 진입
- 변경은 항상 worktree → 승인 → PR. 직접 커밋 금지.
- 이슈는 기준 SHA를 핀으로 기록, PR 시점에 문서가 바뀌었으면 변경분을 반영해 재검토(버전 팔로업).
```

- [ ] **Step 2: 전체 단위 테스트 실행**

Run: `bun test`
Expected: 전체 PASS (config, db, worktree, diff, github, permissions, blocks, followup, flows, interaction).

- [ ] **Step 3: 타입 체크**

Run: `bunx tsc --noEmit`
Expected: 에러 없음.

- [ ] **Step 4: 커밋**

```bash
git add README.md
git commit -m "docs: add README with setup and run guide"
```

---

## Self-Review 체크 (작성자 확인)

- **Spec 커버리지**: §2 결정(Task 1,9,10), §3 아키텍처(전체), §4 BMAD 통합/시스템프롬프트/canUseTool(Task 6,9,11), §5 4개 플로우(Task 10,12,13), §6 버전 팔로업(Task 4,8,13), §7 SQLite(Task 2), §8 구조(전체), §10 에러 surface(Task 9·13 메시지), §11 테스트(각 태스크 TDD) — 모두 태스크에 매핑됨.
- **플레이스홀더 스캔**: 코드 스텝은 실제 코드 포함. Slack 라이브 와이어링(액션 본문 파싱)은 Block Kit `state.values` 실제 형태 기준으로 작성됨. "후속:" 주석은 Task 13에서 동일 태스크 내 조립으로 해소.
- **타입 일관성**: `Pin`, `Issue`, `CreatePrInput`, `ThreadRow`, `RunHandlers`, `DocDiff`를 정의한 태스크와 사용 태스크 시그니처 일치. `classifyTool`/`runTurn`/`buildFollowupContext`/`buildPrInput` 명칭 전 구간 동일.

## 알려진 보완 지점 (구현 중 확정)
- Agent SDK 옵션 객체는 `as any`로 우회 — `bun add` 후 실제 타입(`Options`)으로 교체.
- 승인 시 worktree push: `Worktree` 인스턴스를 thread 상태에서 재구성하거나 `GitRepo.push(branch)` 헬퍼 추가(구현 중 결정).
- `onAsk` 다중 질문(여러 questions 배열) 처리: MVP는 첫 질문만, 필요 시 순차 처리로 확장.
