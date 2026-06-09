import { Database } from "bun:sqlite";

export type Flow = "new" | "issue" | "issues" | "pr";
export interface ThreadRow {
  threadTs: string; sessionId: string | null; worktreePath: string; flow: Flow; baseSha: string;
}
export interface Pin { docPath: string; pinnedSha: string; }

export function openDb(path = "orchestrator.sqlite"): Database {
  const db = new Database(path);
  db.run(`CREATE TABLE IF NOT EXISTS threads (
    thread_ts TEXT PRIMARY KEY, session_id TEXT, worktree_path TEXT,
    flow TEXT, base_sha TEXT, created_at TEXT DEFAULT (datetime('now')))`);
  db.run(`CREATE TABLE IF NOT EXISTS issue_pins (
    issue_number INTEGER, doc_path TEXT, pinned_sha TEXT,
    PRIMARY KEY (issue_number, doc_path))`);
  db.run(`CREATE TABLE IF NOT EXISTS pr_issues (
    thread_ts TEXT, issue_number INTEGER, PRIMARY KEY (thread_ts, issue_number))`);
  return db;
}

export class SessionStore {
  constructor(private db: Database) {}

  upsertThread(t: ThreadRow): void {
    this.db.run(
      `INSERT INTO threads (thread_ts, session_id, worktree_path, flow, base_sha)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(thread_ts) DO UPDATE SET
         session_id=excluded.session_id, worktree_path=excluded.worktree_path,
         flow=excluded.flow, base_sha=excluded.base_sha`,
      [t.threadTs, t.sessionId, t.worktreePath, t.flow, t.baseSha],
    );
  }

  getThread(threadTs: string): ThreadRow | null {
    const r = this.db.query(
      `SELECT thread_ts, session_id, worktree_path, flow, base_sha FROM threads WHERE thread_ts=?`,
    ).get(threadTs) as any;
    if (!r) return null;
    return { threadTs: r.thread_ts, sessionId: r.session_id, worktreePath: r.worktree_path, flow: r.flow, baseSha: r.base_sha };
  }

  setIssuePins(issueNumber: number, pins: Pin[]): void {
    const stmt = this.db.query(`INSERT OR REPLACE INTO issue_pins (issue_number, doc_path, pinned_sha) VALUES (?, ?, ?)`);
    for (const p of pins) stmt.run(issueNumber, p.docPath, p.pinnedSha);
  }

  getIssuePins(issueNumber: number): Pin[] {
    return (this.db.query(`SELECT doc_path, pinned_sha FROM issue_pins WHERE issue_number=?`).all(issueNumber) as any[])
      .map((r) => ({ docPath: r.doc_path, pinnedSha: r.pinned_sha }));
  }

  setPrIssues(threadTs: string, issues: number[]): void {
    this.db.run(`DELETE FROM pr_issues WHERE thread_ts=?`, [threadTs]);
    const stmt = this.db.query(`INSERT INTO pr_issues (thread_ts, issue_number) VALUES (?, ?)`);
    for (const n of issues) stmt.run(threadTs, n);
  }

  getPrIssues(threadTs: string): number[] {
    return (this.db.query(`SELECT issue_number FROM pr_issues WHERE thread_ts=?`).all(threadTs) as any[])
      .map((r) => r.issue_number);
  }
}
