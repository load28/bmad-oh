import { loadConfig } from "../src/config";
import { runTurn } from "../src/agent/runner";

const cfg = loadConfig();
const prompt = process.argv[2] ?? "이 레포의 기획문서를 한 줄로 요약해줘.";

const res = await runTurn({
  prompt,
  cwd: cfg.targetRepoPath,
  apiKey: cfg.anthropicApiKey,
  model: cfg.model,
  baseUrl: cfg.anthropicBaseUrl,
  handlers: {
    onText: async (t) => console.log("[assistant]", t),
    onAsk: async (qs) => {
      console.log("[ask]", JSON.stringify(qs));
      return {};
    },
  },
});

console.log("[session]", res.sessionId);
