---
name: sep-research
description: Answer hard philosophy questions from the Stanford Encyclopedia of Philosophy using the sep_* MCP tools (or the `sep` CLI) — decompose, search, read, follow links, compare entries and cite sections.
---

# Researching thorny questions with the SEP index

Use this when a question needs the Stanford Encyclopedia of Philosophy (SEP), especially when it
spans several entries, asks how positions relate, asks who argued what, or asks whether an
objection works. The tools search a local index of real SEP text; every result carries a URL with a
section anchor. Answers must rest on what the passages say, cited by those URLs.

## Tools (MCP names; CLI equivalents in brackets)

| Need | Tool |
|---|---|
| Which entries cover X? | `sep_search_entries` [`sep entries`] |
| Find passages about X | `sep_search` [`sep search`], optionally `entries=[...]` to search inside chosen entries |
| Name → entry id ("Kripke", "Twin Earth", "actualism") | `sep_resolve` [`sep resolve`], `sep_author` |
| Overview + outline of an entry | `sep_get_entry` [`sep show`] |
| Read a section (with its footnotes) | `sep_read_section` [`sep read`] |
| Same question inside several entries | `sep_compare` [`sep compare`] |
| What does an entry link to / get linked from | `sep_links` [`sep links`] |
| How are two topics connected | `sep_connect` [`sep connect`], `sep_bridges` [`sep bridges`] |
| Who cites a work / shared literature | `sep_cites` [`sep cites`], `sep_shared_bibliography` |
| Index size and freshness | `sep_status` |

## Method

1. **Decompose.** Write the 2–5 sub-questions the answer depends on (definitions, the positions in play,
   the key arguments, objections and replies, how they connect). Thorny questions usually hide a
   bridge question ("does X's view of A commit them on B?").
2. **Map the territory first.** Run `sep_search_entries` for the whole question and for each sub-question.
   Resolve named people, doctrines and thought experiments with `sep_resolve`; the SEP often files a
   topic under another title (contents.html aliases are indexed).
3. **Search with several phrasings.** BM25 is lexical: use the field's own vocabulary and synonyms
   ("rigid designator" / "rigidity", "epistemicism" / "epistemic view of vagueness", "Gettier case").
   Quote exact phrases (`"inference to the best explanation"`). Partial matches are labelled; prefer
   passages that match all terms. Use `entries=[...]` to search inside the entries you've chosen.
4. **Read, don't skim.** Snippets are for routing. Before relying on a claim, `sep_read_section` the
   section (follow `nextOffset` for long ones). Read the preamble via `sep_get_entry` for each entry
   you'll lean on, since it states the entry's scope and stance.
5. **Follow the graph for cross-entry questions.** `sep_connect A B` shows the shortest chains of SEP
   cross-references with the section where each link occurs; read those sections, as they are where
   authors explain the connection. `sep_bridges` finds entries linked to all of your entries, which
   are often the survey you need.
6. **Compare when positions differ.** `sep_compare` runs one query inside several entries side by side.
   Different SEP authors sometimes characterise the same view differently; note it explicitly.
7. **Check the literature trail.** `sep_cites` shows which entries discuss a given work, which is useful for
   "who responds to Frankfurt 1969?" `sep_shared_bibliography` shows the common literature of two entries.
8. **Answer with discipline.**
   - Cite every substantive claim with the section URL from the tools.
   - Separate (a) what the entry *reports* others argue, (b) the entry author's own assessment,
     (c) your own synthesis. Mark (c) as yours.
   - Give the entry's revision date when currency matters (SEP entries are revised at different times).
   - Say what the SEP does not settle, and where you found no coverage.
   - Quote sparingly and briefly (SEP content is copyrighted; link rather than reproduce).

## Stopping rule

Stop searching when every sub-question has at least one read (not just snippet) source, or when two
more differently-phrased searches turn up nothing new. If an entry you need is not indexed, the
MCP server can fetch it on demand (one polite request); with on-demand fetching off, say which entry
to `sep sync`.
