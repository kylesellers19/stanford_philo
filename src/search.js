// Retrieval over the local index: passage search, entry search, reading, comparison, bibliography.
import { config } from "./config.js";

const STOP = new Set(("a an and are as at be been being but by can could did do does doing for from had has have how i if in into is it its " +
  "may might must of on or should so such than that the their them then there these they this those to was were what when where which " +
  "while who whom why will with would about between does did versus vs also any all some according whether its it's one ones say says").split(" "));

export function entryUrl(id, anchor = null) {
  const base = `${config.baseUrl}/entries/${id}/`;
  if (!anchor || anchor === "preamble") return base;
  if (anchor === "notes") return base + "notes.html";
  const real = anchor.split("~")[0]; // synthetic anchors point at their nearest real parent anchor
  if (anchor.includes(".html")) return base + (real.endsWith("#") ? real.slice(0, -1) : real);
  return real ? `${base}#${real}` : base;
}

/** Parse a user query into phrases and terms. Supports "quoted phrases", -exclusions and trailing* prefixes. */
export function parseQuery(q) {
  const phrases = [];
  const excludes = [];
  const rest = q.replace(/(-?)"([^"]+)"/g, (_, neg, p) => {
    const words = p.match(/[\p{L}\p{N}]+/gu) || [];
    if (words.length) (neg ? excludes : phrases).push(words.join(" "));
    return " ";
  });
  const terms = [];
  for (const raw of rest.split(/\s+/)) {
    if (!raw) continue;
    const neg = raw.startsWith("-") && raw.length > 1;
    const prefix = raw.endsWith("*");
    const words = raw.match(/[\p{L}\p{N}]+/gu) || [];
    for (const w of words) {
      const lw = w.toLowerCase();
      if (neg) excludes.push(lw);
      else if (!STOP.has(lw) && (lw.length > 1 || /\d/.test(lw))) terms.push(prefix && words.length === 1 ? lw + "*" : lw);
    }
  }
  return { phrases, terms: [...new Set(terms)], excludes };
}

const quote = (t) => (t.endsWith("*") ? `"${t.slice(0, -1)}"*` : `"${t}"`);

export function ftsQuery(parsed, mode = "and") {
  const parts = [...parsed.phrases.map((p) => `"${p}"`), ...parsed.terms.map(quote)];
  if (!parts.length) return null;
  let q = mode === "and" ? parts.join(" AND ") : parts.join(" OR ");
  if (parsed.excludes.length) q = `(${q}) NOT (${parsed.excludes.map((e) => `"${e}"`).join(" OR ")})`;
  return q;
}

function inClause(col, ids) {
  if (!ids?.length) return { sql: "", args: [] };
  return { sql: ` AND ${col} IN (${ids.map(() => "?").join(",")})`, args: ids };
}

function runChunkQuery(db, match, { entries, kinds, limit }) {
  const e = inClause("c.entry_id", entries);
  const k = inClause("s.kind", kinds);
  const sql = `
    SELECT c.id AS chunk_id, c.entry_id, c.text, s.anchor, s.path, s.kind, s.ord AS section_ord, en.title,
           bm25(chunks_fts, 2.0, 1.5, 1.0) AS rank,
           snippet(chunks_fts, 2, '[[', ']]', ' … ', 40) AS snippet
    FROM chunks_fts
    JOIN chunks c ON c.id = chunks_fts.rowid
    JOIN sections s ON s.entry_id = c.entry_id AND s.ord = c.section_ord
    JOIN entries en ON en.id = c.entry_id
    WHERE chunks_fts MATCH ?${e.sql}${k.sql}
    ORDER BY rank LIMIT ?`;
  return db.prepare(sql).all(match, ...e.args, ...k.args, limit);
}

function entryMatchScores(db, parsed) {
  const q = ftsQuery(parsed, "or");
  if (!q) return new Map();
  const rows = db.prepare(`SELECT id, bm25(entries_fts, 0, 8.0, 6.0, 1.0, 1.0) AS r FROM entries_fts WHERE entries_fts MATCH ? ORDER BY r LIMIT 15`).all(q);
  const best = rows.length ? -rows[0].r : 1;
  return new Map(rows.map((r) => [r.id, best > 0 ? -r.r / best : 0]));
}

/**
 * Passage search. Returns the best-matching chunks, diversified across entries.
 * opts: k, entries (restrict to ids), kinds (body|notes|supplement), perEntry (cap), mode (auto|and|or|raw), full (include text)
 */
