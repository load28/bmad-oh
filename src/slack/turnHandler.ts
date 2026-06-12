import type { SessionStore, Flow } from "../session/db";
import type { GitRepo } from "../git/worktree";
import { Worktree } from "../git/worktree";
import type { Config } from "../config";
import type { PendingAnswers } from "./interaction";
import type { GitHubPort } from "../github/client";
import { runThreadTurn } from "../orchestrator/turn";
import { routeText } from "../orchestrator/route";
import { questionBlocks, issueDraftBlocks, approvalBlocks, issueMultiSelectBlocks, multiSelectQuestionBlocks } from "./blocks";
import { mdToMrkdwn } from "./markdown";

export interface TurnDeps {
  store: SessionStore; repo: GitRepo; cfg: Config; pending: PendingAnswers;
  gh: GitHubPort; drafts: Map<string, string>; nextFlow: Map<string, Flow>;
  /** 스레드별 진행 중 표시 + 응답 중 도착한 메시지 대기열. 미주입 시 프로세스 전역 큐 사용. */
  turnQueue?: Map<string, string[]>;
  runTurnFn?: typeof runThreadTurn;
}
export type SayFn = (msg: string | { text?: string; blocks?: any[] }) => Promise<void>;
export interface TurnCtx {
  threadTs: string; text: string; say: SayFn;
  /** 빈 문자열이면 상태 해제. */
  setStatus?: (s: string) => Promise<void>;
}

const BUSY_STATUS = "BMAD가 검토 중…";
const defaultQueue = new Map<string, string[]>();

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

  // 이 스레드에서 턴이 진행 중이면 큐에만 쌓고 종료 — 현재 턴이 끝나면 이어서 처리된다.
  const queue = deps.turnQueue ?? defaultQueue;
  const waiting = queue.get(threadTs);
  if (waiting) { waiting.push(text); return; }
  queue.set(threadTs, []);

  const setStatus = ctx.setStatus ?? (async () => {});
  const runTurn = deps.runTurnFn ?? runThreadTurn;
  try {
    let prompt = text;
    while (true) {
      await setStatus(BUSY_STATUS);
      const flowOverride = deps.nextFlow.get(threadTs);
      deps.nextFlow.delete(threadTs);
      const res = await runTurn({ store: deps.store, repo: deps.repo, cfg: deps.cfg }, threadTs, prompt, {
        // say가 메시지를 올리면 어시스턴트 상태가 지워지므로 다시 켜 준다.
        onText: async (t) => { await say(mdToMrkdwn(t)); await setStatus(BUSY_STATUS); },
        // 질문은 최대 4개까지 배열로 오므로 하나씩 순서대로 묻고, 답을 질문 텍스트로 키잉해 돌려준다.
        onAsk: async (questions: any) => {
          const qs: any[] = Array.isArray(questions) && questions.length
            ? questions : [{ question: "결정이 필요합니다", options: [] }];
          const answers: Record<string, string> = {};
          for (let i = 0; i < qs.length; i++) {
            const q = qs[i];
            const options = (q.options ?? []).map((o: any) => ({ label: o.label, value: o.label }));
            const prefix = qs.length > 1 ? `(${i + 1}/${qs.length}) ` : "";
            const question = mdToMrkdwn(`${prefix}${q.question}`);
            if (options.length && q.multiSelect) await say({ blocks: multiSelectQuestionBlocks(question, options), text: question });
            else if (options.length) await say({ blocks: questionBlocks(question, options), text: question });
            else await say(`❓ ${question}\n(이 스레드에 자유롭게 답해 주세요)`);
            const a = await deps.pending.register(threadTs);
            answers[q.question] = a.answer ?? Object.values(a)[0] ?? "";
          }
          return answers;
        },
      }, flowOverride);

      deps.drafts.set(threadTs, res.finalText);
      const t = deps.store.getThread(threadTs);
      const diff = t?.flow === "new"
        ? await new Worktree(t.worktreePath, `plan/${threadTs}`, deps.cfg.targetRepoPath).currentDiff()
        : "";
      const epilogue = turnEpilogue(t?.flow, diff);
      if (epilogue) await say(epilogue);

      const queued = queue.get(threadTs)?.splice(0) ?? [];
      if (!queued.length) break;
      prompt = queued.join("\n");
    }
  } finally {
    queue.delete(threadTs);
    await setStatus("");
  }
}

/** 턴 종료 시 띄울 후속 UI. 승인 게이트는 실제 변경이 있을 때만 노출한다. */
export function turnEpilogue(flow: Flow | undefined, diff: string): { text: string; blocks: any[] } | null {
  if (flow === "issue") return { text: "이슈로 등록할까요?", blocks: issueDraftBlocks() };
  if (flow === "new" && diff.trim()) return { text: "변경 요약", blocks: approvalBlocks(diff) };
  return null;
}
