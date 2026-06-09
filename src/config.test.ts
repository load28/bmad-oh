import { test, expect } from "bun:test";
import { loadConfig } from "./config";

test("loadConfig: 필수 키 누락 시 어떤 키가 빠졌는지 알린다", () => {
  expect(() => loadConfig({ SLACK_BOT_TOKEN: "x" })).toThrow(/GITHUB_TOKEN/);
});

test("loadConfig: ANTHROPIC_API_KEY 없이도 동작한다 (로컬 claude 로그인 사용)", () => {
  const env = {
    SLACK_BOT_TOKEN: "b", SLACK_APP_TOKEN: "a", SLACK_SIGNING_SECRET: "s",
    GITHUB_TOKEN: "g",
    TARGET_REPO_PATH: "/tmp/repo", TARGET_REPO_SLUG: "o/r",
  };
  const cfg = loadConfig(env);
  expect(cfg.anthropicApiKey).toBeUndefined();
  expect(cfg.targetRepoPath).toBe("/tmp/repo");
  expect(cfg.planningGlob).toBe("product/planning/**");
  expect(cfg.model).toBe("claude-opus-4-8");
  expect(cfg.anthropicBaseUrl).toBeUndefined();
});

test("loadConfig: ANTHROPIC_BASE_URL과 MODEL을 읽는다", () => {
  const env = {
    SLACK_BOT_TOKEN: "b", SLACK_APP_TOKEN: "a", SLACK_SIGNING_SECRET: "s",
    ANTHROPIC_API_KEY: "k", GITHUB_TOKEN: "g",
    TARGET_REPO_PATH: "/tmp/repo", TARGET_REPO_SLUG: "o/r",
    ANTHROPIC_BASE_URL: "https://openrouter.ai/api", MODEL: "anthropic/claude-opus-4.8",
  };
  const cfg = loadConfig(env);
  expect(cfg.anthropicBaseUrl).toBe("https://openrouter.ai/api");
  expect(cfg.model).toBe("anthropic/claude-opus-4.8");
});

test("loadConfig: ANTHROPIC_BASE_URL만 있고 API 키가 없으면 에러", () => {
  const env = {
    SLACK_BOT_TOKEN: "b", SLACK_APP_TOKEN: "a", SLACK_SIGNING_SECRET: "s",
    GITHUB_TOKEN: "g",
    TARGET_REPO_PATH: "/tmp/repo", TARGET_REPO_SLUG: "o/r",
    ANTHROPIC_BASE_URL: "https://openrouter.ai/api",
  };
  expect(() => loadConfig(env)).toThrow(/ANTHROPIC_API_KEY/);
});
