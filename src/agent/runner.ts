import { query } from "@anthropic-ai/claude-agent-sdk";
import { ORCHESTRATION_RULES } from "./prompt";
import { classifyTool } from "./permissions";

export interface RunHandlers {
  onText: (text: string) => Promise<void>;
  onAsk: (questions: unknown) => Promise<Record<string, string>>;
}

export interface RunResult {
  sessionId: string | null;
  finalText: string;
}

export async function runTurn(opts: {
  prompt: string;
  cwd: string;
  resume?: string | null;
  apiKey: string;
  model: string;
  baseUrl?: string;
  handlers: RunHandlers;
}): Promise<RunResult> {
  let sessionId: string | null = opts.resume ?? null;
  let finalText = "";

  const subprocessEnv: Record<string, string | undefined> = { ...process.env };
  if (opts.baseUrl) {
    subprocessEnv.ANTHROPIC_BASE_URL = opts.baseUrl;
    subprocessEnv.ANTHROPIC_AUTH_TOKEN = opts.apiKey;
    delete subprocessEnv.ANTHROPIC_API_KEY; // both-set → 401
  } else {
    subprocessEnv.ANTHROPIC_API_KEY = opts.apiKey;
  }

  for await (const msg of query({
    prompt: opts.prompt,
    options: {
      cwd: opts.cwd,
      resume: opts.resume ?? undefined,
      settingSources: ["project"],
      skills: "all",
      permissionMode: "acceptEdits",
      model: opts.model,
      systemPrompt: {
        type: "preset",
        preset: "claude_code",
        append: ORCHESTRATION_RULES,
      },
      env: subprocessEnv,
      canUseTool: async (toolName: string, input: Record<string, unknown>) => {
        const decision = classifyTool(toolName, input);
        if (decision.kind === "deny") {
          return { behavior: "deny" as const, message: decision.reason };
        }
        if (decision.kind === "ask") {
          const answers = await opts.handlers.onAsk(decision.questions);
          return { behavior: "allow" as const, updatedInput: { ...input, answers } };
        }
        return { behavior: "allow" as const, updatedInput: input };
      },
    } as any,
  })) {
    if (msg.type === "system" && msg.subtype === "init") {
      sessionId = msg.session_id;
    }
    if (msg.type === "assistant") {
      const text = (msg.message?.content ?? [])
        .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
        .map((b) => (b as any).text as string)
        .join("\n");
      if (text) {
        await opts.handlers.onText(text);
      }
    }
    if (msg.type === "result") {
      sessionId = msg.session_id ?? sessionId;
      if (msg.subtype === "success") {
        finalText = msg.result ?? finalText;
      }
    }
  }

  return { sessionId, finalText };
}
