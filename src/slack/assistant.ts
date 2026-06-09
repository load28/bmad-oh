import { Assistant } from "@slack/bolt";
import type { SessionStore, Flow } from "../session/db";
import type { GitRepo } from "../git/worktree";
import type { Config } from "../config";
import type { PendingAnswers } from "./interaction";
import type { GitHubPort } from "../github/client";
import { handleUserTurn } from "./turnHandler";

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
      await handleUserTurn(deps, {
        threadTs,
        text: (m.text ?? "").trim(),
        say: async (msg) => { await say(msg as any); },
        setStatus: async (s) => { await setStatus(s); },
      });
    },
  });
}
