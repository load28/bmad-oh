import type { SessionStore } from "../session/db";
import type { GitRepo } from "../git/worktree";
import type { Config } from "../config";
import { runTurn, type RunHandlers } from "../agent/runner";

export async function runThreadTurn(deps: {
  store: SessionStore; repo: GitRepo; cfg: Config;
}, threadTs: string, prompt: string, handlers: RunHandlers): Promise<void> {
  const existing = deps.store.getThread(threadTs);
  const wtPath = existing?.worktreePath ?? (await deps.repo.createWorktree(`plan/${threadTs}`)).path;
  const baseSha = existing?.baseSha ?? (await deps.repo.headSha());
  const res = await runTurn({
    prompt, cwd: wtPath, resume: existing?.sessionId ?? null, apiKey: deps.cfg.anthropicApiKey, handlers,
  });
  deps.store.upsertThread({
    threadTs, sessionId: res.sessionId, worktreePath: wtPath, flow: existing?.flow ?? "new", baseSha,
  });
}
