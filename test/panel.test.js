"use strict";
const test = require("node:test");
const assert = require("node:assert");
const P = require("../panel.js");

const strip = (s) => s.replace(/\x1b\]8;;[^\x1b]*\x1b\\/g, "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

test("the Kanvas address comes from --url, then the environment, then the default", () => {
  assert.equal(P.kanvasUrl(["--url", "http://box.ts.net:8765/", "--cwd", "/x"], {}), "http://box.ts.net:8765");
  assert.equal(P.kanvasUrl([], { REX_KANVAS_URL: "http://a:1" }), "http://a:1");
  assert.equal(P.kanvasUrl([], {}), "http://127.0.0.1:18765");
});

test("repository names come from any remote form", () => {
  assert.equal(P.repoName("git@github.com:me/shop.git"), "shop");
  assert.equal(P.repoName("https://github.com/Klaudioz/t3-kanvas"), "t3-kanvas");
  assert.equal(P.repoName(""), null);
});

test("the board is found by its file, then the repository, then the folder", () => {
  const boards = [{ name: "shop" }, { name: "t3-kanvas", path: "/p/kv/kanvas.json" }, { name: "store" }];
  assert.equal(P.pickBoard(boards, "/p/kv", "git@github.com:me/other.git").name, "t3-kanvas");
  assert.equal(P.pickBoard(boards, "/x/store", "git@github.com:me/Shop.git").name, "shop");
  assert.equal(P.pickBoard(boards, "/x/store", "").name, "store");
  assert.equal(P.pickBoard(boards, "/x/none", ""), null);
});

const board = {
  title: "demo",
  groups: [{ id: "QA", name: "Quality" }, { id: "UI", name: "UI" }],
  tasks: [
    { id: "QA-01", title: "Done one", state: "done", group: "QA" },
    { id: "QA-02", title: "Needs a decision", state: "review", group: "QA", notes: [{ text: "Needs you: only you may approve config.yaml" }] },
    { id: "QA-03", title: "Working", state: "doing", group: "QA", notes: [{ text: "T3 x started. [Open in T3](http://127.0.0.1:13773/env/t)" }, { text: "Checks passed. [View on GitHub](https://github.com/me/r/commit/1)" }] },
    { id: "QA-04", title: "Waits", state: "todo", group: "QA", deps: ["QA-03"] },
    { id: "UI-01", title: "Asked", state: "doing", group: "UI", notes: [{ text: "Question: which color?" }] },
    { id: "G-01", title: "Set aside", state: "proposed", notes: [{ text: "Set aside: the checks failed. Approve it to try again." }] },
  ],
};

test("what needs you comes first, then what runs, then each group", () => {
  const s = P.sections(board);
  assert.deepEqual(s.map((x) => x.title), ["Needs you", "Working now", "Quality", "UI", "Ungrouped"]);
  assert.deepEqual(s[0].rows.map((r) => [r.id, r.state]), [["QA-02", "review"], ["UI-01", "ask"], ["G-01", "aside"]]);
  assert.deepEqual(s[1].rows.map((r) => r.id), ["QA-03"]);
  assert.equal(s.find((x) => x.title === "Quality").rows.find((r) => r.id === "QA-04").state, "blocked");
  assert.equal(s.find((x) => x.title === "Quality").done, 1);
});

test("tasks that wait show what they wait for", () => {
  const lines = P.layout({ board, name: "demo" }, 60).map(([t]) => strip(t));
  const at = lines.findIndex((l) => l.includes("QA-04"));
  assert.match(lines[at + 1], /← QA-03 Working/);
  assert.ok(!lines.some((l) => l.includes("Set aside: Set aside")));
});

test("the reason a task needs you is shown in full, on a few lines", () => {
  const long = { title: "d", groups: [], tasks: [{ id: "A-01", title: "x", state: "proposed",
    notes: [{ text: "Set aside: Still not approved after 3 attempts. The reviewer says the retries can hang forever after a crash. Approve it to try again." }] }] };
  const lines = P.layout({ board: long, name: "d" }, 30).map(([t]) => strip(t));
  const at = lines.findIndex((l) => l.includes("A-01"));
  const below = lines.slice(at + 1, at + 7).join(" ");
  assert.match(below, /after a crash/);
  assert.match(below, /Approve in Kanvas to retry/);
  assert.doesNotMatch(below, /Approve it to try again/);
});

test("the T3 link is the newest link that is not GitHub", () => {
  assert.equal(P.t3Link(board.tasks[2]), "http://127.0.0.1:13773/env/t");
  assert.equal(P.t3Link(board.tasks[0]), null);
});

test("a task listed twice is selected on one line only", () => {
  const lines = P.layout({ board, name: "demo", selected: "1:QA-03" }, 60);
  const keys = lines.map(([, k]) => k).filter(Boolean);
  assert.equal(keys.filter((k) => P.taskId(k) === "QA-03").length, 2);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(lines.filter(([t]) => t.includes("\x1b[7m")).length, 1);
  assert.equal(P.taskId("1:QA-03"), "QA-03");
});

test("the mark of a task in progress turns", () => {
  const marks = [0, 1, 2].map((frame) => strip(P.layout({ board, name: "demo", frame }, 60).find(([t]) => strip(t).includes("QA-03"))[0])[0]);
  assert.deepEqual(marks, P.SPINNER.slice(0, 3));
  const todo = strip(P.layout({ board, name: "demo", frame: 1 }, 60).find(([t]) => strip(t).includes("QA-04"))[0]);
  assert.equal(todo[0], "⊘");
});

test("every line fits the panel, however narrow", () => {
  for (const cols of [12, 30, 80]) {
    const lines = P.layout({ board, name: "demo", selected: "1:QA-03" }, cols);
    for (const [text] of lines) assert.ok([...strip(text)].length <= cols, `${cols}: ${strip(text)}`);
  }
  const err = P.layout({ error: "Can't reach Kanvas at http://x: ECONNREFUSED" }, 20);
  assert.ok(err.every(([t]) => [...strip(t)].length <= 20));
});
