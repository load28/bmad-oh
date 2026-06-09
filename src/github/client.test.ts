import { test, expect } from "bun:test";
import type { GitHubPort, Issue } from "./client";
import { FakeGitHub } from "./client";

test("이슈 생성 후 열린 이슈 목록에 나타난다", async () => {
  const gh: GitHubPort = new FakeGitHub();
  const created = await gh.createIssue("바꿔주세요", "본문\nbase-sha: abc");
  const open = await gh.listOpenIssues();
  expect(open.map((i: Issue) => i.number)).toContain(created.number);
});

test("PR 생성 시 묶인 이슈가 본문에 Closes로 연결된다", async () => {
  const gh = new FakeGitHub();
  const a = await gh.createIssue("A", "x");
  const b = await gh.createIssue("B", "y");
  const pr = await gh.createPullRequest({
    title: "기획 변경", body: "변경 요약", head: "plan/t1", base: "main", closesIssues: [a.number, b.number],
  });
  expect(pr.body).toContain(`Closes #${a.number}`);
  expect(pr.body).toContain(`Closes #${b.number}`);
});
