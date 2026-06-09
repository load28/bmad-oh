import { test, expect } from "bun:test";
import { computePins } from "./flows";

test("대상 문서들의 현재 HEAD SHA로 핀을 만든다", async () => {
  const headFn = async () => "deadbeef".padEnd(40, "0");
  const pins = await computePins(["product/planning/prd.md", "product/planning/ux.md"], headFn);
  expect(pins).toEqual([
    { docPath: "product/planning/prd.md", pinnedSha: "deadbeef".padEnd(40, "0") },
    { docPath: "product/planning/ux.md", pinnedSha: "deadbeef".padEnd(40, "0") },
  ]);
});
