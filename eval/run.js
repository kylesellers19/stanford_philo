// Retrieval evaluation on hard, multi-entry questions.
// Metrics per question: recall@5/@10 of expected entries for entry search on the full question,
// recall@10 when the agent-style sub-queries are pooled, and whether the expected entries are connected in the link graph.
import fs from "node:fs";
import * as F from "../src/format.js";

export async function runEval(api, { file, json } = {}) {
  const qs = JSON.parse(fs.readFileSync(file || new URL("./questions.json", import.meta.url), "utf8"));
  const indexed = new Set(api.db.prepare("SELECT id FROM entries").all().map((r) => r.id));
  const rows = [];
  for (const q of qs) {
    const expect = q.expect.filter((e) => indexed.has(e));
    const missing = q.expect.filter((e) => !indexed.has(e));
    const top = api.searchEntries(q.q, { k: 10 }).map((r) => r.entry);
    const pooled = new Map();
    for (const sq of [q.q, ...(q.subqueries || [])]) {
      api.searchEntries(sq, { k: 10 }).forEach((r, i) => pooled.set(r.entry, Math.max(pooled.get(r.entry) || 0, 1 / (i + 1))));
    }
    const pooledTop = [...pooled.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id]) => id);
    const rec = (list, n) => (expect.length ? expect.filter((e) => list.slice(0, n).includes(e)).length / expect.length : null);
    const passages = api.search(q.q, { k: 10 });
    let connected = null;
    if (expect.length >= 2) {
      const { connect } = await import("../src/graph.js");
      const c = connect(api.db, expect[0], expect[1]);
      connected = c.paths.length ? c.length : 0;
    }
    rows.push({
      id: q.id, expect, missing, top5: top.slice(0, 5),
      r5: rec(top, 5), r10: rec(top, 10), pooledR10: rec(pooledTop, 10),
      passageEntries: [...new Set(passages.map((p) => p.entry))].slice(0, 6),
      firstPassage: passages[0] ? `${passages[0].title} — ${passages[0].section}` : null,
      hops: connected,
    });
  }
  const avg = (key) => {
    const v = rows.map((r) => r[key]).filter((x) => x != null);
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
  };
  const summary = { questions: rows.length, meanRecall5: avg("r5"), meanRecall10: avg("r10"), meanPooledRecall10: avg("pooledR10") };
  if (json) return console.log(JSON.stringify({ summary, rows }, null, 2));
  console.log(F.fmtStatus(api.status()) + "\n");
  for (const r of rows) {
    console.log(`${r.id}: R@5 ${r.r5 ?? "-"}  R@10 ${r.r10 ?? "-"}  pooled R@10 ${r.pooledR10 ?? "-"}  graph hops ${r.hops ?? "-"}${r.missing.length ? `  (not indexed: ${r.missing.join(", ")})` : ""}`);
    console.log(`   top5: ${r.top5.join(", ")}`);
    console.log(`   best passage: ${r.firstPassage}`);
  }
  console.log(`\nMEAN  R@5 ${summary.meanRecall5}  R@10 ${summary.meanRecall10}  pooled R@10 ${summary.meanPooledRecall10}`);
}
