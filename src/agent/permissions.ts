export type ToolDecision =
  | { kind: "allow" }
  | { kind: "deny"; reason: string }
  | { kind: "ask"; questions: unknown };

const BLOCKED_BASH = [/\bgh\s+pr\s+create\b/, /\bgit\s+push\b/, /\bgit\s+commit\b/];

/** 도구 호출을 allow/deny/ask로 분류한다. Slack UI와 무관한 순수 함수. */
export function classifyTool(toolName: string, input: any): ToolDecision {
  if (toolName === "AskUserQuestion") return { kind: "ask", questions: input?.questions ?? [] };
  if (toolName === "Bash") {
    const cmd = String(input?.command ?? "");
    if (BLOCKED_BASH.some((re) => re.test(cmd))) {
      return { kind: "deny", reason: "PR/commit/push는 승인 게이트에서만 수행합니다." };
    }
  }
  return { kind: "allow" };
}
