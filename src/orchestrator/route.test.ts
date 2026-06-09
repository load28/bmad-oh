import { test, expect } from "bun:test";
import { routeText } from "./route";

test("/plan-new → flow new", () => { expect(routeText("/plan-new")).toEqual({ kind: "flow", flow: "new" }); });
test("/plan-issue → flow issue", () => { expect(routeText(" /plan-issue ")).toEqual({ kind: "flow", flow: "issue" }); });
test("/plan-issues, /plan-pr → list", () => {
  expect(routeText("/plan-issues").kind).toBe("list");
  expect(routeText("/plan-pr").kind).toBe("list");
});
test("일반 텍스트 → turn", () => { expect(routeText("결제 흐름 바꿔줘").kind).toBe("turn"); });
