import { test, expect } from "bun:test";
import { mdToMrkdwn } from "./markdown";

test("굵게: **text** → *text*", () => {
  expect(mdToMrkdwn("이건 **중요한** 내용")).toBe("이건 *중요한* 내용");
});

test("기울임: *text* → _text_", () => {
  expect(mdToMrkdwn("이건 *강조* 표현")).toBe("이건 _강조_ 표현");
});

test("제목: ## Heading → *Heading*", () => {
  expect(mdToMrkdwn("## 변경 요약\n내용")).toBe("*변경 요약*\n내용");
});

test("링크: [text](url) → <url|text>", () => {
  expect(mdToMrkdwn("[문서](https://example.com/a)를 보세요"))
    .toBe("<https://example.com/a|문서>를 보세요");
});

test("불릿: - item / * item → • item", () => {
  expect(mdToMrkdwn("- 하나\n* 둘\n  - 들여쓰기")).toBe("• 하나\n• 둘\n  • 들여쓰기");
});

test("취소선: ~~text~~ → ~text~", () => {
  expect(mdToMrkdwn("~~삭제됨~~")).toBe("~삭제됨~");
});

test("코드 블록 내부는 변환하지 않고 언어 태그는 제거한다", () => {
  const src = "```ts\nconst a = \"**bold**\";\n```";
  expect(mdToMrkdwn(src)).toBe("```\nconst a = \"**bold**\";\n```");
});

test("인라인 코드 내부는 변환하지 않는다", () => {
  expect(mdToMrkdwn("`**그대로**` 와 **변환**")).toBe("`**그대로**` 와 *변환*");
});

test("굵게+기울임이 섞여도 서로를 깨뜨리지 않는다", () => {
  expect(mdToMrkdwn("**굵게**와 *기울임*")).toBe("*굵게*와 _기울임_");
});
