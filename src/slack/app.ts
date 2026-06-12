import { App } from "@slack/bolt";
import { loadConfig } from "../config";
import { openDb, SessionStore } from "../session/db";
import type { Flow } from "../session/db";
import { GitRepo, Worktree } from "../git/worktree";
import { buildAssistant } from "./assistant";
import { PendingAnswers } from "./interaction";
import { issueMultiSelectBlocks, approvalBlocks } from "./blocks";
import { OctokitGitHub } from "../github/client";
import { buildFollowupContext } from "../orchestrator/followup";
import { diffSince } from "../git/diff";
import { buildPrInput, computePins, pinsToIssueFooter, draftToIssue, globToPathspec } from "../orchestrator/flows";
import { runThreadTurn } from "../orchestrator/turn";
import { handleUserTurn } from "./turnHandler";
import { mdToMrkdwn } from "./markdown";

const cfg = loadConfig();
const store = new SessionStore(openDb());
const repo = new GitRepo(cfg.targetRepoPath);
const pending = new PendingAnswers();

const [owner, repoName] = cfg.targetRepoSlug.split("/");
const gh = new OctokitGitHub(cfg.githubToken, owner, repoName);

const drafts = new Map<string, string>();
const nextFlow = new Map<string, Flow>();
const prFollowup = new Map<string, string>();
const ownedThreads = new Set<string>();
const turnQueue = new Map<string, string[]>();
const statusMsgs = new Map<string, { channel: string; ts: string }>();

const app = new App({
  token: cfg.slackBotToken,
  appToken: cfg.slackAppToken,
  signingSecret: cfg.slackSigningSecret,
  socketMode: true,
});

app.assistant(buildAssistant({ store, repo, cfg, pending, gh, drafts, nextFlow, turnQueue }));

app.action(/^answer_option_\d+$/, async ({ ack, body, action }) => {
  await ack();
  const threadTs = (body as any).message?.thread_ts ?? (body as any).message?.ts;
  const label = (action as any).text?.text ?? (action as any).value;
  pending.resolve(threadTs, { answer: label });
});

app.action("answer_multi_select", async ({ ack }) => { await ack(); }); // 선택 변경은 상태만 유지
app.action("answer_multi_confirm", async ({ ack, body }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  const selected: string[] = Object.values(b.state?.values ?? {})
    .flatMap((blk: any) => Object.values(blk))
    .flatMap((a: any) => (a.selected_options ?? []).map((o: any) => String(o.value)));
  pending.resolve(threadTs, { answer: selected.join(", ") });
});

app.command("/plan-new", async ({ ack, body, client }) => {
  await ack();
  const r = await client.chat.postMessage({
    channel: (body as any).channel_id,
    text: "새 기획을 만들겠습니다. 이 메시지의 쓰레드에 답글로 설명해 주세요.",
  });
  const root = r.ts as string;
  nextFlow.set(root, "new");
  ownedThreads.add(root);
});
app.command("/plan-issue", async ({ ack, body, client }) => {
  await ack();
  const r = await client.chat.postMessage({
    channel: (body as any).channel_id,
    text: "변경 요청을 정리하겠습니다. 이 메시지의 쓰레드에 답글로 설명해 주세요.",
  });
  const root = r.ts as string;
  nextFlow.set(root, "issue");
  ownedThreads.add(root);
});

app.command("/plan-issues", async ({ ack, body, client }) => {
  await ack();
  const issues = await gh.listOpenIssues();
  await client.chat.postMessage({ channel: (body as any).channel_id, text: "열린 이슈", blocks: issueMultiSelectBlocks(issues) });
});

app.command("/plan-pr", async ({ ack, body, client }) => {
  await ack();
  const issues = await gh.listOpenIssues();
  await client.chat.postMessage({ channel: (body as any).channel_id, text: "PR로 만들 이슈 선택", blocks: issueMultiSelectBlocks(issues) });
});

app.message(async ({ message, say, client }) => {
  const m = message as any;
  if (m.bot_id || m.subtype) return;                       // ignore bot/system messages
  const threadTs = m.thread_ts;
  if (!threadTs || !ownedThreads.has(threadTs)) return;    // only our slash-started threads
  await handleUserTurn(
    { store, repo, cfg, pending, gh, drafts, nextFlow, turnQueue },
    {
      threadTs,
      text: (m.text ?? "").trim(),
      say: async (msg) => {
        const payload = typeof msg === "string" ? { text: msg } : msg;
        await say({ ...payload, thread_ts: threadTs } as any);
      },
      // 채널 스레드에는 네이티브 상태 표시가 없어 ⏳ 메시지를 올렸다가 끝나면 지운다.
      setStatus: async (s) => {
        const cur = statusMsgs.get(threadTs);
        if (s && !cur) {
          const r = await client.chat.postMessage({ channel: m.channel, thread_ts: threadTs, text: `⏳ ${s}` });
          statusMsgs.set(threadTs, { channel: m.channel, ts: r.ts as string });
        } else if (!s && cur) {
          statusMsgs.delete(threadTs);
          await client.chat.delete({ channel: cur.channel, ts: cur.ts }).catch(() => {});
        }
      },
    },
  );
});

