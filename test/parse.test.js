import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseContents, parseEntry, parseNotes, entryIdFromHref } from "../src/parse.js";
import { parseRobots, isAllowed } from "../src/fetcher.js";
import { chunkParagraphs, bibKey } from "../src/store.js";
import { parseQuery, ftsQuery } from "../src/search.js";

const fx = (f) => fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");

test("entryIdFromHref", () => {
  assert.deepEqual(entryIdFromHref("../meaning/#Fre"), { id: "meaning", anchor: "Fre" });
  assert.deepEqual(entryIdFromHref("entries/frege/"), { id: "frege", anchor: null });
  assert.equal(entryIdFromHref("notes.html#note-1"), null);
});

test("parseContents finds entries, authors and 'see' aliases", () => {
  const c = parseContents(fx("contents.html"));
  assert.deepEqual(c.entries.map((e) => e.id), ["abduction", "action-perception", "frege", "possibilism-actualism"]);
  assert.deepEqual(c.entries[1].authors, ["Robert Briscoe", "Rick Grush", "Alison Springle"]);
  assert.deepEqual(c.aliases.map((a) => [a.alias, a.id]), [["actualism", "possibilism-actualism"], ["Aenesidemus", "skepticism-ancient"]]);
});

test("parseEntry extracts metadata, sections, notes markers, links, bibliography", () => {
  const e = parseEntry(fx("entry.html"), "frege");
  assert.equal(e.title, "Gottlob Frege");
  assert.deepEqual(e.authors, ["Zalta, Edward N."]);
  assert.equal(e.lastModified, "2023-03-01");
  assert.ok(e.hasNotes);
  const anchors = e.sections.map((s) => s.anchor);
  assert.deepEqual(anchors, ["preamble", "LifInf", "SenRef", "Log"]);
  const life = e.sections[1];
  assert.equal(life.number, "1");
  assert.match(life.paragraphs[0], /Wismar\. \[note 1\] He studied/);
  const sr = e.sections[2];
  assert.equal(sr.path, "1. Frege’s Life and Influences > 1.1 Sense and Reference");
  assert.equal(sr.paragraphs.length, 3);
  assert.match(sr.paragraphs[2], /Loose text inside a div/);
  assert.equal(e.sections[3].paragraphs[0], "- Begriffsschrift\n- Grundgesetze");
  assert.deepEqual(e.related.map((r) => r.id), ["frege-logic", "meaning"]);
  const x = e.xrefs.map((x) => `${x.section}->${x.target}`);
  assert.deepEqual(x, ["preamble->logic-classical", "SenRef->meaning", "SenRef->propositional-attitude-reports"]);
  assert.deepEqual(e.supplements, [{ file: "supplement.html", label: "the supplement" }]);
  assert.equal(e.bibliography.length, 3);
});

test("parseNotes", () => {
  assert.deepEqual(parseNotes(fx("notes.html")), [{ n: "1", text: "Kreiser 1984 reproduces the record of the books Frege borrowed." }]);
});

test("robots rules: SEP-style global crawl-delay and archive disallows", () => {
  const r = parseRobots("crawl-delay: 5\n\nUser-agent: *\nDisallow: /archives/\nDisallow: /search/\n\nUser-Agent: ia_archiver\nDisallow: /\n");
  assert.equal(r.crawlDelay, 5);
  assert.ok(isAllowed(r, "/entries/frege/"));
  assert.ok(!isAllowed(r, "/search/searcher.py"));
  assert.ok(!isAllowed(r, "/ARCHIVES/win2022/entries/frege/"));
});

test("chunking respects target size and paragraph boundaries", () => {
  const paras = Array.from({ length: 10 }, (_, i) => `Paragraph ${i} ` + "word ".repeat(60));
  const chunks = chunkParagraphs(paras, 700, 1000);
  assert.ok(chunks.length >= 4);
  assert.ok(chunks.every((c) => c.length <= 1000));
});

test("bibliography keys carry the author across ––– lines", () => {
  const a = bibKey("Dummett, M., 1973, Frege", null);
  assert.equal(a.key, "dummett:1973");
  assert.equal(bibKey("–––, 1981, Interpretation", a.author).key, "dummett:1981");
  assert.equal(bibKey("Gödel, K., 1931a. Über formal", null).key, "godel:1931a");
});

