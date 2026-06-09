import { test, expect } from "bun:test";
import { PendingAnswers } from "./interaction";

test("등록한 질문은 resolve로 답을 회수한다", async () => {
  const p = new PendingAnswers();
  const promise = p.register("thread1");
  p.resolve("thread1", { "Q1": "A안" });
  expect(await promise).toEqual({ "Q1": "A안" });
});

test("없는 thread resolve는 무시된다(throw 없음)", () => {
  const p = new PendingAnswers();
  expect(() => p.resolve("nope", {})).not.toThrow();
});
