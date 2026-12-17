#!/usr/bin/env node
// The Kanvas board of the project you're in, in a side pane of Rex. It reads the
// board from a running Kanvas (`kanvas serve`), follows the last focused pane of its
// own tab, and puts what needs you first. It only shows the board: Kanvas itself
// approves, reviews and marks tasks done.
//
// rex-kanvas.lua starts it as `node panel.js --target BLOCK --cwd DIR`.
// REX_KANVAS_URL is the Kanvas address, http://127.0.0.1:18765 by default.
"use strict";
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REX = process.env.REX_KANVAS_REX || "rex";
const SELF = process.env.REX_BLOCK || null;
const KANVAS = (process.env.REX_KANVAS_URL || "http://127.0.0.1:18765").replace(/\/+$/, "");
const POLL = 3000;
// The mark of a task in progress turns, a frame every SPIN ms, while one is shown.
const SPIN = 150;
const SPINNER = ["◐", "◓", "◑", "◒"];

// ── Board ───────────────────────────────────────────────────────────────────

const LABEL = { proposed: "Proposed", blocked: "Blocked", todo: "To do", doing: "Doing", review: "Review", done: "Done", ask: "Question", aside: "Set aside" };
const MARK = { proposed: "◌", blocked: "⊘", todo: "○", doing: "●", review: "◆", done: "✓", ask: "?", aside: "↩" };

// The repository name of a git remote URL: "shop" for git@github.com:me/shop.git.
function repoName(url) {
  const m = /[/:]([^/:]+?)(?:\.git)?\/?$/.exec((url || "").trim());
  return m ? m[1] : null;
}

// The board for a project: the one whose file is in the project, else the one named
// like its repository or its folder. Names are compared without case.
function pickBoard(boards, root, remote) {
  if (!root) return null;
  const inside = boards.find((b) => typeof b.path === "string" && path.dirname(b.path) === root);
  if (inside) return inside;
  const names = [repoName(remote), path.basename(root)].filter(Boolean).map((n) => n.toLowerCase());
  for (const name of names) {
    const found = boards.find((b) => b.name.toLowerCase() === name);
    if (found) return found;
  }
  return null;
}

const lastNote = (t) => (t.notes || [])[(t.notes || []).length - 1] || null;

// Where a task stands, as the panel shows it.
function stateOf(task, byId) {
  const note = lastNote(task);
  if (task.state === "doing" && note && /^Question:/.test(note.text || "")) return "ask";
  if (task.state === "proposed" && note && /^Set aside:/.test(note.text || "")) return "aside";
  if (task.state === "todo" && (task.deps || []).some((d) => byId.get(String(d).toUpperCase())?.state !== "done")) return "blocked";
  return task.state || "todo";
}

// The newest link to T3 in a task's notes, if any.
function t3Link(task) {
  const links = [];
  for (const n of task.notes || []) for (const m of (n.text || "").matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)) links.push(m[1]);
  return links.filter((u) => !/github\.com/.test(u)).pop() || null;
}

// The board as sections of rows: what needs you, what runs, then each group.
function sections(board) {
  const tasks = board.tasks || [];
  const byId = new Map(tasks.map((t) => [String(t.id).toUpperCase(), t]));
  const waiting = (t) => (t.deps || []).map((d) => byId.get(String(d).toUpperCase())).filter((d) => d && d.state !== "done");
  const rows = tasks.map((t) => ({ id: t.id, title: t.title || "", group: t.group || null, state: stateOf(t, byId), t3: t3Link(t), why: lastNote(t)?.text || "", waits: waiting(t).map((d) => ({ id: d.id, title: d.title || "" })) }));
  const out = [];
  const needs = rows.filter((r) => ["review", "ask", "aside"].includes(r.state));
  if (needs.length) out.push({ title: "Needs you", rows: needs, why: true });
  const running = rows.filter((r) => r.state === "doing");
  if (running.length) out.push({ title: "Working now", rows: running });
  const order = { doing: 0, ask: 0, review: 1, todo: 2, blocked: 3, proposed: 4, aside: 4, done: 5 };
  const groups = [...(board.groups || []).map((g) => ({ id: g.id, name: g.name })), { id: null, name: "Ungrouped" }];
  for (const g of groups) {
    const mine = rows.filter((r) => r.group === g.id || (g.id === null && !groups.some((x) => x.id && x.id === r.group)));
    if (!mine.length) continue;
    const open = mine.filter((r) => r.state !== "done").sort((a, b) => order[a.state] - order[b.state]);
    out.push({ title: g.name, rows: open, done: mine.length - open.length, total: mine.length });
  }
  return out;
}