app.action("issue_multi_select", async ({ ack }) => { await ack(); }); // 선택 변경은 상태만 유지

app.action("issue_select_confirm", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  const channel = b.channel.id;
  const state = b.state?.values ?? {};
  const selected: number[] = Object.values(state)
    .flatMap((blk: any) => Object.values(blk))
    .flatMap((a: any) => (a.selected_options ?? []).map((o: any) => Number(o.value)));
  store.setPrIssues(threadTs, selected);
  const issuesWithPins = selected.map((n) => ({ issueNumber: n, pins: store.getIssuePins(n) }));
  const ctx = await buildFollowupContext(cfg.targetRepoPath, issuesWithPins, diffSince);
  prFollowup.set(threadTs, ctx.text);
  await client.chat.postMessage({
    channel, thread_ts: threadTs,
    text: ctx.hasChanges ? "기준 이후 문서가 변경되어 최신 버전으로 재검토합니다…" : "선택한 이슈를 검토합니다…",
  });
  const prompt = `다음 변경을 BMAD 흐름으로 기획문서에 적용해줘.\n선택된 이슈: ${selected.length ? selected.map((n) => `#${n}`).join(", ") : "(이슈 없이 직접 변경)"}\n\n${ctx.text}`;
  await runThreadTurn({ store, repo, cfg }, threadTs, prompt, {
    onText: async (t) => { await client.chat.postMessage({ channel, thread_ts: threadTs, text: mdToMrkdwn(t) }); },
    onAsk: async (qs: any) => {
      const q = qs?.[0]?.question ?? "결정이 필요합니다";
      await client.chat.postMessage({ channel, thread_ts: threadTs, text: `❓ ${q}\n(스레드에 답해 주세요)` });
      return {};
    },
  });
  const t = store.getThread(threadTs);
  const diff = t ? await new Worktree(t.worktreePath, `plan/${threadTs}`, cfg.targetRepoPath).currentDiff() : "";
  await client.chat.postMessage({
    channel, thread_ts: threadTs, text: "검토 완료 — 변경 요약",
    blocks: approvalBlocks(diff || "(작업트리 변경 없음)"),
  });
});

app.action("pr_approve", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  const channel = b.channel.id;
  const t = store.getThread(threadTs);
  if (!t) return;
  const branch = `plan/${threadTs}`;
  const wt = new Worktree(t.worktreePath, branch, cfg.targetRepoPath);
  const committed = await wt.commitAllIfAny("기획 변경 반영");
  if (!committed) {
    await client.chat.postMessage({ channel, thread_ts: threadTs, text: "반영할 변경이 없어 PR을 만들지 않았습니다." });
    return;
  }
  await repo.push(branch);
  const selected = store.getPrIssues(threadTs);
  const pr = await gh.createPullRequest(
    buildPrInput({ branch, base: "main", selectedIssues: selected, summary: "기획 변경", followupNote: prFollowup.get(threadTs) ?? "" }),
  );
  await client.chat.postMessage({ channel, thread_ts: threadTs, text: `✅ PR 생성: ${pr.url}` });
});

app.action("pr_reject", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  await client.chat.postMessage({ channel: b.channel.id, thread_ts: threadTs, text: "취소했습니다." });
});

app.action("issue_register", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  const channel = b.channel.id;
  const draft = drafts.get(threadTs);
  if (!draft) { await client.chat.postMessage({ channel, thread_ts: threadTs, text: "등록할 초안이 없습니다." }); return; }
  const docs = await repo.listFiles(globToPathspec(cfg.planningGlob));
  const pins = await computePins(docs, () => repo.headSha());
  const { title, body: issueBody } = draftToIssue(draft);
  const issue = await gh.createIssue(title, issueBody + pinsToIssueFooter(pins));
  store.setIssuePins(issue.number, pins);
  await client.chat.postMessage({ channel, thread_ts: threadTs, text: `📌 이슈 #${issue.number} 등록됨${issue.url ? `: ${issue.url}` : ""}` });
});

app.action("issue_cancel", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  await client.chat.postMessage({ channel: b.channel.id, thread_ts: threadTs, text: "이슈 등록을 취소했습니다." });
});

await app.start();
console.log("⚡️ bmad-slack-orchestrator 가동 (Socket Mode)");
