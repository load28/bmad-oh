import { App } from "@slack/bolt";
import { loadConfig } from "../config";
import { openDb, SessionStore } from "../session/db";
import { GitRepo } from "../git/worktree";
import { buildAssistant } from "./assistant";
import { PendingAnswers } from "./interaction";

const cfg = loadConfig();
const store = new SessionStore(openDb());
const repo = new GitRepo(cfg.targetRepoPath);
const pending = new PendingAnswers();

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

await app.start();
console.log("⚡️ bmad-slack-orchestrator 가동 (Socket Mode)");