export function searchPassages(db, query, opts = {}) {
  const { k = 10, entries = null, kinds = null, perEntry = 3, mode = "auto", full = false } = opts;
  const pool = Math.max(80, k * 10);
  let rows = [];
  if (mode === "raw") {
    rows = runChunkQuery(db, query, { entries, kinds, limit: pool }).map((r) => ({ ...r, score: -r.rank }));
  } else {
    const parsed = parseQuery(query);
    const andQ = ftsQuery(parsed, "and");
    if (!andQ) return [];
    const seen = new Set();
    if (mode !== "or") {
      for (const r of runChunkQuery(db, andQ, { entries, kinds, limit: pool })) {
        seen.add(r.chunk_id);
        rows.push({ ...r, score: -r.rank * 1.5, matched: "all" });
      }
    }
    const nTerms = parsed.terms.length + parsed.phrases.length;
    if (mode === "or" || (mode === "auto" && nTerms > 1 && rows.length < pool)) {
      for (const r of runChunkQuery(db, ftsQuery(parsed, "or"), { entries, kinds, limit: pool })) {
        if (!seen.has(r.chunk_id)) rows.push({ ...r, score: -r.rank, matched: "some" });
      }
    }
    const boost = entryMatchScores(db, parsed);
    for (const r of rows) r.score *= 1 + 0.35 * (boost.get(r.entry_id) || 0);
  }
  rows.sort((a, b) => b.score - a.score);
  const perCount = new Map();
  const out = [];
  for (const r of rows) {
    const n = perCount.get(r.entry_id) || 0;
    if (n >= perEntry) continue;
    perCount.set(r.entry_id, n + 1);
    out.push(shapeHit(r, full));
    if (out.length >= k) break;
  }
  return out;
}

function shapeHit(r, full) {
  const hit = {
    entry: r.entry_id,
    title: r.title,
    section: r.path,
    anchor: r.anchor,
    kind: r.kind,
    url: entryUrl(r.entry_id, r.anchor),
    score: Math.round(r.score * 100) / 100,
    snippet: r.snippet.replace(/\s+/g, " "),
    chunk: r.chunk_id,
  };
  if (r.matched) hit.matched = r.matched;
  if (full) hit.text = r.text;
  return hit;
}

/** Entry-level search: which entries are most about this? Aggregates passage evidence + title/alias/preamble match. */
export function searchEntries(db, query, { k = 10 } = {}) {
  const parsed = parseQuery(query);
  const orQ = ftsQuery(parsed, "or");
  if (!orQ) return [];
  const andQ = ftsQuery(parsed, "and");
  const byEntry = new Map();
  const add = (rows, w) => {
    for (const r of rows) {
      const e = byEntry.get(r.entry_id) || { id: r.entry_id, title: r.title, scores: [], best: [] };
      if (!e.best.some((b) => b.anchor === r.anchor)) e.best.push({ anchor: r.anchor, section: r.path, score: -r.rank * w });
      e.scores.push(-r.rank * w);
      byEntry.set(r.entry_id, e);
    }
  };
  if (andQ) add(runChunkQuery(db, andQ, { limit: 400 }), 1.5);
  add(runChunkQuery(db, orQ, { limit: 400 }), 1.0);
  const ent = entryMatchScores(db, parsed);
  const maxChunk = Math.max(1, ...[...byEntry.values()].map((e) => Math.max(...e.scores)));
  const results = [];
  const ids = new Set([...byEntry.keys(), ...ent.keys()]);
  for (const id of ids) {
    const e = byEntry.get(id) || { id, scores: [], best: [] };
    const top = e.scores.sort((a, b) => b - a).slice(0, 3);
    const passage = top.reduce((a, b, i) => a + b / (i + 1), 0) / maxChunk;
    const score = passage + 1.2 * (ent.get(id) || 0);
    results.push({ id, passage, score, best: e.best.sort((a, b) => b.score - a.score).slice(0, 3) });
  }
  results.sort((a, b) => b.score - a.score);
  const getE = db.prepare("SELECT id, title, authors, last_modified FROM entries WHERE id = ?");
  return results.slice(0, k).map((r) => {
    const e = getE.get(r.id);
    return {
      entry: r.id,
      title: e?.title,
      authors: e ? JSON.parse(e.authors) : [],
      lastModified: e?.last_modified,
      url: entryUrl(r.id),
      score: Math.round(r.score * 100) / 100,
      bestSections: r.best.map((b) => ({ section: b.section, anchor: b.anchor, url: entryUrl(r.id, b.anchor) })),
    };
  });
}

