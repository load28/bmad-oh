import { Assistant } from "@slack/bolt";
import type { SessionStore } from "../session/db";
import type { GitRepo } from "../git/worktree";
import type { Config } from "../config";
import { questionBlocks } from "./blocks";
import type { PendingAnswers } from "./interaction";
import { runThreadTurn } from "../orchestrator/turn";

export function buildAssistant(deps: { store: SessionStore; repo: GitRepo; cfg: Config; pending: PendingAnswers }) {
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
      const msg = message as any;
      const threadTs: string = msg.thread_ts ?? msg.ts ?? "";
      if (deps.pending.has(threadTs)) {
        deps.pending.resolve(threadTs, { answer: (message as any).text ?? "" });
        return;
      }
      await setStatus("BMAD가 검토 중…");
      await runThreadTurn(
        { store: deps.store, repo: deps.repo, cfg: deps.cfg },
        threadTs,
        msg.text ?? "",
        {
          onText: async (t) => {
            await say(t);
          },
          onAsk: async (questions: any) => {
            const q = (questions?.[0]) ?? { question: "결정이 필요합니다", options: [] };
            const options = (q.options ?? []).map((o: any) => ({ label: o.label, value: o.label }));
            if (options.length) {
              await say({ blocks: questionBlocks(q.question, options), text: q.question });
            } else {
              await say(`❓ ${q.question}\n(이 스레드에 자유롭게 답해 주세요)`);
            }
            return deps.pending.register(threadTs);
          },
        },
      );
    },
  });
}
