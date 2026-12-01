# Tio Glock: SEP Research Index

Search and study the **Stanford Encyclopedia of Philosophy** from a local, full-text index,
built for answering hard, multi-entry questions with section-level citations.

- **MCP server** (`mcp/server.js`): 13 research tools for Claude or any MCP client.
- **CLI** (`bin/sep.js`): the same tools in a terminal, plus indexing and evaluation.
- **Skill** (`skills/sep-research/SKILL.md`): the research method for thorny questions (also served as an MCP prompt).
- **Spec** ([SPEC.md](SPEC.md)): design, data model, policies, evaluation.

Started from [writeonlycode/sep-api](https://github.com/writeonlycode/sep-api) (MIT), which scraped
titles, authors, dates and preambles into MongoDB behind a REST API. This version keeps its
selectors and table-of-contents scraping, and replaces the rest: full entry text split into sections and passages,
footnotes, supplements, bibliographies, the cross-reference graph, SQLite FTS5 search with no
external database, and robots.txt-compliant fetching. Archived editions are no longer scraped
because robots.txt disallows `/archives/`.

## Requirements

Node.js **22.13+** (uses the built-in `node:sqlite`). No database server, no native modules.

## Quick start

```bash
npm install
npm test                                  # parser/search unit tests (offline)

node bin/sep.js sync --catalog            # entry list + aliases (1 request)
node bin/sep.js sync --seed eval/seed.txt # the evaluation set (~10 min at 5 s/request)
node bin/sep.js eval                      # retrieval checks on 11 hard questions

node bin/sep.js entries "inference to the best explanation and Bayesianism"
node bin/sep.js search '"higher-order vagueness" supervaluationism' -k 5
node bin/sep.js show abduction
node bin/sep.js read abduction 4
node bin/sep.js connect frege prop-attitude-reports
node bin/sep.js compare "good will without qualification" kant-moral moral-luck
node bin/sep.js cites "Frankfurt 1969"
```

Index everything (≈1,800 entries; first build takes several hours because the SEP asks for 5 s
between requests, and later re-syncs are mostly cheap 304s):

```bash
node bin/sep.js sync --all --fresh-days 30
```

Topic corpora: `sync --entries vagueness,sorites-paradox --follow 1` adds entries one
"Related Entries" hop out.

## Use it from Claude

Claude Code:

```bash
claude mcp add sep -- node "$PWD/mcp/server.js"
mkdir -p ~/.claude/skills && cp -R skills/sep-research ~/.claude/skills/
```

Claude Desktop (`claude_desktop_config.json`):

```json
{ "mcpServers": { "sep": { "command": "node", "args": ["/ABSOLUTE/PATH/Tio_Glock/mcp/server.js"] } } }
```

Then ask, e.g., *"Using the SEP tools, do Frankfurt-style cases undermine the consequence argument?"*
The server fetches any entry that isn't indexed yet, politely and only when it's needed (`SEP_ALLOW_FETCH=0` turns that off).

## Rules this tool follows (please keep them)

The SEP's Terms of Use allow crawling for indexing and copies on your own devices, but not public
redistribution. Keep `data/` private (it is git-ignored), don't host the index or MCP server publicly,
and link to the SEP rather than reproducing it. See SPEC.md §3.

## Layout

```
src/   config, fetcher (robots + throttle + cache), parse, store (SQLite/FTS5), indexer, search, graph, api, format, cli
bin/   sep CLI entry point
mcp/   MCP stdio server
skills/sep-research/SKILL.md
eval/  questions.json, seed.txt, run.js
test/  unit tests + fixtures
upstream/  the original sep-api scraper and models, kept for reference
```