/** Resolve a name/title/alias/id to entry ids (indexed or merely in the catalog). */
export function resolve(db, name, { k = 5 } = {}) {
  const n = name.trim();
  const slug = n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const out = [];
  const push = (id, how) => {
    if (!id || out.some((o) => o.id === id)) return;
    const c = db.prepare("SELECT title FROM catalog WHERE id = ?").get(id);
    const e = db.prepare("SELECT title FROM entries WHERE id = ?").get(id);
    if (!c && !e) return;
    out.push({ id, title: e?.title || c?.title, indexed: !!e, match: how, url: entryUrl(id) });
  };
  push(n.toLowerCase(), "id");
  push(slug, "id");
  for (const r of db.prepare("SELECT id FROM catalog WHERE lower(title) = lower(?)").all(n)) push(r.id, "title");
  for (const r of db.prepare("SELECT id FROM aliases WHERE lower(alias) = lower(?)").all(n)) push(r.id, "alias");
  const like = `%${n.toLowerCase()}%`;
  for (const r of db.prepare("SELECT id FROM catalog WHERE lower(title) LIKE ? ORDER BY length(title) LIMIT 10").all(like)) push(r.id, "title~");
  for (const r of db.prepare("SELECT id FROM aliases WHERE lower(alias) LIKE ? ORDER BY length(alias) LIMIT 10").all(like)) push(r.id, "alias~");
  if (out.length < k) {
    const q = ftsQuery(parseQuery(n), "and");
    if (q) for (const r of db.prepare("SELECT id FROM entries_fts WHERE entries_fts MATCH ? ORDER BY bm25(entries_fts, 0, 8.0, 6.0, 1.0, 0.5) LIMIT 10").all(q)) push(r.id, "fts");
  }
  return out.slice(0, k);
}

export function getEntry(db, id) {
  const e = db.prepare("SELECT * FROM entries WHERE id = ?").get(id);
  if (!e) return null;
  const sections = db.prepare("SELECT ord, anchor, number, heading, level, path, kind, length(text) AS chars FROM sections WHERE entry_id = ? ORDER BY ord").all(id);
  const related = db.prepare("SELECT dst AS id, text AS label FROM links WHERE src = ? AND kind = 'related'").all(id);
  const aliases = db.prepare("SELECT alias FROM aliases WHERE id = ?").all(id).map((r) => r.alias);
  const nBib = db.prepare("SELECT count(*) AS n FROM bib WHERE entry_id = ?").get(id).n;
  return {
    id,
    title: e.title,
    authors: JSON.parse(e.authors),
    firstPublished: e.first_published,
    lastModified: e.last_modified,
    pubinfo: e.pubinfo,
    url: entryUrl(id),
    aliases,
    preamble: e.preamble,
    words: e.n_words,
    outline: sections.map((s) => ({ anchor: s.anchor, number: s.number, heading: s.heading, level: s.level, kind: s.kind, chars: s.chars })),
    related,
    bibliographyItems: nBib,
  };
}

/**
 * Read a section by anchor, number ("2.1"), or heading text. Includes subsections by default.
 * Paginates with offset/maxChars so long sections can be read in pieces.
 */
