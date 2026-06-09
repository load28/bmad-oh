import { App } from "@slack/bolt";
import { loadConfig } from "../config";
import { openDb, SessionStore } from "../session/db";
import { GitRepo } from "../git/worktree";
import { buildAssistant } from "./assistant";
import { PendingAnswers } from "./interaction";
import { issueMultiSelectBlocks } from "./blocks";
import { OctokitGitHub } from "../github/client";
import { buildFollowupContext } from "../orchestrator/followup";
import { diffSince } from "../git/diff";
import { buildPrInput } from "../orchestrator/flows";

const cfg = loadConfig();
const store = new SessionStore(openDb());
const repo = new GitRepo(cfg.targetRepoPath);
const pending = new PendingAnswers();

const [owner, repoName] = cfg.targetRepoSlug.split("/");
const gh = new OctokitGitHub(cfg.githubToken, owner, repoName);

const app = new App({
  token: cfg.slackBotToken,
  appToken: cfg.slackAppToken,
  signingSecret: cfg.slackSigningSecret,
  socketMode: true,
});

app.assistant(buildAssistant({ store, repo, cfg, pending }));

app.action("answer_option", async ({ ack, body, action }) => {
  await ack();
  const threadTs = (body as any).message?.thread_ts ?? (body as any).message?.ts;
  const label = (action as any).text?.text ?? (action as any).value;
  pending.resolve(threadTs, { answer: label });
});

app.command("/plan-issue", async ({ ack, body, client }) => {
  await ack();
  await client.chat.postMessage({
    channel: (body as any).channel_id,
    text: "변경 요청을 설명해 주세요. 정리되면 이슈로 등록합니다. (BMAD가 충돌·고려사항을 검토하며 되물을 수 있어요)",
  });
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

app.action("issue_select_confirm", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const state = b.state?.values ?? {};
  const selected: number[] = Object.values(state)
    .flatMap((blk: any) => Object.values(blk))
    .flatMap((a: any) => (a.selected_options ?? []).map((o: any) => Number(o.value)));
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  store.setPrIssues(threadTs, selected);
  const issuesWithPins = selected.map((n) => ({ issueNumber: n, pins: store.getIssuePins(n) }));
  const ctx = await buildFollowupContext(cfg.targetRepoPath, issuesWithPins, diffSince);
  await client.chat.postMessage({
    channel: b.channel.id, thread_ts: threadTs,
    text: ctx.hasChanges ? "기준 이후 문서가 변경되어 최신 버전으로 재검토합니다…" : "선택한 이슈를 검토합니다…",
  });
});

app.action("pr_approve", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  const t = store.getThread(threadTs);
  if (!t) return;
  const selected = store.getPrIssues(threadTs);
  const branch = `plan/${threadTs}`;
  await repo.push(branch);
  const pr = await gh.createPullRequest(
    buildPrInput({ branch, base: "main", selectedIssues: selected, summary: "기획 변경", followupNote: "" }),
  );
  await client.chat.postMessage({ channel: b.channel.id, thread_ts: threadTs, text: `✅ PR 생성: ${pr.url}` });
});

app.action("pr_reject", async ({ ack, body, client }) => {
  await ack();
  const b = body as any;
  const threadTs = b.message?.thread_ts ?? b.message?.ts;
  await client.chat.postMessage({ channel: b.channel.id, thread_ts: threadTs, text: "취소했습니다." });
});

await app.start();
console.log("⚡️ bmad-slack-orchestrator 가동 (Socket Mode)");
