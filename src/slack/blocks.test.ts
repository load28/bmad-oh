import { test, expect } from "bun:test";
import { issueMultiSelectBlocks, approvalBlocks, questionBlocks, issueDraftBlocks, multiSelectQuestionBlocks } from "./blocks";

test("다중선택 질문은 multi_static_select와 확인 버튼으로 렌더된다", () => {
  const b = multiSelectQuestionBlocks("어떤 기능들?", [{ label: "검색", value: "검색" }, { label: "알림", value: "알림" }]);
  const json = JSON.stringify(b);
  expect(json).toContain("multi_static_select");
  expect(json).toContain("answer_multi_select");
  expect(json).toContain("answer_multi_confirm");
  expect(json).toContain("검색");
  expect(json).toContain("알림");
});

test("이슈 멀티셀렉트는 각 이슈를 옵션으로 만든다", () => {
  const b = issueMultiSelectBlocks([{ number: 7, title: "A", body: "" }, { number: 9, title: "B", body: "" }]);
  const json = JSON.stringify(b);
  expect(json).toContain("#7 A");
  expect(json).toContain("#9 B");
  expect(json).toContain("issue_multi_select");
});

test("승인 블록은 approve/reject 버튼을 가진다", () => {
  const json = JSON.stringify(approvalBlocks("diff 요약"));
  expect(json).toContain("pr_approve");
  expect(json).toContain("pr_reject");
  expect(json).toContain("diff 요약");
});

test("이슈 초안 블록은 등록/취소 버튼을 가진다", () => {
  const json = JSON.stringify(issueDraftBlocks());
  expect(json).toContain("issue_register");
  expect(json).toContain("issue_cancel");
});

test("옵션 있는 질문은 버튼들로 렌더된다", () => {
  const b = questionBlocks("어떤 방향?", [{ label: "A안", value: "a" }, { label: "B안", value: "b" }]);
  const json = JSON.stringify(b);
  expect(json).toContain("어떤 방향?");
  expect(json).toContain("A안");
  expect(json).toContain("answer_option");
});

test("질문 버튼들의 action_id는 서로 달라야 한다 (Slack invalid_blocks 방지)", () => {
  const b = questionBlocks("어떤 방향?", [{ label: "A안", value: "a" }, { label: "B안", value: "b" }]);
  const ids = (b[1] as any).elements.map((e: any) => e.action_id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(id).toMatch(/^answer_option/);
});
