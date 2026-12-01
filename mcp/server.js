#!/usr/bin/env node
// MCP server (stdio) exposing the local SEP index as research tools.
import "../src/quiet.js";
const { McpServer } = await import("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
const { z } = await import("zod");
const fs = await import("node:fs");
const { SepApi } = await import("../src/api.js");
const F = await import("../src/format.js");

const api = new SepApi({ log: (m) => process.stderr.write(`[sep] ${m}\n`) });
const server = new McpServer(
  { name: "sep-research", version: "0.1.0" },
  {
    instructions:
      "Tools over a local full-text index of the Stanford Encyclopedia of Philosophy. Start with sep_search_entries / sep_search, " +
      "read sections with sep_read_section before relying on them, use sep_connect / sep_bridges for cross-entry questions, and cite the section URLs returned. " +
      "Entry arguments accept ids (e.g. 'frege'), titles or aliases. The 'sep_research_method' prompt has a full method for hard questions.",
  }
);

const text = (t) => ({ content: [{ type: "text", text: t }] });
const wrap = (fn) => async (args) => {
  try {
    return text(await fn(args));
  } catch (e) {
    return { ...text(`Error: ${e.message}`), isError: true };
  }
};
const entryArg = z.string().describe("Entry id (e.g. 'frege'), title, or alias");
const ro = { readOnlyHint: true, openWorldHint: false };

server.registerTool("sep_status", { title: "Index status", description: "How much of the SEP is indexed locally and how fresh it is.", inputSchema: {}, annotations: ro },
  wrap(async () => F.fmtStatus(api.status())));

server.registerTool("sep_search", {
  title: "Search SEP passages",
  description: "Full-text (BM25) search over SEP passages. Returns ranked passages with entry, section path, citation URL and a snippet ([[highlighted]]). " +
    "Supports \"quoted phrases\", -exclusions and prefix*. Results are diversified across entries (perEntry cap). Use entries=[...] to search inside specific entries.",
  inputSchema: {
    query: z.string().describe("Search terms; use the field's vocabulary. Natural-language questions work (stopwords are dropped)."),
    k: z.number().int().min(1).max(50).default(10),
    entries: z.array(z.string()).optional().describe("Restrict to these entry ids"),
    perEntry: z.number().int().min(1).max(20).default(3).describe("Max passages per entry"),
    full: z.boolean().default(false).describe("Return full passage text instead of snippets"),
    kinds: z.array(z.enum(["body", "notes", "supplement"])).optional(),
    mode: z.enum(["auto", "and", "or", "raw"]).default("auto").describe("auto: all-terms matches first, then partial; raw: SQLite FTS5 syntax"),
  },
  annotations: ro,
}, wrap(async (a) => {
  const ids = a.entries ? await Promise.all(a.entries.map((e) => api.ensure(e))) : null;
  return F.fmtPassages(api.search(a.query, { ...a, entries: ids }), { full: a.full });
}));

server.registerTool("sep_search_entries", {
  title: "Find relevant SEP entries",
  description: "Entry-level search: which SEP entries are most about this topic? Combines title/alias/preamble matches with passage evidence and lists each entry's best sections.",
  inputSchema: { query: z.string(), k: z.number().int().min(1).max(40).default(10) },
  annotations: ro,
}, wrap(async (a) => F.fmtEntries(api.searchEntries(a.query, a))));

server.registerTool("sep_resolve", {
  title: "Resolve a name to SEP entries",
  description: "Map a name, title, alias or id to SEP entry ids, including entries in the catalog that are not indexed yet (e.g. 'Twin Earth', 'actualism', 'Kant moral').",
  inputSchema: { name: z.string(), k: z.number().int().min(1).max(20).default(6) },
  annotations: ro,
}, wrap(async (a) => F.fmtResolve(api.resolve(a.name, a))));

server.registerTool("sep_get_entry", {
  title: "Entry overview",
  description: "Metadata, revision dates, preamble, full section outline (with anchors) and related entries for one SEP entry. Fetches the entry on demand if it is not indexed.",
  inputSchema: { entry: entryArg },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, wrap(async (a) => F.fmtEntry(await api.entry(a.entry))));

server.registerTool("sep_read_section", {
  title: "Read a section",
  description: "Read a section of an entry (by anchor, number like '3.2', or heading text), including its subsections and the footnotes it cites. Long sections paginate: pass offset=nextOffset.",
  inputSchema: {
    entry: entryArg,
    section: z.string().default("preamble").describe("Anchor from the outline, a section number ('2.1'), heading text, 'preamble' or 'notes'"),
    offset: z.number().int().min(0).default(0),
    maxChars: z.number().int().min(500).max(40000).default(12000),
    subsections: z.boolean().default(true),
  },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, wrap(async (a) => F.fmtSection(await api.read(a.entry, a.section, a))));

server.registerTool("sep_compare", {
  title: "Compare entries on a question",
  description: "Run the same query inside each of several entries and return their best passages side by side: useful when different entries treat the same issue.",
  inputSchema: { query: z.string(), entries: z.array(entryArg).min(2).max(8), perEntry: z.number().int().min(1).max(5).default(2) },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, wrap(async (a) => F.fmtCompare(await api.compare(a.query, a.entries, a))));

server.registerTool("sep_links", {
  title: "Entry links",
  description: "Cross-references of an entry: 'Related Entries' plus inline links in the body (with the sections they occur in), outgoing and incoming.",
  inputSchema: { entry: entryArg, direction: z.enum(["both", "out", "in"]).default("both") },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, wrap(async (a) => F.fmtNeighbors(await api.neighbors(a.entry, a))));

server.registerTool("sep_connect", {
  title: "How are two entries connected",
  description: "Shortest chains of SEP cross-references between two entries, with the section and anchor text where each link occurs: read those sections to see how the authors connect the topics.",
  inputSchema: { from: entryArg, to: entryArg, maxDepth: z.number().int().min(1).max(6).default(4) },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, wrap(async (a) => F.fmtConnect(await api.connect(a.from, a.to, a))));

server.registerTool("sep_bridges", {
  title: "Bridge entries",
  description: "Entries that link with all (or several) of the given entries, often the survey or bridging topic for a cross-entry question.",
  inputSchema: { entries: z.array(entryArg).min(2).max(6), limit: z.number().int().min(1).max(40).default(15) },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, wrap(async (a) => F.fmtBridges(await api.bridges(a.entries, a))));

server.registerTool("sep_cites", {
  title: "Search bibliographies",
  description: "Which entries cite a given author or work (searches every indexed bibliography), e.g. 'Frankfurt 1969' or 'Kripke Naming Necessity'.",
  inputSchema: { query: z.string(), entry: z.string().optional(), k: z.number().int().min(1).max(100).default(30) },
  annotations: ro,
}, wrap(async (a) => F.fmtBib(api.bibliography(a.query, { ...a, entry: a.entry ? await api.ensure(a.entry) : null }))));

server.registerTool("sep_shared_bibliography", {
  title: "Shared literature",
  description: "Works (matched by first author + year) cited in the bibliographies of all the given entries.",
  inputSchema: { entries: z.array(entryArg).min(2).max(5) },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, wrap(async (a) => F.fmtShared(await api.sharedBibliography(a.entries))));

server.registerTool("sep_author", {
  title: "Entries by SEP author",
  description: "SEP entries written by a given author (from the table of contents).",
  inputSchema: { name: z.string() },
  annotations: ro,
}, wrap(async (a) => F.fmtAuthor(api.author(a.name))));

const method = fs.readFileSync(new URL("../skills/sep-research/SKILL.md", import.meta.url), "utf8").replace(/^---[\s\S]*?---\n/, "");
server.registerPrompt("sep_research_method", {
  title: "SEP research method",
  description: "How to answer a hard, multi-entry philosophy question with these tools.",
  argsSchema: { question: z.string().describe("The question to research") },
}, ({ question }) => ({
  messages: [{ role: "user", content: { type: "text", text: `${method}\n\n---\nQuestion: ${question}\n\nFollow the method above and answer with section-level citations.` } }],
}));

await server.connect(new StdioServerTransport());
