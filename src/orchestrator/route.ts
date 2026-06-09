import type { Flow } from "../session/db";

export type Route =
  | { kind: "flow"; flow: Flow }
  | { kind: "list" }
  | { kind: "turn" };

/** 사용자 입력 텍스트를 흐름으로 라우팅한다(슬래시는 메시지로도 들어옴). */
export function routeText(text: string): Route {
  const t = text.trim();
  if (t === "/plan-new") return { kind: "flow", flow: "new" };
  if (t === "/plan-issue") return { kind: "flow", flow: "issue" };
  if (t === "/plan-issues" || t === "/plan-pr") return { kind: "list" };
  return { kind: "turn" };
}
