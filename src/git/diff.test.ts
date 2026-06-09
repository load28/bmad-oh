import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $ } from "bun";
import { diffSince } from "./diff";

async function repoWithTwoVersions() {
  const dir = mkdtempSync(join(tmpdir(), "diff-"));
  await $`git -C ${dir} init -q`;
  await $`git -C ${dir} config user.email t@t.t`;
  await $`git -C ${dir} config user.name t`;
  writeFileSync(join(dir, "prd.md"), "v1\n");
  await $`git -C ${dir} add -A`; await $`git -C ${dir} commit -qm v1`;
  const sha1 = (await $`git -C ${dir} rev-parse HEAD`.text()).trim();
  writeFileSync(join(dir, "prd.md"), "v2 changed\n");
  await $`git -C ${dir} add -A`; await $`git -C ${dir} commit -qm v2`;
  return { dir, sha1 };
}

test("핀 이후 문서가 바뀌면 diff가 비어있지 않다", async () => {
  const { dir, sha1 } = await repoWithTwoVersions();
  const d = await diffSince(dir, sha1, ["prd.md"]);
  expect(d.changed).toBe(true);
  expect(d.patch).toContain("v2 changed");
});

test("핀이 HEAD와 같으면 diff는 비어있다", async () => {
  const { dir } = await repoWithTwoVersions();
  const head = (await $`git -C ${dir} rev-parse HEAD`.text()).trim();
  const d = await diffSince(dir, head, ["prd.md"]);
  expect(d.changed).toBe(false);
  expect(d.patch).toBe("");
});
