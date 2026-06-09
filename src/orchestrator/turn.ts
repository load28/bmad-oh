import type { SessionStore, Flow } from "../session/db";
import type { GitRepo } from "../git/worktree";
import type { Config } from "../config";
import { runTurn, type RunHandlers, type RunResult } from "../agent/runner";

export async function runThreadTurn(deps: {
  store: SessionStore; repo: GitRepo; cfg: Config;
}, threadTs: string, prompt: string, handlers: RunHandlers, flowOverride?: Flow): Promise<RunResult> {
  const existing = deps.store.getThread(threadTs);
  const wtPath = existing?.worktreePath ?? (await deps.repo.createWorktree(`plan/${threadTs}`)).path;
  const baseSha = existing?.baseSha ?? (await deps.repo.headSha());
  const res = await runTurn({
    prompt, cwd: wtPath, resume: existing?.sessionId ?? null, apiKey: deps.cfg.anthropicApiKey,
    model: deps.cfg.model, baseUrl: deps.cfg.anthropicBaseUrl, handlers,
  });
  deps.store.upsertThread({
    threadTs, sessionId: res.sessionId, worktreePath: wtPath, flow: flowOverride ?? existing?.flow ?? "new", baseSha,
  });
  return res;
}