function counts(board) {
  const byId = new Map((board.tasks || []).map((t) => [String(t.id).toUpperCase(), t]));
  const c = {};
  for (const t of board.tasks || []) { const s = stateOf(t, byId); c[s] = (c[s] || 0) + 1; }
  return c;
}

// ── Terminal ────────────────────────────────────────────────────────────────

const ESC = "\x1b[";
const sgr = (code) => (text) => `${ESC}${code}m${text}${ESC}0m`;
const bold = sgr("1"), dim = sgr("90"), invert = sgr("7");
const COLOR = { proposed: sgr("35"), blocked: sgr("90"), todo: sgr("36"), doing: sgr("33"), review: sgr("95"), done: sgr("32"), ask: sgr("91"), aside: sgr("91") };
const link = (u, text) => (u && /^https?:\/\/[^\x00-\x1f]+$/.test(u) ? `\x1b]8;;${u}\x1b\\${text}\x1b]8;;\x1b\\` : text);
const width = (s) => [...s].length;
function fit(text, max) {
  const chars = [...String(text).replace(/[\x00-\x1f]/g, " ")];
  return max <= 0 ? "" : chars.length <= max ? chars.join("") : chars.slice(0, Math.max(0, max - 1)).join("") + "…";
}

// The panel's lines for a width. Each line is [text, key or null]: a task can be listed
// twice, under Working now and in its group, so a key names one line of it.
function layout(state, cols) {
  const lines = [];
  const add = (text, id = null) => lines.push([text, id]);
  if (state.error) { add(bold("Kanvas")); add(""); for (const part of wrapText(state.error, cols)) add(dim(part)); return lines; }
  if (!state.board) { add(dim("Loading…")); return lines; }
  const b = state.board, c = counts(b);
  add(bold(fit(b.title || state.name, cols)));
  add(dim(fit(["doing", "review", "todo", "blocked", "proposed", "done"].filter((s) => c[s]).map((s) => `${MARK[s]} ${c[s]}`).join("  "), cols)));
  sections(b).forEach((sec, at) => {
    const head = sec.total ? `${sec.title} ${sec.done}/${sec.total}` : sec.title;
    if (!sec.rows.length) return add(COLOR.done(fit(`✓ ${head}`, cols)));
    add("");
    add(bold(fit(head, cols)));
    for (const r of sec.rows) {
      const key = `${at}:${r.id}`;
      const spin = r.state === "doing" ? SPINNER[(state.frame || 0) % SPINNER.length] : MARK[r.state];
      const mark = COLOR[r.state](spin);
      const id = fit(r.id, 7).padEnd(7);
      const text = `${id} ${fit(r.title, cols - 10)}`;
      const shown = key === state.selected ? invert(text) : text;
      add(`${mark} ${link(`${KANVAS}/${state.name}/#${r.id}`, shown)}`, key);
      if (sec.why) add(dim(`  ${fit(r.why.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"), cols - 2)}`));
      else if (["todo", "blocked", "proposed"].includes(r.state)) {
        for (const d of r.waits.slice(0, 2)) add(dim(`    ← ${fit(`${d.id} ${d.title}`, cols - 6)}`));
        if (r.waits.length > 2) add(dim(`    ← ${r.waits.length - 2} more`));
      }
    }
  });
  add("");
  add(dim(fit(cols >= 50 ? "↑↓ select · ⏎ open · t T3 · o board · g graph · q quit" : "⏎ open · t T3 · o board · g graph", cols)));
  return lines;
}

function wrapText(text, cols) {
  const out = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      if (width(line) + width(word) + 1 > cols && line) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

// ── Rex and the network ─────────────────────────────────────────────────────

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => execFile(cmd, args, { timeout: 10000, ...opts }, (err, stdout, stderr) =>
    resolve({ code: err ? (typeof err.code === "number" ? err.code : -1) : 0, stdout: String(stdout), stderr: String(stderr) })));
}

