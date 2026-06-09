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
