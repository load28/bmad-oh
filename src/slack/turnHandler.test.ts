import { test, expect } from "bun:test";
import { turnEpilogue, handleUserTurn, type TurnDeps } from "./turnHandler";

function makeDeps(runTurnFn: any, pending?: any): TurnDeps {
  return {
    store: { getThread: () => undefined } as any,
    repo: {} as any, cfg: {} as any,
    pending: pending ?? { has: () => false, resolve: () => {} } as any,
    gh: {} as any, drafts: new Map(), nextFlow: new Map(),
    turnQueue: new Map(), runTurnFn,
  };
}

test("multiSelect 질문은 다중선택 UI로 렌더된다", async () => {
  const payloads: any[] = [];
  let returned: Record<string, string> | undefined;
  const deps = makeDeps(
    async (_d: any, _ts: string, _p: string, handlers: any) => {
      returned = await handlers.onAsk([
        { question: "원하는 기능은?", multiSelect: true, options: [{ label: "검색" }, { label: "알림" }] },
      ]);
      return { sessionId: "s", finalText: "ok" };
    },
    { has: () => false, resolve: () => {}, register: async () => ({ answer: "검색, 알림" }) },
  );
  await handleUserTurn(deps, {
    threadTs: "t5", text: "요청",
    say: async (msg) => { payloads.push(msg); },
  });
  expect(JSON.stringify(payloads)).toContain("answer_multi_select");
  expect(returned).toEqual({ "원하는 기능은?": "검색, 알림" });
});

test("에이전트가 여러 질문을 보내면 전부 순서대로 묻고 답을 모아 돌려준다", async () => {
  const userAnswers = [{ answer: "A안" }, { answer: "자유 답변" }];
  const asked: string[] = [];
  let returned: Record<string, string> | undefined;
  const deps = makeDeps(
    async (_d: any, _ts: string, _p: string, handlers: any) => {
      returned = await handlers.onAsk([
        { question: "방향은?", options: [{ label: "A안" }, { label: "B안" }] },
        { question: "이름은?", options: [] },
      ]);
      return { sessionId: "s", finalText: "ok" };
    },
    { has: () => false, resolve: () => {}, register: async () => userAnswers.shift()! },
  );
  await handleUserTurn(deps, {
    threadTs: "t4", text: "요청",
    say: async (msg) => { asked.push(typeof msg === "string" ? msg : msg.text ?? ""); },
  });
  expect(asked.filter((m) => m.includes("방향은?")).length).toBe(1);
  expect(asked.filter((m) => m.includes("이름은?")).length).toBe(1);
  expect(returned).toEqual({ "방향은?": "A안", "이름은?": "자유 답변" });
});

test("응답 중 도착한 메시지는 큐에 쌓였다가 턴 종료 후 이어서 처리된다", async () => {
  const prompts: string[] = [];
  let firstStarted!: () => void;
  const started = new Promise<void>((r) => { firstStarted = r; });
  let releaseFirst!: () => void;
  const gate = new Promise<void>((r) => { releaseFirst = r; });
  const deps = makeDeps(async (_d: any, _ts: string, prompt: string) => {
    prompts.push(prompt);
    if (prompts.length === 1) { firstStarted(); await gate; }
    return { sessionId: "s", finalText: "ok" };
  });
  const say = async () => {};

  const p1 = handleUserTurn(deps, { threadTs: "t1", text: "첫 요청", say });
  await started;
  // 응답 중에 도착한 두 메시지는 즉시 반환(큐잉)되어야 한다
  await handleUserTurn(deps, { threadTs: "t1", text: "추가 하나", say });
  await handleUserTurn(deps, { threadTs: "t1", text: "추가 둘", say });
  releaseFirst();
  await p1;

  expect(prompts).toEqual(["첫 요청", "추가 하나\n추가 둘"]);
  expect(deps.turnQueue!.size).toBe(0);
});

test("턴 시작 시 응답 중 상태를 표시하고 종료 시 지운다", async () => {
  const statuses: string[] = [];
  const deps = makeDeps(async () => ({ sessionId: "s", finalText: "ok" }));
  await handleUserTurn(deps, {
    threadTs: "t2", text: "요청", say: async () => {},
    setStatus: async (s) => { statuses.push(s); },
  });
  expect(statuses[0]).toContain("검토 중");
  expect(statuses.at(-1)).toBe("");
});

test("에이전트가 중간 메시지를 보낸 뒤에도 응답 중 상태를 다시 표시한다", async () => {
  const events: string[] = [];
  const deps = makeDeps(async (_d: any, _ts: string, _p: string, handlers: any) => {
    await handlers.onText("중간 응답");
    return { sessionId: "s", finalText: "ok" };
  });
  await handleUserTurn(deps, {
    threadTs: "t3", text: "요청",
    say: async () => { events.push("say"); },
    setStatus: async (s) => { events.push(`status:${s ? "on" : "off"}`); },
  });
  expect(events).toEqual(["status:on", "say", "status:on", "status:off"]);
});

test("new 플로우: 변경이 없으면 승인 게이트를 띄우지 않는다", () => {
  expect(turnEpilogue("new", "")).toBeNull();
});

test("new 플로우: 변경이 있으면 변경 요약 + 승인 버튼을 띄운다", () => {
  const msg = turnEpilogue("new", "diff --git a/prd.md b/prd.md\n+추가된 줄");
  expect(msg).not.toBeNull();
  expect(msg!.text).toBe("변경 요약");
  expect(JSON.stringify(msg!.blocks)).toContain("pr_approve");
});

test("issue 플로우: 이슈 등록 버튼을 띄운다", () => {
  const msg = turnEpilogue("issue", "");
  expect(msg).not.toBeNull();
  expect(JSON.stringify(msg!.blocks)).toContain("issue_register");
});

test("플로우가 없으면 아무것도 띄우지 않는다", () => {
  expect(turnEpilogue(undefined, "변경 있어도")).toBeNull();
});
