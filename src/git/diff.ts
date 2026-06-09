import { $ } from "bun";

export interface DocDiff { changed: boolean; patch: string; }

/** pinnedSha..HEAD 사이에서 주어진 문서 경로들의 변경분을 모은다. */
export async function diffSince(repoPath: string, pinnedSha: string, docPaths: string[]): Promise<DocDiff> {
  const patch = (
    await $`git -C ${repoPath} diff ${pinnedSha}..HEAD -- ${docPaths}`.text()
  ).trim();
  return { changed: patch.length > 0, patch };
}
