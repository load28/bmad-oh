import { test, expect } from "bun:test";
import { loadConfig } from "./config";

test("loadConfig: 필수 키 누락 시 어떤 키가 빠졌는지 알린다", () => {
  expect(() => loadConfig({ SLACK_BOT_TOKEN: "x" })).toThrow(/ANTHROPIC_API_KEY/);
});

test("loadConfig: 모든 키가 있으면 Config를 반환한다", () => {
  const env = {
    SLACK_BOT_TOKEN: "b", SLACK_APP_TOKEN: "a", SLACK_SIGNING_SECRET: "s",
    ANTHROPIC_API_KEY: "k", GITHUB_TOKEN: "g",
    TARGET_REPO_PATH: "/tmp/repo", TARGET_REPO_SLUG: "o/r",
  };
  const cfg = loadConfig(env);
  expect(cfg.targetRepoPath).toBe("/tmp/repo");
  expect(cfg.planningGlob).toBe("product/planning/**");
});
