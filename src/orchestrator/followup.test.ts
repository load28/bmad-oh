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
