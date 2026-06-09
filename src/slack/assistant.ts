import { Assistant } from "@slack/bolt";
import type { SessionStore, Flow } from "../session/db";
import type { GitRepo } from "../git/worktree";
import { Worktree } from "../git/worktree";
import type { Config } from "../config";
import { questionBlocks, issueDraftBlocks, approvalBlocks, issueMultiSelectBlocks } from "./blocks";
import type { PendingAnswers } from "./interaction";
import { runThreadTurn } from "../orchestrator/turn";
import type { GitHubPort } from "../github/client";

export function buildAssistant(deps: {
  store: SessionStore;
  repo: GitRepo;
  cfg: Config;
  pending: PendingAnswers;
  gh: GitHubPort;
  drafts: Map<string, string>;
  nextFlow: Map<string, Flow>;
}) {
  return new Assistant({
    threadStarted: async ({ saveThreadContext, setSuggestedPrompts }) => {
      await saveThreadContext();
      await setSuggestedPrompts({
        title: "기획문서를 BMAD로 관리합니다",
        prompts: [
          { title: "신규 기획 생성", message: "/plan-new" },
          { title: "변경요청 이슈 올리기", message: "/plan-issue" },
          { title: "열린 이슈 보기", message: "/plan-issues" },
          { title: "이슈로 PR 만들기", message: "/plan-pr" },
        ],
      });
    },
    userMessage: async ({ message, say, setStatus }) => {
      const m = message as any;
      const threadTs = m.thread_ts ?? m.ts ?? "";
      if (!threadTs) return;
      if (deps.pending.has(threadTs)) { deps.pending.resolve(threadTs, { answer: m.text ?? "" }); return; }
      const text = (m.text ?? "").trim();

      if (text === "/plan-new") { deps.nextFlow.set(threadTs, "new"); await say("새 기획을 설명해 주세요. BMAD 생성 플로우로 진행합니다."); return; }
      if (text === "/plan-issue") { deps.nextFlow.set(threadTs, "issue"); await say("변경 요청을 설명해 주세요. 정리되면 이슈로 등록합니다."); return; }
      if (text === "/plan-issues" || text === "/plan-pr") {
        const issues = await deps.gh.listOpenIssues();
        await say({ text: "이슈를 선택하세요", blocks: issueMultiSelectBlocks(issues) });
        return;
      }

      await setStatus("BMAD가 검토 중…");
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
    },
  });
}
