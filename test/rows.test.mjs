import { test } from "node:test";
import assert from "node:assert/strict";
import { keepRowFocus } from "../src/ui/rows.mjs";

const list = (doc, ...rows) => rows.map(([act, data]) => {
  const row = { dataset: { act }, data, querySelector: () => ({ lastChild: { data } }), focus: () => { doc.activeElement = row; } };
  return row;
});

test("the focus stays with its question when the rows around it change", () => {
  for (const [after, on, why] of [
    [[["pick", "A viewer asks"], ["swap", "One"], ["swap", "Two"]], "One", "a row came in front"],
    [[["swap", "Two"], ["swap", "One"]], "One", "the order changed"],
    [[["swap", "New"], ["swap", "Two"]], "New", "its question left: the row in its place"],
    [[["back", "One"]], "One", "the same words, another act: only the place counts"],
    [[], "Asked", "no rows left"],
  ]) {
    const doc = {};
    const box = { children: list(doc, ["swap", "One"], ["swap", "Two"]) };
    const [asked] = list(doc, ["", "Asked"]);
    box.children[0].focus();
    const refocus = keepRowFocus(box, asked, doc);
    box.children = list(doc, ...after);
    refocus();
    assert.equal(doc.activeElement.data, on, why);
  }
});

test("the last row goes to the new last row, and a focus elsewhere is left alone", () => {
  const doc = {};
  const box = { children: list(doc, ["swap", "One"], ["swap", "Two"]) };
  box.children[1].focus();
  let refocus = keepRowFocus(box, null, doc);
  box.children = list(doc, ["swap", "Three"]);
  refocus();
  assert.equal(doc.activeElement.data, "Three");
  doc.activeElement = "elsewhere";
  refocus = keepRowFocus(box, null, doc);
  refocus();
  assert.equal(doc.activeElement, "elsewhere");
});
