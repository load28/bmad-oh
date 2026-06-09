export interface Config {
  slackBotToken: string;
  slackAppToken: string;
  slackSigningSecret: string;
  anthropicApiKey: string;
  githubToken: string;
  targetRepoPath: string;
  targetRepoSlug: string;   // "owner/repo"
  planningGlob: string;
  anthropicBaseUrl?: string;
  model: string;
}

const REQUIRED = [
  "SLACK_BOT_TOKEN", "SLACK_APP_TOKEN", "SLACK_SIGNING_SECRET",
  "ANTHROPIC_API_KEY", "GITHUB_TOKEN", "TARGET_REPO_PATH", "TARGET_REPO_SLUG",
] as const;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing env: ${missing.join(", ")}`);
  return {
    slackBotToken: env.SLACK_BOT_TOKEN!,
    slackAppToken: env.SLACK_APP_TOKEN!,
    slackSigningSecret: env.SLACK_SIGNING_SECRET!,
    anthropicApiKey: env.ANTHROPIC_API_KEY!,
    githubToken: env.GITHUB_TOKEN!,
    targetRepoPath: env.TARGET_REPO_PATH!,
    targetRepoSlug: env.TARGET_REPO_SLUG!,
    planningGlob: env.PLANNING_GLOB ?? "product/planning/**",
    anthropicBaseUrl: env.ANTHROPIC_BASE_URL || undefined,
    model: env.MODEL ?? "claude-opus-4-8",
  };
}
