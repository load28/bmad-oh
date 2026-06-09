import { Octokit } from "@octokit/rest";

export interface Issue { number: number; title: string; body: string; url?: string; }
export interface PullRequest { number: number; url: string; body: string; }
export interface CreatePrInput {
  title: string; body: string; head: string; base: string; closesIssues: number[];
}

export interface GitHubPort {
  createIssue(title: string, body: string): Promise<Issue>;
  listOpenIssues(): Promise<Issue[]>;
  createPullRequest(input: CreatePrInput): Promise<PullRequest>;
}

function withCloses(body: string, closes: number[]): string {
  if (!closes.length) return body;
  return `${body}\n\n${closes.map((n) => `Closes #${n}`).join("\n")}`;
}

export class FakeGitHub implements GitHubPort {
  private issues: Issue[] = [];
  private seq = 0;
  async createIssue(title: string, body: string): Promise<Issue> {
    const issue = { number: ++this.seq, title, body };
    this.issues.push(issue);
    return issue;
  }
  async listOpenIssues(): Promise<Issue[]> { return [...this.issues]; }
  async createPullRequest(input: CreatePrInput): Promise<PullRequest> {
    return { number: ++this.seq, url: "https://example/pr", body: withCloses(input.body, input.closesIssues) };
  }
}

export class OctokitGitHub implements GitHubPort {
  private octo: Octokit;
  constructor(token: string, private owner: string, private repo: string) {
    this.octo = new Octokit({ auth: token });
  }
  async createIssue(title: string, body: string): Promise<Issue> {
    const r = await this.octo.issues.create({ owner: this.owner, repo: this.repo, title, body });
    return { number: r.data.number, title: r.data.title, body: r.data.body ?? "", url: r.data.html_url };
  }
  async listOpenIssues(): Promise<Issue[]> {
    const r = await this.octo.issues.listForRepo({ owner: this.owner, repo: this.repo, state: "open" });
    return r.data.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, body: i.body ?? "", url: i.html_url }));
  }
  async createPullRequest(input: CreatePrInput): Promise<PullRequest> {
    const body = withCloses(input.body, input.closesIssues);
    const r = await this.octo.pulls.create({
      owner: this.owner, repo: this.repo, title: input.title, body, head: input.head, base: input.base,
    });
    return { number: r.data.number, url: r.data.html_url, body: r.data.body ?? body };
  }
}
