import { test, expect } from "bun:test";
import { openDb, SessionStore } from "./db";

function store() { return new SessionStore(openDb(":memory:")); }

test("thread 세션 저장·조회 라운드트립", () => {
  const s = store();
  s.upsertThread({ threadTs: "t1", sessionId: "sess1", worktreePath: "/w", flow: "pr", baseSha: "abc" });
  const got = s.getThread("t1");
  expect(got?.sessionId).toBe("sess1");
  expect(got?.flow).toBe("pr");
});

test("upsertThread는 sessionId만 갱신할 수 있다", () => {
  const s = store();
  s.upsertThread({ threadTs: "t1", sessionId: null, worktreePath: "/w", flow: "pr", baseSha: "abc" });
  s.upsertThread({ threadTs: "t1", sessionId: "sess2", worktreePath: "/w", flow: "pr", baseSha: "abc" });
  expect(s.getThread("t1")?.sessionId).toBe("sess2");
});

test("이슈 핀 저장·조회", () => {
  const s = store();
  s.setIssuePins(7, [{ docPath: "a.md", pinnedSha: "sha1" }, { docPath: "b.md", pinnedSha: "sha2" }]);
  const pins = s.getIssuePins(7);
  expect(pins).toEqual([{ docPath: "a.md", pinnedSha: "sha1" }, { docPath: "b.md", pinnedSha: "sha2" }]);
});

test("PR 묶음 이슈 저장·조회", () => {
  const s = store();
  s.setPrIssues("t1", [7, 9]);
  expect(s.getPrIssues("t1").sort()).toEqual([7, 9]);
});