let session = null;
async function rexApi(method, args = {}) {
  if (!SELF) return null;
  if (!session) {
    const r = await run(REX, ["api", "call", "-s", SELF, "session.view", "{}"]);
    try { session = JSON.parse(r.stdout).session_id; } catch { return null; }
  }
  const r = await run(REX, ["api", "call", "-s", session, method, JSON.stringify({ session_id: session, ...args })]);
  try { return r.code === 0 ? JSON.parse(r.stdout) : null; } catch { return null; }
}

const blocksOf = (w) => (w?.layers ?? []).flatMap((l) => l.blocks ?? []);
let target = null, cwd = process.cwd();

// Follow the focused pane of our own tab; when we have focus, keep the last one.
async function locate() {
  const view = await rexApi("session.view");
  const me = (view?.windows ?? []).find((w) => blocksOf(w).some((b) => b.block_id === SELF));
  if (!me) return;
  const blocks = blocksOf(me);
  if (me.focused_block_id && me.focused_block_id !== SELF && blocks.some((b) => b.block_id === me.focused_block_id)) target = me.focused_block_id;
  if (!target) return;
  const proc = await rexApi("block.method", { block_id: target, method: "process", args: {} });
  const dir = proc?.foreground?.cwd ?? proc?.child?.cwd;
  if (dir) cwd = dir;
}

async function project(dir) {
  const top = await run("git", ["rev-parse", "--show-toplevel"], { cwd: dir });
  const root = top.code === 0 ? top.stdout.trim() : dir;
  const remote = await run("git", ["remote", "get-url", "origin"], { cwd: root });
  return { root, remote: remote.code === 0 ? remote.stdout.trim() : "" };
}

async function getJson(url, etag) {
  const r = await fetch(url, { headers: etag ? { "If-None-Match": etag } : {}, signal: AbortSignal.timeout(5000) });
  if (r.status === 304) return { same: true };
  if (!r.ok) throw new Error(`Kanvas answered ${r.status}`);
  return { data: await r.json(), etag: r.headers.get("etag") };
}

function openUrl(url) {
  const child = spawn(REX, ["open", url], { stdio: "ignore", detached: true });
  child.on("error", () => spawn("open", [url], { stdio: "ignore", detached: true }).on("error", () => {}));
  child.unref();
}

// ── Panel ───────────────────────────────────────────────────────────────────

const state = { board: null, name: null, etag: null, error: null, selected: null, scroll: 0 };

async function refresh() {
  try {
    await locate();
    const { root, remote } = await project(cwd);
    const { data } = await getJson(`${KANVAS}/api/boards`);
    const board = pickBoard(data.boards || [], root, remote);
    if (!board) {
      state.board = null;
      state.error = `No Kanvas board for ${path.basename(root)}. Open boards: ${(data.boards || []).map((b) => b.name).join(", ") || "none"}.`;
      return draw();
    }
    if (board.name !== state.name) Object.assign(state, { name: board.name, etag: null, selected: null, scroll: 0 });
    const got = await getJson(`${KANVAS}/${encodeURIComponent(board.name)}/api/board`, state.etag);
    if (!got.same) Object.assign(state, { board: got.data, etag: got.etag });
    state.error = null;
  } catch (e) {
    state.error = `Can't reach Kanvas at ${KANVAS}: ${e.cause?.code || e.message}`;
  }
  draw();
}

