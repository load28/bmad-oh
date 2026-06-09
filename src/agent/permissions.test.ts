import { test, expect } from "bun:test";
import { classifyTool } from "./permissions";

test("AskUserQuestion은 ask로 분류된다", () => {
  expect(classifyTool("AskUserQuestion", { questions: [] }).kind).toBe("ask");
});

test("gh pr create Bash는 차단된다", () => {
  const r = classifyTool("Bash", { command: "gh pr create --title x" });
  expect(r.kind).toBe("deny");
});

test("git push Bash는 차단된다", () => {
  expect(classifyTool("Bash", { command: "git push origin main" }).kind).toBe("deny");
});

test("일반 파일 읽기 Bash는 허용된다", () => {
  expect(classifyTool("Bash", { command: "cat product/planning/prd.md" }).kind).toBe("allow");
});

test("Edit 같은 파일 편집 도구는 허용된다", () => {
  expect(classifyTool("Edit", { file_path: "prd.md" }).kind).toBe("allow");
});
