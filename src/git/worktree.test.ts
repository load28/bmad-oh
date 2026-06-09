import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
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
  const mainLog = (await $`git -C ${repo} log --oneline`.text()).trim();
  expect(mainLog.split("\n").length).toBe(1);
  await wt.remove();
});

test("push는 worktree 브랜치를 origin에 올린다", async () => {
  const bare = mkdtempSync(join(tmpdir(), "bare-"));
  await $`git -C ${bare} init --bare -q`;
  const g = new GitRepo(repo);
  await $`git -C ${repo} remote add origin ${bare}`;
  const wt = await g.createWorktree("plan/push1");
  writeFileSync(join(wt.path, "doc.md"), "pushed\n");
  await wt.commitAll("edit");
  await g.push("plan/push1");
  const refs = (await $`git -C ${bare} branch --list plan/push1`.text()).trim();
  expect(refs).toContain("plan/push1");
  await wt.remove();
});

test("commitAllIfAny: 변경이 있으면 커밋하고 true", async () => {
  const g = new GitRepo(repo);
  const wt = await g.createWorktree("plan/c1");
  writeFileSync(join(wt.path, "doc.md"), "changed\n");
  const committed = await wt.commitAllIfAny("apply");
  expect(committed).toBe(true);
  const log = (await $`git -C ${wt.path} log --oneline`.text()).trim();
  expect(log.split("\n").length).toBe(2);
  await wt.remove();
});

test("commitAllIfAny: 변경이 없으면 false", async () => {
  const g = new GitRepo(repo);
  const wt = await g.createWorktree("plan/c2");
  const committed = await wt.commitAllIfAny("noop");
  expect(committed).toBe(false);
  await wt.remove();
});

test("currentDiff: 작업트리 변경분을 반환", async () => {
  const g = new GitRepo(repo);
  const wt = await g.createWorktree("plan/c3");
  writeFileSync(join(wt.path, "doc.md"), "v2\n");
  const d = await wt.currentDiff();
  expect(d).toContain("v2");
  await wt.remove();
});

test("listFiles는 pathspec 하위 추적 파일을 반환한다", async () => {
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(repo, "product/planning"), { recursive: true });
  writeFileSync(join(repo, "product/planning/prd.md"), "x\n");
  writeFileSync(join(repo, "product/planning/ux.md"), "y\n");
  await $`git -C ${repo} add -A`;
  await $`git -C ${repo} commit -qm docs`;
  const g = new GitRepo(repo);
  const files = await g.listFiles("product/planning");
  expect(files).toContain("product/planning/prd.md");
  expect(files).toContain("product/planning/ux.md");
});
