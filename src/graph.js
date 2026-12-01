// The SEP as a graph: "Related Entries" lists plus inline cross-references in the body text.
import { entryUrl } from "./search.js";

function titleOf(db, id) {
  return db.prepare("SELECT title FROM entries WHERE id = ?").get(id)?.title || db.prepare("SELECT title FROM catalog WHERE id = ?").get(id)?.title || id;
}

/** Outgoing and incoming links of an entry, with where (which section) each inline link appears. */
export function neighbors(db, id, { direction = "both", limit = 60 } = {}) {
  const agg = (rows, key) => {
    const m = new Map();
    for (const r of rows) {
      const other = r[key];
      const e = m.get(other) || { id: other, related: false, inline: 0, sections: new Set(), anchorTexts: new Set() };
      if (r.kind === "related") e.related = true;
      else {
        e.inline++;
        if (r.section) e.sections.add(r.section);
        if (r.text) e.anchorTexts.add(r.text);
      }
      m.set(other, e);
    }
    return [...m.values()]
      .map((e) => ({ id: e.id, title: titleOf(db, e.id), related: e.related, inlineMentions: e.inline, inSections: [...e.sections].slice(0, 6), anchorTexts: [...e.anchorTexts].slice(0, 4), url: entryUrl(e.id) }))
      .sort((a, b) => b.related - a.related || b.inlineMentions - a.inlineMentions)
      .slice(0, limit);
  };
  const out = { entry: id, title: titleOf(db, id) };
  if (direction !== "in") out.outgoing = agg(db.prepare("SELECT dst, kind, text, section FROM links WHERE src = ?").all(id), "dst");
  if (direction !== "out") out.incoming = agg(db.prepare("SELECT src, kind, text, section FROM links WHERE dst = ? AND src != ?").all(id, id), "src");
  return out;
}

function adjacency(db) {
  const adj = new Map();
  const add = (a, b, edge) => {
    if (!adj.has(a)) adj.set(a, new Map());
    const m = adj.get(a);
    if (!m.has(b)) m.set(b, []);
    m.get(b).push(edge);
  };
  for (const r of db.prepare("SELECT src, dst, kind, text, section FROM links").all()) {
    if (r.src === r.dst) continue;
    add(r.src, r.dst, { from: r.src, to: r.dst, kind: r.kind, text: r.text, section: r.section });
    add(r.dst, r.src, { from: r.src, to: r.dst, kind: r.kind, text: r.text, section: r.section });
  }
  return adj;
}

/** Shortest connections between two entries (undirected), up to maxPaths paths of minimal length. */
export function connect(db, a, b, { maxDepth = 4, maxPaths = 5 } = {}) {
  const adj = adjacency(db);
  if (!adj.has(a) || !adj.has(b)) return { from: a, to: b, paths: [], note: "one of the entries has no links in the index (index it, or its neighbours, first)" };
  // BFS recording all shortest-path parents.
  const dist = new Map([[a, 0]]);
  const parents = new Map([[a, []]]);
  let frontier = [a];
  while (frontier.length && !dist.has(b)) {
    const next = [];
    for (const u of frontier) {
      if (dist.get(u) >= maxDepth) continue;
      for (const v of adj.get(u)?.keys() || []) {
        if (!dist.has(v)) {
          dist.set(v, dist.get(u) + 1);
          parents.set(v, [u]);
          next.push(v);
        } else if (dist.get(v) === dist.get(u) + 1) parents.get(v).push(u);
      }
    }
    frontier = next;
  }
  if (!dist.has(b)) return { from: a, to: b, paths: [], note: `no connection within ${maxDepth} hops in the indexed graph` };
  const paths = [];
  const build = (node, suffix) => {
    if (paths.length >= maxPaths * 4) return;
    if (node === a) return paths.push([a, ...suffix]);
    for (const p of parents.get(node)) build(p, [node, ...suffix]);
  };
  build(b, []);
  // Prefer paths whose edges are body-text mentions (they carry an explanation) over bare "related" links.
  const scored = paths.map((p) => {
    const hops = [];
    let strength = 0;
    for (let i = 0; i < p.length - 1; i++) {
      const edges = adj.get(p[i]).get(p[i + 1]);
      const inline = edges.filter((e) => e.kind === "inline");
      strength += inline.length + (edges.some((e) => e.kind === "related") ? 0.5 : 0);
      hops.push({
        from: p[i], to: p[i + 1],
        evidence: edges.slice(0, 3).map((e) => ({ linkFrom: e.from, kind: e.kind, anchorText: e.text, section: e.section, url: e.section ? entryUrl(e.from, e.section) : entryUrl(e.from) })),
      });
    }
    return { entries: p.map((id) => ({ id, title: titleOf(db, id) })), strength, hops };
  });
  scored.sort((x, y) => y.strength - x.strength);
  return { from: a, to: b, length: dist.get(b), paths: scored.slice(0, maxPaths) };
}

/** Entries linked to all of the given entries: good "bridge" reading for cross-topic questions. */
export function bridges(db, ids, { limit = 15 } = {}) {
  const adj = adjacency(db);
  const sets = ids.map((id) => new Set(adj.get(id)?.keys() || []));
  const counts = new Map();
  sets.forEach((s) => s.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1)));
  return [...counts.entries()]
    .filter(([v, c]) => c >= Math.min(2, ids.length) && !ids.includes(v))
    .map(([v, c]) => ({ id: v, title: titleOf(db, v), linkedTo: ids.filter((_, i) => sets[i].has(v)), count: c, indexed: !!db.prepare("SELECT 1 FROM entries WHERE id = ?").get(v) }))
    .sort((x, y) => y.count - x.count || Number(y.indexed) - Number(x.indexed))
    .slice(0, limit);
}

/** Works cited in the bibliographies of both (or all) entries: shared literature. */
export function sharedBibliography(db, ids, { limit = 40 } = {}) {
  const per = ids.map((id) => new Map(db.prepare("SELECT key, text FROM bib WHERE entry_id = ? AND key IS NOT NULL").all(id).map((r) => [r.key, r.text])));
  if (per.some((m) => m.size === 0)) return { entries: ids, shared: [], note: "an entry has no parsed bibliography" };
  const shared = [...per[0].keys()].filter((k) => per.every((m) => m.has(k)));
  return { entries: ids, count: shared.length, shared: shared.slice(0, limit).map((k) => ({ key: k, citation: per[0].get(k) })) };
}
