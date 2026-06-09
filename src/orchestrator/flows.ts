import type { Pin } from "../session/db";
import type { CreatePrInput } from "../github/client";

/** PR 입력 객체를 조립한다. */
export function buildPrInput(args: {
  branch: string; base: string; selectedIssues: number[]; summary: string; followupNote: string;
}): CreatePrInput {
  const title = args.selectedIssues.length
    ? `기획 변경: 이슈 ${args.selectedIssues.map((n) => `#${n}`).join(", ")}`
    : "기획 직접 변경";
  const body = [args.summary, "", "### 버전 팔로업", args.followupNote].join("\n");
  return { title, body, head: args.branch, base: args.base, closesIssues: args.selectedIssues };
}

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
