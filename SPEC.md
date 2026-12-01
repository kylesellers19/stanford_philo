# SEP Research Index: Specification

Status: v0.1 · Derived from [writeonlycode/sep-api](https://github.com/writeonlycode/sep-api) (MIT, Iago Bozza)

## 1. Goal

Make the Stanford Encyclopedia of Philosophy (SEP) usable as an evidence base for **hard
questions**: questions that cross several entries, ask how positions relate, or need the specific
section where an argument is made. "Usable" means an agent (or a person at a terminal) can:

1. find the right entries and the right *sections*, not just titles;
2. read those sections in full, with footnotes, in pieces that fit a context window;
3. follow the SEP's own cross-references to see how topics connect;
4. compare how different entries treat the same issue;
5. cite every claim with a stable URL to the section.

## 2. What kind of tool this is (and why)

**A local index, exposed as an MCP server, with a CLI and a research skill on top.**

| Option considered | Verdict |
|---|---|
| Hosted REST API (what sep-api was) | Rejected as the primary form. Serving SEP text from a public server is redistribution the SEP Terms of Use don't grant (only copies on your own devices, or private sharing with ≤30 people). It also needs a database host and a scrape schedule nobody is watching. |
| MCP server | **Chosen as the main interface.** Thorny questions are answered by an agent that searches, reads, follows links and compares in a loop; MCP gives any MCP client (Claude Code, Claude Desktop, others) typed tools for exactly those moves, with no server to host. |
| CLI | **Included.** Same functions for humans, scripts and evaluation; also how the index is built and refreshed. |
| Skill / prompt | **Included.** Tools alone don't make an agent good at thorny questions; the method does (decompose → map → search with several phrasings → read → follow the graph → compare → cite). Shipped as `skills/sep-research/SKILL.md` and served by the MCP server as the `sep_research_method` prompt. |
| Vector/RAG service | Deferred (see §9). BM25 over well-chunked text, with section paths in the index and an agent doing query reformulation, is strong for a terminology-heavy corpus like the SEP, and needs no model or GPU. |

All four share one core library (`src/`), so a hosted API could be added later by wrapping
`SepApi`, for a deployment that has the SEP's permission.

## 3. Content policy (SEP Terms of Use, robots.txt)

Checked 2026-11-30 against `https://plato.stanford.edu/info.html` (Terms of Use) and `/robots.txt`.

- Users may "read, download, make copies, print, search" entries and "crawl each entry for
  indexing (subject to reasonable network usage constraints)". Distribution is limited to the
  user's own devices and private groups of ≤30 people. **So: the corpus and the database stay on the
  user's machine. Never commit `data/`, never publish the index, never expose the MCP server
  publicly.** `.gitignore` excludes `data/`.
- robots.txt sets `crawl-delay: 5` and disallows `/archives/` (every capitalisation) and `/search/`.
  The fetcher reads robots.txt, enforces `max(5 s, crawl-delay)` between network requests, refuses
  disallowed paths, and therefore **does not index archived editions** (the original sep-api
  scraped `/archives/`, which robots.txt disallows).
- Requests carry a generic User-Agent naming the tool, with no personal details.
- Pages are cached on disk and revalidated with `If-None-Match` / `If-Modified-Since`, so a re-sync
  of unchanged entries costs 304 responses rather than downloads. 429/5xx back off, honouring
  `Retry-After`.
- Output quotes are short and always linked; the skill tells agents to link rather than reproduce.

## 4. Data model (SQLite via `node:sqlite`, FTS5)

| Table | Contents |
|---|---|
| `catalog(id, title, authors)` | Every entry on `contents.html` (≈1,800), indexed or not. |
| `aliases(alias, id)` | The "X — see Y" lines of `contents.html` (e.g. *actualism → possibilism-actualism*). Used by `resolve` and indexed into entry search. |
| `entries` | Title, all `citation_author`s, `DCTERMS.issued/modified`, pubinfo line, preamble, word count, supplements list. |
| `sections(entry_id, ord, anchor, number, heading, level, path, text, kind)` | Preamble, every h2/h3/h4 section of `#main-text` with the page's own anchor, `kind` = body · notes · supplement. `path` is the heading trail, e.g. `3. The Status of Abduction > 3.1 Criticisms`. |
| `chunks` + `chunks_fts(title, heading, text)` | Passages of ~1,200 characters built along paragraph (then sentence) boundaries, never across sections. FTS5 with Porter stemming and diacritic folding; BM25 column weights title 2.0, heading path 1.5, text 1.0. |
| `entries_fts(title, aliases, authors, preamble)` | Entry-level matching. |
| `links(src, dst, kind, text, section)` | `related` (Related Entries list) and `inline` (body cross-references, with anchor text and the section they occur in). |
| `bib` + `bib_fts` | Bibliography items, plus a normalised `surname:year` key (handles `–––,` ditto lines) for cross-entry matching. |

Footnote markers become `[note N]` in the text; notes pages are indexed as a `notes` section and
attached automatically when a section that cites them is read. Supplements (other `.html` documents
in an entry folder, up to 12) are indexed as `supplement` sections with URLs to the supplement page.

## 5. Retrieval

- **Query parsing** keeps `"quoted phrases"`, `-exclusions`, `prefix*`; drops stopwords; quotes
  every term so user input can never produce FTS syntax errors. `mode: raw` passes FTS5 syntax through.
- **Passage search (`auto`)**: all-terms matches first (score ×1.5), then any-term matches; scores
  boosted up to 35% for entries whose title/aliases/preamble match; results diversified with a
  per-entry cap (default 3). Each hit: entry, section path, anchor, URL, score, highlighted snippet,
  and whether it matched all or only some terms.
- **Entry search** aggregates passage evidence (top three passages, decaying) and entry-field
  matches; returns each entry's best sections.
- **Resolve**: id → slug → exact title → exact alias → title/alias substring → FTS.

## 6. Graph operations

- `links`: outgoing/incoming, related flag, count of inline mentions and the sections they're in.
- `connect A B`: BFS over the undirected link graph (≤4 hops by default), all shortest paths,
  ranked to prefer edges that are inline mentions (they come with explanatory text) over bare
  related-links; every hop reports the section where the link occurs.
- `bridges A B …`: entries linked with all/most of the given entries.
- `shared-bibliography`: works cited by all given entries (by `surname:year`).

## 7. Interfaces

### MCP tools (stdio server `mcp/server.js`)

| Tool | Input | Output |
|---|---|---|
| `sep_status` | none | index counts and dates |
| `sep_search` | query, k, entries?, perEntry, full, kinds?, mode | ranked passages with URLs |
| `sep_search_entries` | query, k | ranked entries + best sections |
| `sep_resolve` | name, k | candidate ids (indexed or catalog-only) |
| `sep_get_entry` | entry | metadata, preamble, outline with anchors, related |
| `sep_read_section` | entry, section, offset, maxChars, subsections | section text + cited footnotes, paginated |
| `sep_compare` | query, entries[2–8], perEntry | side-by-side passages |
| `sep_links` | entry, direction | link neighbourhood |
| `sep_connect` | from, to, maxDepth | shortest link chains with evidence |
| `sep_bridges` | entries[2–6] | shared neighbours |
| `sep_cites` | query, entry? | bibliography matches |
| `sep_shared_bibliography` | entries[2–5] | common works |
| `sep_author` | name | entries by an SEP author |

Prompt: `sep_research_method(question)`. Entry arguments accept id, title or alias. If an entry
isn't indexed, the server fetches it on demand (one polite request plus notes/supplements);
set `SEP_ALLOW_FETCH=0` to forbid network use at query time. Tools that can fetch are annotated
`openWorldHint: true`; the rest are read-only.

Output is compact text designed for LLM consumption: citation URL first, then location, then
evidence. (The CLI's `--json` gives the structured form.)

### CLI (`bin/sep.js`)

`sync | status | search | entries | resolve | show | read | compare | links | connect | bridges | cites | shared-bib | author | eval`. See `sep --help`.

### Configuration (environment)

`SEP_DATA_DIR` (default `./data`), `SEP_CRAWL_DELAY_MS` (floor 5000), `SEP_MAX_AGE_DAYS` (cache
trust window, default 30), `SEP_ALLOW_FETCH` (default on), `SEP_USER_AGENT`.

## 8. Evaluation

`eval/questions.json` holds 11 hard, multi-entry questions (Kripke/Putnam externalism, sorites
epistemicism vs supervaluationism, IBE vs Bayesianism, Frankfurt cases vs the consequence argument,
Mary and the ability hypothesis, Gödel and mechanism, moral luck vs Kant's good will, Ship of
Theseus and constitution, Frege and attitude reports, skeptical theism, Hume vs Goodman), each with
the entries a good answer must draw on and agent-style sub-queries. `sep eval` reports recall@5/@10
for entry search on the raw question, pooled recall@10 across the sub-queries (what an agent following
the skill would see), and the graph distance between the expected entries. `eval/seed.txt` lists
the 49 entries indexed for that run (expected entries plus neighbours as distractors).

**First real run (2026-12-01, Mac, Node 24.15):** 47 entries indexed (83 requests, 0 failures; 1,110
sections, 4,999 passages, 746k words, 1,028 links, 7,580 bibliography items; 24.9 MB database).
Entry search on the raw question: mean recall@5 0.98, recall@10 1.00; pooled recall@10 1.00. In
every question the top passage came from the section a specialist would cite (e.g. *Abduction §4
Abduction versus Bayesian Confirmation Theory*; *Gödel's Incompleteness Theorems §6.3 'Gödelian'
arguments against mechanism*; *Skeptical Theism §6 Moral Objections*). Expected entries were 1–2
link hops apart. That run exposed four bugs, since fixed and covered by tests: two wrong ids in
the seed list (`prop-attitude-reports`, `identity-personal`), seed-file comments being read as
ids, preamble blockquotes being dropped, and heading levels taken from tags rather than section
numbers (moral-luck marks §4 up as `<h3>` and its subsections as anchorless `<h4>`). Caveat: with
47 entries the distractor pool is small; recall on the full 1,800-entry corpus will be lower and
should be re-measured after `sync --all`.

Unit tests (`npm test`) cover parsing (contents, entries, notes), robots rules, chunking, bibliography
keys, FTS-safe query parsing and an end-to-end store→search→read→graph round trip on fixtures
that mirror real SEP markup.

## 9. Not done yet / next steps

- **Semantic retrieval.** An optional embedding re-ranker (e.g. a local Ollama embedding model) over
  the BM25 candidate pool would help paraphrase-heavy questions. Interface: `searchPassages(..., {rerank})`.
- **Full-corpus build time.** At the mandated 5 s/request, all ≈1,800 entries plus notes and supplements is
  roughly 4–6 hours for the first build; later syncs are mostly 304s. Run `sep sync --all` overnight.
- **Archived editions** are deliberately unsupported (robots.txt).
- **Math**: TeX inside MathJax delimiters is kept as source text; formula search is literal.
- **Change tracking**: `last_modified` is stored; a `sep changes --since` command (diff against the cache) would be cheap to add.
- **Upstream**: nothing has been pushed to writeonlycode/sep-api or to any GitHub repo.
