"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { toMermaid, label } = require("../mermaid.js");
const { stateOf } = require("../panel.js");
const { pngSize, fitted, choose } = require("../graph.js");

const board = {
  groups: [{ id: "QA", name: "Quality" }],
  tasks: [
    { id: "QA-01", title: "Unit tests", state: "done", group: "QA" },
    { id: "QA-02", title: 'Fix "quotes" <and> [brackets] | pipes', state: "todo", group: "QA", deps: ["QA-01", "QA-03"] },
    { id: "QA-03", title: "Doing it", state: "doing", group: "QA" },
    { id: "G-01", title: "Loose", state: "proposed", deps: ["NOPE-1"] },
  ],
};

test("groups become boxes, states become classes, dependencies become arrows", () => {
  const m = toMermaid(board, stateOf);
  assert.match(m, /^flowchart LR\n/);
  assert.match(m, /subgraph g_QA\["Quality"\]/);
  assert.match(m, /subgraph g_none\["Ungrouped"\]/);
  assert.match(m, /n_QA_01\[.*\]:::done/);
  assert.match(m, /n_QA_02\[.*\]:::blocked/);
  assert.match(m, /n_QA_03\[.*\]:::doing/);
  assert.match(m, /n_QA_01 --> n_QA_02/);
  assert.match(m, /n_QA_03 --> n_QA_02/);
  assert.doesNotMatch(m, /NOPE/);
});

test("labels cannot break the diagram", () => {
  const l = label('Fix "quotes" <and> [brackets] | pipes & more text that goes on and on and on', 20);
  assert.doesNotMatch(l.replace(/<br\/>/g, ""), /["<>[\]|]/);
  assert.ok(l.split("<br/>").length <= 3);
});

test("PNG sizes are read from the header", () => {
  const png = Buffer.alloc(24);
  png.writeUInt32BE(720, 16);
  png.writeUInt32BE(128, 20);
  assert.deepEqual(pngSize(png), { width: 720, height: 128 });
});

const fakePng = (width, height) => {
  const png = Buffer.alloc(24);
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return png;
};

test("the layout that comes out largest in the pane is shown", () => {
  const wide = fakePng(1600, 1200), tall = fakePng(1600, 2000);
  assert.equal(choose([wide, tall], 120, 30).png, wide);
  assert.equal(choose([wide, tall], 40, 60).png, tall);
  assert.deepEqual(fitted({ width: 100, height: 100 }, 80, 60), { key: "c=80", cells: 3200 });
  assert.equal(fitted({ width: 100, height: 100 }, 80, 20).key, "r=20");
});
