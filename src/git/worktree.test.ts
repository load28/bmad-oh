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
