import assert from "node:assert/strict";
import test from "node:test";
import { fileLinkReferences, fileLinkSource, fileLinkPreview } from "../src/workspace-file-links.ts";

const id = "71dba553-a3bd-4813-a408-db7c5183105a", source = { historyIndex: 7, digest: "b".repeat(64) };
test("saved file links accept only a closed source anchored to that exact history row", () => {
  assert.deepEqual(fileLinkSource(source, 7), source);
  assert.equal(fileLinkSource(source, 6), undefined);
  assert.equal(fileLinkSource({ ...source, path: "/fixture" }, 7), undefined);
  assert.equal(fileLinkSource({ ...source, digest: "x".repeat(64) }, 7), undefined);
});
test("UTF-16 reference spans admit only bounded disjoint absolute file candidates", () => {
  const text = "🙂 See /fixture/approved.md:2 and /fixture/other.md:3.";
  const start = text.indexOf("/"), end = text.indexOf(" and");
  const ref = { start, end, referenceId: id }, wrap = row => ({ references: [row] });
  assert.deepEqual(fileLinkReferences(wrap(ref), text), [ref]);
  for (const row of [{ ...ref, end: end + 1 }, { ...ref, start: start + 1 }, { ...ref, path: "/other" },
    { ...ref, referenceId: "file:///untrusted" }, { ...ref, end: 1000 }]) {
    assert.deepEqual(fileLinkReferences(wrap(row), text), []);
  }
  assert.deepEqual(fileLinkReferences({ references: [ref, ref] }, text), []);
  assert.deepEqual(fileLinkReferences(wrap(ref), text + " ".repeat(65_536)), []);
});
test("the text-only viewer enforces byte and row bounds before accepting native output", () => {
  const result = { firstLine: 2, text: "<img src=\"https://invalid.example\">" };
  assert.deepEqual(fileLinkPreview(result), result);
  assert.equal(fileLinkPreview({ ...result, path: "/fixture" }), null);
  assert.equal(fileLinkPreview({ ...result, text: "測".repeat(22_000) }), null);
  assert.equal(fileLinkPreview({ ...result, text: "a\n".repeat(202) }), null);
  assert.equal(fileLinkPreview({ ...result, firstLine: 0 }), null);
});
