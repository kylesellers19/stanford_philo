// SQLite store (node:sqlite, no native modules) with FTS5 full-text indexes.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dbPath } from "./config.js";

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

-- Every entry listed on contents.html, fetched or not.
CREATE TABLE IF NOT EXISTS catalog (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS aliases (alias TEXT NOT NULL, id TEXT NOT NULL, label TEXT, PRIMARY KEY (alias, id));

-- Fully indexed entries.
CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '[]',
  first_published TEXT, last_modified TEXT, pubinfo TEXT, preamble TEXT,
  n_sections INTEGER, n_words INTEGER, has_notes INTEGER DEFAULT 0, supplements TEXT DEFAULT '[]',
  indexed_at INTEGER
);
CREATE TABLE IF NOT EXISTS sections (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL, anchor TEXT NOT NULL, number TEXT, heading TEXT, level INTEGER,
  path TEXT, text TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'body',
  PRIMARY KEY (entry_id, ord)
);
CREATE INDEX IF NOT EXISTS sections_anchor ON sections(entry_id, anchor);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  section_ord INTEGER NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_entry ON chunks(entry_id);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  title, heading, text, tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
  id UNINDEXED, title, aliases, authors, preamble, tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE TABLE IF NOT EXISTS links (
  src TEXT NOT NULL, dst TEXT NOT NULL, kind TEXT NOT NULL, text TEXT, section TEXT
);
CREATE INDEX IF NOT EXISTS links_src ON links(src);
CREATE INDEX IF NOT EXISTS links_dst ON links(dst);
CREATE TABLE IF NOT EXISTS bib (
  id INTEGER PRIMARY KEY, entry_id TEXT NOT NULL, ord INTEGER, text TEXT NOT NULL, key TEXT
);
CREATE INDEX IF NOT EXISTS bib_entry ON bib(entry_id);
CREATE INDEX IF NOT EXISTS bib_key ON bib(key);
CREATE VIRTUAL TABLE IF NOT EXISTS bib_fts USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');
`;

export function openDb(file = dbPath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  return db;
}

export function tx(db, fn) {
  db.exec("BEGIN");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** Split a section's paragraphs into ~target-sized chunks along paragraph (then sentence) boundaries. */
export function chunkParagraphs(paragraphs, target = 1200, max = 2000) {
  const pieces = [];
  for (const p of paragraphs) {
    if (p.length <= max) pieces.push(p);
    else {
      let buf = "";
      for (const s of p.split(/(?<=[.!?])\s+(?=[A-Z“"(\[])/)) {
        if (buf && buf.length + s.length > target) { pieces.push(buf); buf = ""; }
        buf += (buf ? " " : "") + s;
      }
      if (buf) pieces.push(buf);
    }
  }
  const chunks = [];
  let cur = "";
  for (const p of pieces) {
    if (cur && cur.length + p.length > target) { chunks.push(cur); cur = ""; }
    cur += (cur ? "\n\n" : "") + p;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/** Normalised (first-author surname, year) key for bibliography matching across entries. */
export function bibKey(text, prevAuthor) {
  let t = text.trim();
  let author;
  if (/^[–—-]{2,}/.test(t)) {
    author = prevAuthor;
  } else {
    const m = t.match(/^([^,.(]+?)(?:,|\s\()/);
    author = m ? m[1] : null;
  }
  const y = t.match(/\b(1[5-9]\d\d|20\d\d|forthcoming)([a-z])?\b/);
  if (!author || !y) return { key: null, author };
  const norm = author.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z ]/g, "").trim().split(/\s+/).pop();
  return { key: `${norm}:${y[1]}${y[2] || ""}`, author };
}

export function upsertCatalog(db, { entries, aliases }) {
  tx(db, () => {
    const ins = db.prepare("INSERT INTO catalog(id,title,authors) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, authors=excluded.authors");
    for (const e of entries) ins.run(e.id, e.title, JSON.stringify(e.authors));
    db.exec("DELETE FROM aliases");
    const insA = db.prepare("INSERT OR IGNORE INTO aliases(alias,id,label) VALUES(?,?,?)");
    for (const a of aliases) insA.run(a.alias, a.id, a.label);
    db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES('catalog_updated', ?)").run(String(Date.now()));
  });
}

export function deleteEntry(db, id) {
  const old = db.prepare("SELECT id FROM chunks WHERE entry_id = ?").all(id);
  const delF = db.prepare("DELETE FROM chunks_fts WHERE rowid = ?");
  for (const r of old) delF.run(r.id);
  const oldBib = db.prepare("SELECT id FROM bib WHERE entry_id = ?").all(id);
  const delB = db.prepare("DELETE FROM bib_fts WHERE rowid = ?");
  for (const r of oldBib) delB.run(r.id);
  db.prepare("DELETE FROM chunks WHERE entry_id = ?").run(id);
  db.prepare("DELETE FROM sections WHERE entry_id = ?").run(id);
  db.prepare("DELETE FROM bib WHERE entry_id = ?").run(id);
  db.prepare("DELETE FROM links WHERE src = ?").run(id);
  db.prepare("DELETE FROM entries_fts WHERE id = ?").run(id);
  db.prepare("DELETE FROM entries WHERE id = ?").run(id);
}

/**
 * Store a parsed entry (plus optional notes and supplements), replacing any previous version.
 * extra.notes: [{n,text}], extra.supplements: [{file,title,sections}]
 */
export function storeEntry(db, entry, extra = {}) {
  tx(db, () => {
    deleteEntry(db, entry.id);
    const sections = [...entry.sections.map((s) => ({ ...s, kind: "body" }))];
    for (const sup of extra.supplements || []) {
      for (const s of sup.sections) {
        sections.push({ ...s, anchor: `${sup.file}#${s.anchor}`, path: `Supplement: ${sup.title} > ${s.path}`, kind: "supplement" });
      }
    }
    if (extra.notes?.length) {
      sections.push({ anchor: "notes", number: null, heading: "Notes", level: 2, path: "Notes", kind: "notes", paragraphs: extra.notes.map((n) => `[note ${n.n}] ${n.text}`) });
    }
    const words = sections.reduce((a, s) => a + s.paragraphs.join(" ").split(/\s+/).length, 0);
    db.prepare(
      `INSERT INTO entries(id,title,authors,first_published,last_modified,pubinfo,preamble,n_sections,n_words,has_notes,supplements,indexed_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(entry.id, entry.title || entry.id, JSON.stringify(entry.authors), entry.firstPublished, entry.lastModified, entry.pubinfo, entry.preamble,
      sections.length, words, entry.hasNotes ? 1 : 0, JSON.stringify(entry.supplements), Date.now());

    const insS = db.prepare("INSERT INTO sections(entry_id,ord,anchor,number,heading,level,path,text,kind) VALUES(?,?,?,?,?,?,?,?,?)");
    const insC = db.prepare("INSERT INTO chunks(entry_id,section_ord,ord,text) VALUES(?,?,?,?)");
    const insF = db.prepare("INSERT INTO chunks_fts(rowid,title,heading,text) VALUES(?,?,?,?)");
    sections.forEach((s, i) => {
      insS.run(entry.id, i, s.anchor, s.number, s.heading, s.level, s.path, s.paragraphs.join("\n\n"), s.kind);
      chunkParagraphs(s.paragraphs).forEach((c, j) => {
        const { lastInsertRowid } = insC.run(entry.id, i, j, c);
        insF.run(lastInsertRowid, entry.title, s.path, c);
      });
    });

    const aliases = db.prepare("SELECT alias FROM aliases WHERE id = ?").all(entry.id).map((r) => r.alias).join(" | ");
    db.prepare("INSERT INTO entries_fts(id,title,aliases,authors,preamble) VALUES(?,?,?,?,?)").run(entry.id, entry.title, aliases, entry.authors.join("; "), entry.preamble);

    const insL = db.prepare("INSERT INTO links(src,dst,kind,text,section) VALUES(?,?,?,?,?)");
    for (const r of entry.related) insL.run(entry.id, r.id, "related", r.label, null);
    const xrefs = [...entry.xrefs];
    for (const sup of extra.supplements || []) for (const x of sup.xrefs) xrefs.push({ ...x, section: `${sup.file}#${x.section}` });
    for (const x of xrefs) if (x.target !== entry.id) insL.run(entry.id, x.target, "inline", x.text, x.section);

    const insB = db.prepare("INSERT INTO bib(entry_id,ord,text,key) VALUES(?,?,?,?)");
    const insBF = db.prepare("INSERT INTO bib_fts(rowid,text) VALUES(?,?)");
    let prev = null;
    entry.bibliography.forEach((b, i) => {
      const { key, author } = bibKey(b, prev);
      prev = author || prev;
      const { lastInsertRowid } = insB.run(entry.id, i, b, key);
      insBF.run(lastInsertRowid, b);
    });
  });
}

export function getMeta(db, key) {
  return db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value ?? null;
}
