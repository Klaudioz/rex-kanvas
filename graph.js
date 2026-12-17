#!/usr/bin/env node
// The board's dependency graph as a picture, in its own Rex pane. panel.js opens it
// with `node graph.js --board NAME`. It draws the board as Mermaid, renders that with
// the Mermaid CLI (mmdc) and shows the image with the Kitty graphics protocol, which
// Rex supports. It draws again when the board changes or the pane is resized.
"use strict";
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { stateOf } = require("./panel.js");
const { toMermaid } = require("./mermaid.js");

const KANVAS = (process.env.REX_KANVAS_URL || "http://127.0.0.1:18765").replace(/\/+$/, "");
const MMDC = process.env.REX_KANVAS_MMDC || "mmdc";
const POLL = 3000;
const ESC = "\x1b[";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "rex-kanvas-"));
let name = null, etag = null, message = "Loading…", busy = false, source = "";
// The board drawn both ways: left to right suits tall panes, top to bottom wide ones.
let pngs = [];

// A browser for mmdc: REX_KANVAS_BROWSER, else the newest headless shell that
// Puppeteer downloaded, else Chrome. Without one, mmdc looks for its own.
function browser() {
  if (process.env.REX_KANVAS_BROWSER) return process.env.REX_KANVAS_BROWSER;
  for (const kind of ["chrome-headless-shell", "chrome"]) {
    const dir = path.join(os.homedir(), ".cache", "puppeteer", kind);
    try {
      for (const version of fs.readdirSync(dir).sort().reverse()) {
        const inner = path.join(dir, version);
        for (const sub of fs.readdirSync(inner)) {
          const bin = path.join(inner, sub, kind === "chrome" ? "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" : kind);
          if (fs.existsSync(bin)) return bin;
        }
      }
    } catch {}
  }
  const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return fs.existsSync(chrome) ? chrome : null;
}

function render(text, way) {
  return new Promise((resolve) => {
    const input = path.join(work, `${way}.mmd`), output = path.join(work, `${way}.png`), config = path.join(work, "puppeteer.json");
    fs.writeFileSync(input, text.replace(/^flowchart \w+/, `flowchart ${way}`));
    const bin = browser();
    fs.writeFileSync(config, JSON.stringify(bin ? { executablePath: bin } : {}));
    execFile(MMDC, ["-i", input, "-o", output, "-t", "dark", "-b", "transparent", "-s", "2", "-p", config], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err) return resolve({ error: err.code === "ENOENT" ? "The Mermaid CLI (mmdc) isn't installed: npm install -g @mermaid-js/mermaid-cli" : (String(stderr).split("\n").find((l) => /Error/.test(l)) || err.message).trim() });
      resolve({ png: fs.readFileSync(output) });
    });
  });
}

// Width and height of a PNG, from its IHDR chunk.
const pngSize = (data) => ({ width: data.readUInt32BE(16), height: data.readUInt32BE(20) });

// The cells a picture fills when it is as large as the pane allows, keeping its shape.
// Cells are about twice as tall as they are wide, so a square picture takes half as
// many rows as columns.
function fitted(size, cols, rows) {
  const needRows = Math.ceil((size.height / size.width) * cols * 0.5);
  if (needRows <= rows) return { key: `c=${cols}`, cells: cols * needRows };
  const needCols = Math.floor((size.width / size.height) * rows * 2);
  return { key: `r=${rows}`, cells: needCols * rows };
}

// Of the pictures, the one that comes out largest in the pane.
function choose(pictures, cols, rows) {
  let best = null;
  for (const png of pictures) {
    const fit = fitted(pngSize(png), cols, rows);
    if (!best || fit.cells > best.fit.cells) best = { png, fit };
  }
  return best;
}

// Show the board as large as fits.
function show() {
  const cols = process.stdout.columns || 80, rows = (process.stdout.rows || 24) - 2;
  process.stdout.write(`\x1b_Ga=d,d=A,q=2\x1b\\${ESC}H${ESC}2J`);
  process.stdout.write(`\x1b[1m${name || "rex-kanvas"}\x1b[0m\x1b[90m  dependencies · r redraw · q close\x1b[0m\r\n`);
  const best = choose(pngs, cols, rows);
  if (!best) return process.stdout.write(`\r\n${message}\r\n`);
  const size = best.fit.key;
  const data = best.png.toString("base64");
  for (let i = 0; i < data.length; i += 4096) {
    const more = i + 4096 < data.length ? 1 : 0;
    process.stdout.write(i === 0 ? `\x1b_Ga=T,f=100,${size},q=2,m=${more};${data.slice(i, i + 4096)}\x1b\\` : `\x1b_Gm=${more};${data.slice(i, i + 4096)}\x1b\\`);
  }
}

async function refresh(force = false) {
  if (busy) return;
  busy = true;
  try {
    const r = await fetch(`${KANVAS}/${encodeURIComponent(name)}/api/board`, { headers: etag && !force ? { "If-None-Match": etag } : {}, signal: AbortSignal.timeout(5000) });
    if (r.status !== 304) {
      if (!r.ok) throw new Error(`Kanvas answered ${r.status}`);
      etag = r.headers.get("etag");
      const text = toMermaid(await r.json(), stateOf);
      if (text !== source || force) {
        source = text;
        const done = await Promise.all([render(text, "TB"), render(text, "LR")]);
        const failed = done.find((d) => d.error);
        pngs = done.filter((d) => d.png).map((d) => d.png);
        if (!pngs.length) message = failed.error;
        show();
      }
    }
  } catch (e) {
    pngs = [];
    message = `Can't reach Kanvas at ${KANVAS}: ${e.cause?.code || e.message}`;
    show();
  } finally {
    busy = false;
  }
}

function quit() {
  process.stdout.write(`\x1b_Ga=d,d=A,q=2\x1b\\${ESC}?25h${ESC}?1049l`);
  fs.rmSync(work, { recursive: true, force: true });
  process.exit(0);
}

function main() {
  const argv = process.argv.slice(2);
  name = argv[argv.indexOf("--board") + 1] || null;
  if (!name || argv.indexOf("--board") < 0) { console.error("usage: graph.js --board NAME"); process.exit(2); }
  process.stdout.write(`${ESC}?1049h${ESC}?25l`);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.on("data", (d) => {
    const key = d.toString();
    if (key === "q" || key === "\x03") quit();
    if (key === "r") refresh(true);
  });
  process.stdout.on("resize", show);
  process.on("SIGTERM", quit);
  show();
  refresh();
  setInterval(refresh, POLL);
}

if (require.main === module) main();
module.exports = { pngSize, browser, fitted, choose };
