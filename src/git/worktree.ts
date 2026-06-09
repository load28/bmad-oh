import { $ } from "bun";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";

export class Worktree {
  constructor(public path: string, public branch: string, private repoPath: string) {}
  async commitAll(message: string): Promise<void> {
    await $`git -C ${this.path} add -A`.quiet();
    await $`git -C ${this.path} commit -qm ${message}`.quiet();
  }
  /** 작업트리(HEAD 대비) 변경분 patch. 변경 없으면 빈 문자열. */
  async currentDiff(): Promise<string> {
    return (await $`git -C ${this.path} diff HEAD`.text()).trim();
  }
  /** 변경이 있으면 add -A + commit 하고 true, 없으면 commit 생략하고 false. */
  async commitAllIfAny(message: string): Promise<boolean> {
    await $`git -C ${this.path} add -A`.quiet();
    const result = await $`git -C ${this.path} diff --cached --quiet`.nothrow();
    if (result.exitCode === 0) return false; // 변경 없음
    await $`git -C ${this.path} commit -qm ${message}`.quiet();
    return true;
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
    // Generate a unique path without pre-creating the directory.
    // git worktree add requires the target path to not exist OR be an empty dir;
    // using a path that doesn't yet exist avoids the race-condition / refusal edge case.
    const id = randomBytes(6).toString("hex");
    const path = join(tmpdir(), `wt-${id}`);
    await $`git -C ${this.repoPath} worktree add -q -b ${branch} ${path}`.quiet();
    return new Worktree(path, branch, this.repoPath);
  }
  async push(branch: string): Promise<void> {
    await $`git -C ${this.repoPath} push -u origin ${branch}`.quiet();
  }
  /** pathspec 하위의 추적되는 파일 경로 목록. */
  async listFiles(pathspec: string): Promise<string[]> {
    const out = (await $`git -C ${this.repoPath} ls-files ${pathspec}`.text()).trim();
    return out ? out.split("\n") : [];
  }
}