export function readSection(db, id, ref, { offset = 0, maxChars = 12000, subsections = true } = {}) {
  const secs = db.prepare("SELECT ord, anchor, number, heading, level, path, kind, text FROM sections WHERE entry_id = ? ORDER BY ord").all(id);
  if (!secs.length) return null;
  const r = String(ref ?? "preamble").trim();
  const rl = r.toLowerCase().replace(/\.$/, "");
  let i = secs.findIndex((s) => s.anchor === r);
  if (i < 0) i = secs.findIndex((s) => s.anchor.toLowerCase() === rl);
  if (i < 0) i = secs.findIndex((s) => s.number && s.number === rl);
  if (i < 0) i = secs.findIndex((s) => s.heading.toLowerCase() === rl);
  if (i < 0) i = secs.findIndex((s) => s.heading.toLowerCase().includes(rl) || s.path.toLowerCase().includes(rl));
  if (i < 0) return { error: `no section matching "${ref}"`, available: secs.map((s) => ({ anchor: s.anchor, number: s.number, heading: s.heading })) };
  const start = secs[i];
  const parts = [start];
  if (subsections) for (let j = i + 1; j < secs.length && secs[j].level > start.level && secs[j].kind === start.kind; j++) parts.push(secs[j]);
  const full = parts.map((s, idx) => (idx === 0 ? s.text : `## ${s.heading}\n\n${s.text}`)).join("\n\n");
  // Cut at a paragraph (else sentence, else word) boundary so pages never split words.
  let end = Math.min(full.length, offset + maxChars);
  if (end < full.length) {
    const window = full.slice(offset, end);
    const floor = Math.floor(maxChars * 0.6);
    const para = window.lastIndexOf("\n\n");
    const sent = Math.max(window.lastIndexOf(". "), window.lastIndexOf(".\n"));
    const word = window.lastIndexOf(" ");
    const cut = para > floor ? para : sent > floor ? sent + 1 : word > 0 ? word : window.length;
    end = offset + cut;
  }
  const text = full.slice(offset, end).trim();
  let next = end < full.length ? end : null;
  while (next != null && /\s/.test(full[next])) next++;
  // Footnotes cited in this text, so the reader doesn't need a second call.
  const noteNums = [...new Set([...text.matchAll(/\[note (\w+)\]/g)].map((m) => m[1]))];
  let notes = [];
  if (noteNums.length) {
    const nsec = secs.find((s) => s.kind === "notes");
    if (nsec) {
      const map = new Map(nsec.text.split("\n\n").map((p) => { const m = p.match(/^\[note (\w+)\] ([\s\S]*)$/); return m ? [m[1], m[2]] : null; }).filter(Boolean));
      notes = noteNums.filter((n) => map.has(n)).map((n) => ({ n, text: map.get(n) }));
    }
  }
  const e = db.prepare("SELECT title FROM entries WHERE id = ?").get(id);
  return {
    entry: id,
    title: e.title,
    section: start.path,
    anchor: start.anchor,
    url: entryUrl(id, start.anchor),
    subsections: parts.slice(1).map((s) => s.heading),
    totalChars: full.length,
    offset,
    nextOffset: next,
    text,
    notes,
  };
}

/** Same query, run inside each of several entries: side-by-side evidence for comparison questions. */
export function compare(db, query, ids, { perEntry = 2, full = true } = {}) {
  return ids.map((id) => ({
    entry: id,
    title: db.prepare("SELECT title FROM entries WHERE id = ?").get(id)?.title ?? null,
    indexed: !!db.prepare("SELECT 1 FROM entries WHERE id = ?").get(id),
    passages: searchPassages(db, query, { entries: [id], k: perEntry, perEntry, full }),
  }));
}

/** Search bibliographies: which entries cite a work/author? */
export function searchBibliography(db, query, { k = 30, entry = null } = {}) {
  const parsed = parseQuery(query);
  const q = ftsQuery(parsed, "and");
  if (!q) return [];
  const e = entry ? " AND b.entry_id = ?" : "";
  const rows = db.prepare(`SELECT b.entry_id, b.text, en.title FROM bib_fts JOIN bib b ON b.id = bib_fts.rowid JOIN entries en ON en.id = b.entry_id
     WHERE bib_fts MATCH ?${e} ORDER BY bm25(bib_fts) LIMIT ?`).all(q, ...(entry ? [entry] : []), k);
  return rows.map((r) => ({ entry: r.entry_id, title: r.title, citation: r.text, url: entryUrl(r.entry_id) + "#Bib" }));
}

export function entriesByAuthor(db, name) {
  const like = `%${name.toLowerCase()}%`;
  return db.prepare("SELECT id, title, authors FROM catalog WHERE lower(authors) LIKE ? ORDER BY title").all(like).map((r) => ({
    id: r.id, title: r.title, authors: JSON.parse(r.authors),
    indexed: !!db.prepare("SELECT 1 FROM entries WHERE id = ?").get(r.id), url: entryUrl(r.id),
  }));
}

export function status(db) {
  const n = (sql) => db.prepare(sql).get().n;
  return {
    catalogEntries: n("SELECT count(*) AS n FROM catalog"),
    indexedEntries: n("SELECT count(*) AS n FROM entries"),
    sections: n("SELECT count(*) AS n FROM sections"),
    passages: n("SELECT count(*) AS n FROM chunks"),
    links: n("SELECT count(*) AS n FROM links"),
    bibliographyItems: n("SELECT count(*) AS n FROM bib"),
    aliases: n("SELECT count(*) AS n FROM aliases"),
    words: db.prepare("SELECT coalesce(sum(n_words),0) AS n FROM entries").get().n,
    oldestIndexed: db.prepare("SELECT min(indexed_at) AS t FROM entries").get().t,
    newestIndexed: db.prepare("SELECT max(indexed_at) AS t FROM entries").get().t,
  };
}
