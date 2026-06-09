import { App } from "@slack/bolt";
import { loadConfig } from "../config";
import { openDb, SessionStore } from "../session/db";
import { GitRepo } from "../git/worktree";
import { buildAssistant } from "./assistant";

const cfg = loadConfig();
const store = new SessionStore(openDb());
const repo = new GitRepo(cfg.targetRepoPath);

const app = new App({
  token: cfg.slackBotToken,
  appToken: cfg.slackAppToken,
  signingSecret: cfg.slackSigningSecret,
  socketMode: true,
});

app.assistant(buildAssistant({ store, repo, cfg }));

await app.start();
console.log("⚡️ bmad-slack-orchestrator 가동 (Socket Mode)");