function selectable() {
  return layout(state, process.stdout.columns || 40).map(([, key]) => key).filter(Boolean);
}

// The task of a selected line.
const taskId = (key) => (key ? key.slice(key.indexOf(":") + 1) : null);

function draw() {
  const cols = Math.max(10, (process.stdout.columns || 40) - 1), rows = process.stdout.rows || 24;
  const lines = layout(state, cols);
  const at = lines.findIndex(([, key]) => key && key === state.selected);
  if (at >= 0 && at < state.scroll) state.scroll = at;
  if (at >= rows) state.scroll = Math.max(state.scroll, at - rows + 2);
  state.scroll = Math.min(state.scroll, Math.max(0, lines.length - rows));
  const shown = lines.slice(state.scroll, state.scroll + rows).map(([t]) => t);
  process.stdout.write(`${ESC}H${shown.map((l) => `${l}${ESC}K`).join("\r\n")}${ESC}J`);
}

function onKey(key) {
  const ids = selectable();
  const i = ids.indexOf(state.selected);
  if (key === "q" || key === "\x03") return quit();
  if (key === "\x1b[A" || key === "k") state.selected = ids[Math.max(0, i - 1)] ?? ids[0];
  else if (key === "\x1b[B" || key === "j") state.selected = ids[Math.min(ids.length - 1, i + 1)] ?? ids[0];
  else if (key === "\r" && state.selected) openUrl(`${KANVAS}/${state.name}/#${taskId(state.selected)}`);
  else if (key === "o" && state.name) openUrl(`${KANVAS}/${state.name}/`);
  else if (key === "t" && state.selected) {
    const task = (state.board?.tasks || []).find((x) => x.id === taskId(state.selected));
    const url = task && t3Link(task);
    if (url) openUrl(url);
  } else if (key === "g" && state.name) { toggleGraph(); }
  else if (key === "r") { state.etag = null; return refresh(); }
  draw();
}

const GRAPH = "rex-kanvas-graph";

// Open the dependency graph in a wide pane below the pane the panel follows, or close it.
async function toggleGraph() {
  const view = await rexApi("session.view");
  const me = (view?.windows ?? []).find((w) => blocksOf(w).some((b) => b.block_id === SELF));
  if (!me) return;
  const open = blocksOf(me).filter((b) => b.label === GRAPH);
  if (open.length) {
    for (const b of open) await rexApi("block.close", { block_id: b.block_id });
    return;
  }
  const anchor = target && blocksOf(me).some((b) => b.block_id === target) ? target : SELF;
  await rexApi("session.new_split", {
    anchor_id: anchor, direction: "vertical", side: "after", ratio: 0.45, focus: false,
    layout: { block: { flavor: "com.superlogical.terminal.shell", label: GRAPH,
      options: { command: [process.execPath, path.join(__dirname, "graph.js"), "--board", state.name], cwd } } },
  });
}

function quit() {
  process.stdout.write(`${ESC}?25h${ESC}?1049l`);
  process.exit(0);
}

function main() {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length - 1; i++) {
    if (argv[i] === "--target") target = argv[++i];
    else if (argv[i] === "--cwd") cwd = argv[++i];
  }
  process.stdout.write(`${ESC}?1049h${ESC}?25l`);
  process.on("exit", () => process.stdout.write(`${ESC}?25h${ESC}?1049l`));
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.on("data", (d) => onKey(d.toString()));
  process.stdout.on("resize", draw);
  draw();
  refresh();
  setInterval(refresh, POLL);
  setInterval(() => {
    if (!(state.board?.tasks || []).some((t) => t.state === "doing")) return;
    state.frame = (state.frame || 0) + 1;
    draw();
  }, SPIN);
}

if (require.main === module) main();
module.exports = { repoName, pickBoard, stateOf, sections, layout, t3Link, taskId, SPINNER, KANVAS };