test("query parsing is FTS-safe", () => {
  const p = parseQuery('What is "sense and reference" in Frege\'s -Kant work* AND OR NEAR(');
  assert.deepEqual(p.phrases, ["sense and reference"]);
  assert.ok(p.terms.includes("frege") && p.terms.includes("work*"));
  assert.deepEqual(p.excludes, ["kant"]);
  const q = ftsQuery(p, "and");
  assert.ok(q.includes('"sense and reference"') && q.includes('"work"*') && q.includes('NOT ("kant")'));
});

test("end to end: store + search + read + graph on fixtures", async () => {
  process.env.SEP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sep-"));
  const { openDb, storeEntry, upsertCatalog } = await import("../src/store.js");
  const S = await import("../src/search.js");
  const G = await import("../src/graph.js");
  const db = openDb(path.join(process.env.SEP_DATA_DIR, "t.sqlite"));
  upsertCatalog(db, parseContents(fx("contents.html")));
  storeEntry(db, parseEntry(fx("entry.html"), "frege"), { notes: parseNotes(fx("notes.html")) });
  const hits = S.searchPassages(db, "morning star evening star");
  assert.equal(hits[0].anchor, "SenRef");
  assert.match(hits[0].url, /entries\/frege\/#SenRef$/);
  const r = S.readSection(db, "frege", "1");
  assert.deepEqual(r.subsections, ["1.1 Sense and Reference"]);
  assert.equal(r.notes[0].n, "1");
  assert.equal(S.resolve(db, "Frege, Gottlob")[0].id, "frege");
  assert.equal(S.resolve(db, "actualism")[0].id, "possibilism-actualism");
  const nb = G.neighbors(db, "frege");
  assert.equal(nb.outgoing[0].id, "meaning");
  assert.ok(S.searchBibliography(db, "Kripke Naming Necessity").length === 1);
  storeEntry(db, parseEntry(fx("entry.html"), "frege")); // re-index replaces, no duplicates
  assert.equal(S.status(db).indexedEntries, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM chunks_fts").get().n, db.prepare("SELECT count(*) n FROM chunks").get().n);
});

test("real-markup quirks: blockquote in preamble, anchorless h4, h3 numbered as top level", () => {
  const html = `<html><head><meta property="citation_title" content="Moral Luck"></head><body><div id="aueditable">
  <div id="preamble"><p>origin in Peirce—see the</p><blockquote><a href="peirce.html">Supplement: Peirce on Abduction</a>.</blockquote><p>See also.</p></div>
  <div id="main-text">
  <h2 id="ResSke">3. Responding: Skepticism</h2><p>a</p>
  <h4>3.1 Explaining Away</h4><p>b</p>
  <h3 id="ResAcc">4. Responding: Acceptance</h3><p>c</p>
  <h4>4.2 Without Revision</h4><p>d</p>
  </div></div></body></html>`;
  const e = parseEntry(html, "moral-luck");
  assert.match(e.preamble, /see the\n\nSupplement: Peirce on Abduction\.\n\nSee also\./);
  const s = Object.fromEntries(e.sections.map((x) => [x.heading, x]));
  assert.equal(s["3.1 Explaining Away"].anchor, "ResSke~3.1");
  assert.equal(s["4. Responding: Acceptance"].level, 2);
  assert.equal(s["4.2 Without Revision"].path, "4. Responding: Acceptance > 4.2 Without Revision");
  assert.equal(s["4.2 Without Revision"].anchor, "ResAcc~4.2");
});

test("entryUrl handles synthetic and supplement anchors", async () => {
  const { entryUrl } = await import("../src/search.js");
  assert.equal(entryUrl("moral-luck", "ResAcc~4.2"), "https://plato.stanford.edu/entries/moral-luck/#ResAcc");
  assert.equal(entryUrl("moral-luck", "~3"), "https://plato.stanford.edu/entries/moral-luck/");
  assert.equal(entryUrl("abduction", "peirce.html#s0"), "https://plato.stanford.edu/entries/abduction/peirce.html#s0");
});
