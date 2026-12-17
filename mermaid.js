// The board as a Mermaid flowchart: each group a box, each task a node colored by
// its state, and an arrow from each dependency to the task that waits for it.
"use strict";

const CLASSES = {
  done: "fill:#14532d,stroke:#22c55e,color:#dcfce7",
  doing: "fill:#78350f,stroke:#f59e0b,color:#fef3c7,stroke-width:3px",
  review: "fill:#701a75,stroke:#e879f9,color:#fae8ff,stroke-width:3px",
  ask: "fill:#7f1d1d,stroke:#f87171,color:#fee2e2,stroke-width:3px",
  aside: "fill:#7f1d1d,stroke:#f87171,color:#fee2e2,stroke-dasharray:4 3",
  todo: "fill:#0c4a6e,stroke:#38bdf8,color:#e0f2fe",
  blocked: "fill:#1f2937,stroke:#6b7280,color:#9ca3af,stroke-dasharray:4 3",
  proposed: "fill:#2e1065,stroke:#a78bfa,color:#ede9fe,stroke-dasharray:4 3",
};

// A Mermaid node or subgraph ID: letters, digits and underscores only.
const nodeId = (prefix, id) => `${prefix}_${String(id).replace(/[^A-Za-z0-9]/g, "_")}`;

// Text inside a quoted Mermaid label, broken into lines of about `width`.
function label(text, width = 26) {
  const safe = String(text).replace(/[\x00-\x1f]/g, " ").replace(/&/g, "#amp;").replace(/"/g, "#quot;")
    .replace(/</g, "#lt;").replace(/>/g, "#gt;").replace(/[[\]{}|`]/g, " ");
  const lines = [];
  let line = "";
  for (const word of safe.split(/\s+/).filter(Boolean)) {
    if (line && line.length + word.length + 1 > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3).join("<br/>") + (lines.length > 3 ? "…" : "");
}

// `stateOf` is the panel's: it tells doing, review, questions and set-aside tasks apart.
function toMermaid(board, stateOf) {
  const tasks = board.tasks || [];
  const byId = new Map(tasks.map((t) => [String(t.id).toUpperCase(), t]));
  const out = ["flowchart LR"];
  for (const [name, style] of Object.entries(CLASSES)) out.push(`  classDef ${name} ${style}`);
  const groups = [...(board.groups || []), { id: null, name: "Ungrouped" }];
  const known = new Set(groups.filter((g) => g.id).map((g) => g.id));
  for (const g of groups) {
    const mine = tasks.filter((t) => (g.id ? t.group === g.id : !known.has(t.group)));
    if (!mine.length) continue;
    out.push(`  subgraph ${nodeId("g", g.id || "none")}["${label(g.name, 40)}"]`);
    for (const t of mine) out.push(`    ${nodeId("n", t.id)}["<b>${label(t.id, 20)}</b><br/>${label(t.title)}"]:::${stateOf(t, byId)}`);
    out.push("  end");
  }
  for (const t of tasks) {
    for (const dep of t.deps || []) {
      if (byId.has(String(dep).toUpperCase())) out.push(`  ${nodeId("n", byId.get(String(dep).toUpperCase()).id)} --> ${nodeId("n", t.id)}`);
    }
  }
  return out.join("\n") + "\n";
}

module.exports = { toMermaid, label, nodeId, CLASSES };
