import { test, expect } from "bun:test";
import { computePins, buildPrInput, draftToIssue, globToPathspec } from "./flows";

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

test("draftToIssue는 첫 줄을 제목으로 쓰고 #를 제거한다", () => {
  const r = draftToIssue("# 결제 흐름 변경\n\n상세 내용...");
  expect(r.title).toBe("결제 흐름 변경");
  expect(r.body).toContain("상세 내용");
});

test("draftToIssue는 빈 입력에 기본 제목을 준다", () => {
  expect(draftToIssue("   ").title).toBe("기획 변경 요청");
});

test("globToPathspec는 glob을 디렉토리 pathspec으로 바꾼다", () => {
  expect(globToPathspec("product/planning/**")).toBe("product/planning");
  expect(globToPathspec("product/planning/*")).toBe("product/planning");
});

test("대상 문서들의 현재 HEAD SHA로 핀을 만든다", async () => {
  const headFn = async () => "deadbeef".padEnd(40, "0");
  const pins = await computePins(["product/planning/prd.md", "product/planning/ux.md"], headFn);
  expect(pins).toEqual([
    { docPath: "product/planning/prd.md", pinnedSha: "deadbeef".padEnd(40, "0") },
    { docPath: "product/planning/ux.md", pinnedSha: "deadbeef".padEnd(40, "0") },
  ]);
});
