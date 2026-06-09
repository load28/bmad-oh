import type { SessionStore, Flow } from "../session/db";
import type { GitRepo } from "../git/worktree";
import { Worktree } from "../git/worktree";
import type { Config } from "../config";
import type { PendingAnswers } from "./interaction";
import type { GitHubPort } from "../github/client";
import { runThreadTurn } from "../orchestrator/turn";
import { routeText } from "../orchestrator/route";
import { questionBlocks, issueDraftBlocks, approvalBlocks, issueMultiSelectBlocks } from "./blocks";

export interface TurnDeps {
  store: SessionStore; repo: GitRepo; cfg: Config; pending: PendingAnswers;
  gh: GitHubPort; drafts: Map<string, string>; nextFlow: Map<string, Flow>;
}
export type SayFn = (msg: string | { text?: string; blocks?: any[] }) => Promise<void>;
export interface TurnCtx {
  threadTs: string; text: string; say: SayFn; setStatus?: (s: string) => Promise<void>;
}

export async function handleUserTurn(deps: TurnDeps, ctx: TurnCtx): Promise<void> {
  const { threadTs, text, say } = ctx;
  if (!threadTs) return;
  if (deps.pending.has(threadTs)) { deps.pending.resolve(threadTs, { answer: text }); return; }

  const route = routeText(text);
  if (route.kind === "flow") {
    deps.nextFlow.set(threadTs, route.flow);
    await say(route.flow === "new"
      ? "새 기획을 설명해 주세요. BMAD 생성 플로우로 진행합니다."
      : "변경 요청을 설명해 주세요. 정리되면 이슈로 등록합니다.");
    return;
  }
  if (route.kind === "list") {
    const issues = await deps.gh.listOpenIssues();
    await say({ text: "이슈를 선택하세요", blocks: issueMultiSelectBlocks(issues) });
    return;
  }

  if (ctx.setStatus) await ctx.setStatus("BMAD가 검토 중…");
  const flowOverride = deps.nextFlow.get(threadTs);
  deps.nextFlow.delete(threadTs);
  const res = await runThreadTurn({ store: deps.store, repo: deps.repo, cfg: deps.cfg }, threadTs, text, {
    onText: async (t) => { await say(t); },
    onAsk: async (questions: any) => {
      const q = (questions?.[0]) ?? { question: "결정이 필요합니다", options: [] };
      const options = (q.options ?? []).map((o: any) => ({ label: o.label, value: o.label }));
      if (options.length) await say({ blocks: questionBlocks(q.question, options), text: q.question });
      else await say(`❓ ${q.question}\n(이 스레드에 자유롭게 답해 주세요)`);
      return deps.pending.register(threadTs);
    },
  }, flowOverride);

  deps.drafts.set(threadTs, res.finalText);
  const flow = deps.store.getThread(threadTs)?.flow;
  if (flow === "issue") {
    await say({ text: "이슈로 등록할까요?", blocks: issueDraftBlocks() });
  } else if (flow === "new") {
    const t = deps.store.getThread(threadTs);
    const diff = t ? await new Worktree(t.worktreePath, `plan/${threadTs}`, deps.cfg.targetRepoPath).currentDiff() : "";
    await say({ text: "변경 요약", blocks: approvalBlocks(diff || "(작업트리 변경 없음)") });
  }
}
