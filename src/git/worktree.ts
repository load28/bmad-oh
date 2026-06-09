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
}
