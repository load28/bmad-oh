import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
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

/**
 * 로컬 claude CLI를 stream-json 모드로 spawn해 한 턴을 실행한다.
 * Agent SDK 없이 같은 프로토콜(can_use_tool control request)을 직접 처리한다.
 * apiKey가 없으면 로컬 claude 로그인(OAuth) 자격증명을 그대로 사용한다.
 */
export async function runTurn(opts: {
  prompt: string;
  cwd: string;
  resume?: string | null;
  apiKey?: string;
  model: string;
  baseUrl?: string;
  handlers: RunHandlers;
}): Promise<RunResult> {
  let sessionId: string | null = opts.resume ?? null;
  let finalText = "";

  const env: Record<string, string | undefined> = { ...process.env };
  // 에이전트가 commit/push/PR을 직접 하지 않으므로(permissions.ts에서 차단)
  // 시크릿이 에이전트 프로세스로 새어 나가지 않게 제거한다.
  delete env.GITHUB_TOKEN;
  delete env.SLACK_BOT_TOKEN;
  delete env.SLACK_APP_TOKEN;
  delete env.SLACK_SIGNING_SECRET;
  if (opts.baseUrl) {
    env.ANTHROPIC_BASE_URL = opts.baseUrl;
    env.ANTHROPIC_AUTH_TOKEN = opts.apiKey;
    delete env.ANTHROPIC_API_KEY; // both-set → 401
  } else if (opts.apiKey) {
    env.ANTHROPIC_API_KEY = opts.apiKey;
  }

  const args = [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--permission-prompt-tool", "stdio",
    "--permission-mode", "acceptEdits",
    "--setting-sources", "project",
    "--model", opts.model,
    "--append-system-prompt", ORCHESTRATION_RULES,
  ];
  if (opts.resume) args.push("--resume", opts.resume);

  const child = spawn(process.env.CLAUDE_CODE_PATH ?? "claude", args, {
    cwd: opts.cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });

  const send = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + "\n");

  const respond = (requestId: string, response: unknown) =>
    send({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });

  const handleControlRequest = async (msg: any) => {
    if (msg.request?.subtype !== "can_use_tool") {
      respond(msg.request_id, {});
      return;
    }
    const toolName = String(msg.request.tool_name ?? "");
    const input = (msg.request.input ?? {}) as Record<string, unknown>;
    const decision = classifyTool(toolName, input);
    if (decision.kind === "deny") {
      respond(msg.request_id, { behavior: "deny", message: decision.reason });
    } else if (decision.kind === "ask") {
      const answers = await opts.handlers.onAsk(decision.questions);
      respond(msg.request_id, { behavior: "allow", updatedInput: { ...input, answers } });
    } else {
      respond(msg.request_id, { behavior: "allow", updatedInput: input });
    }
  };

  const done = new Promise<void>((resolve, reject) => {
    const rl = createInterface({ input: child.stdout });
    let gotResult = false;
    let pending = Promise.resolve();

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: any;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return; // stream-json 외 출력은 무시
      }
      // 메시지 순서를 보존하면서 비동기 핸들러(onAsk 등)를 직렬로 처리
      pending = pending.then(async () => {
        if (msg.type === "control_request") {
          await handleControlRequest(msg);
          return;
        }
        if (msg.type === "system" && msg.subtype === "init") {
          sessionId = msg.session_id;
        }
        if (msg.type === "assistant") {
          const text = (msg.message?.content ?? [])
            .filter((b: any) => b.type === "text")
            .map((b: any) => b.text as string)
            .join("\n");
          if (text) {
            await opts.handlers.onText(text);
          }
        }
        if (msg.type === "result") {
          sessionId = msg.session_id ?? sessionId;
          if (msg.subtype === "success") {
            finalText = msg.result ?? finalText;
          } else if (msg.is_error) {
            throw new Error(`claude turn failed (${msg.subtype}): ${(msg.errors ?? []).join("; ")}`);
          }
          gotResult = true;
          child.stdin.end(); // 턴 종료 → CLI가 stdin 닫힘을 보고 종료
        }
      }).catch((err) => {
        child.kill();
        reject(err);
      });
    });

    child.on("error", (err) => reject(new Error(`claude CLI 실행 실패: ${err.message}`)));
    child.on("close", (code) => {
      pending.then(() => {
        if (gotResult) resolve();
        else reject(new Error(`claude CLI가 결과 없이 종료됨 (exit ${code}): ${stderr.slice(-2000)}`));
      });
    });
  });

  send({ type: "user", message: { role: "user", content: opts.prompt } });

  await done;
  return { sessionId, finalText };
}
