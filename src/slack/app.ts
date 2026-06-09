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

await app.start();
console.log("⚡️ bmad-slack-orchestrator 가동 (Socket Mode)");
