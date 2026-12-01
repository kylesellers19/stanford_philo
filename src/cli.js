
// sep: command-line interface to the local SEP research index.
import fs from "node:fs";
import { parseArgs } from "node:util";
import { SepApi } from "./api.js";
import * as F from "./format.js";


const HELP = `sep — search and study the Stanford Encyclopedia of Philosophy from a local index

Indexing (polite: one request per 5 s, cached, robots.txt honoured):
  sep sync --catalog                      fetch contents.html (entry list + aliases)
  sep sync --entries frege,vagueness      index specific entries (ids or names)
  sep sync --seed eval/seed.txt [--follow 1]   index ids listed in a file, plus related entries N hops out
  sep sync --all [--fresh-days 30]        index everything (~1,800 entries; several hours at 5 s/request)
     flags: --no-notes --no-supplements --limit N --offline
  sep status

Research:
  sep search "<query>" [-k 10] [--in id1,id2] [--full] [--mode auto|and|or|raw]
  sep entries "<query>" [-k 10]           which entries are most about this
  sep resolve "<name>"                    id / title / alias lookup
  sep show <entry>                        metadata, preamble, outline, related
  sep read <entry> [section] [--offset N] [--max 12000]
  sep compare "<query>" <entry> <entry> [...]
  sep links <entry> [--in|--out]
  sep connect <entryA> <entryB>
  sep bridges <entry> <entry> [...]
  sep cites "<author or work>" [--in entry]
  sep shared-bib <entry> <entry>
  sep author "<name>"
  sep eval [--file eval/questions.json]  retrieval checks on hard questions

Global: --json for machine-readable output. Data lives in ./data (override with SEP_DATA_DIR).
MCP server: node mcp/server.js`;

const { values: o, positionals: pos } = parseArgs({
  allowPositionals: true,
  options: {
    k: { type: "string", short: "k" },
    in: { type: "string" },
    full: { type: "boolean" },
    mode: { type: "string" },
    json: { type: "boolean" },
    offset: { type: "string" },
    max: { type: "string" },
    out: { type: "boolean" },
    catalog: { type: "boolean" },
    entries: { type: "string" },
    seed: { type: "string" },
    follow: { type: "string" },
    all: { type: "boolean" },
    "fresh-days": { type: "string" },
    "no-notes": { type: "boolean" },
    "no-supplements": { type: "boolean" },
    limit: { type: "string" },
    offline: { type: "boolean" },
    file: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

const [cmd, ...args] = pos;
if (!cmd || o.help) {
  console.log(HELP);
  process.exit(0);
}
const api = new SepApi({ offline: !!o.offline });
const out = (data, fmt) => console.log(o.json ? JSON.stringify(data, null, 2) : fmt(data));
const list = (s) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : null);
const k = o.k ? Number(o.k) : undefined;

async function resolveIds(names) {
  const ids = [];
  for (const n of names) {
    const c = api.resolve(n)[0];
    ids.push(c ? c.id : n);
  }
  return ids;
}

try {
  switch (cmd) {
    case "sync": {
      const ix = api.indexer;
      const needCatalog = o.catalog || o.all || api.status().catalogEntries === 0;
      if (needCatalog) await ix.syncCatalog({ maxAgeDays: o.catalog ? 0 : 7 });
      let ids = null;
      if (o.entries) ids = await resolveIds(list(o.entries));
      if (o.seed) ids = [...(ids || []), ...fs.readFileSync(o.seed, "utf8").split(/\r?\n/).flatMap((line) => line.replace(/#.*/, "").split(/[\s,]+/)).map((s) => s.trim()).filter(Boolean)];
      if (!ids && !o.all) break;
      const r = await ix.sync({
        ids,
        follow: Number(o.follow || 0),
        notes: !o["no-notes"],
        supplements: !o["no-supplements"],
        skipIndexedWithinDays: o["fresh-days"] != null ? Number(o["fresh-days"]) : null,
        limit: o.limit ? Number(o.limit) : Infinity,
      });
      if (r.failed.length) console.log(`Failed: ${r.failed.map((f) => `${f.id} (${f.error})`).join(", ")}`);
      console.log(F.fmtStatus(api.status()));
      break;
    }
    case "status":
      out(api.status(), F.fmtStatus);
      break;
    case "search": {
      const entries = o.in ? await resolveIds(list(o.in)) : null;
      out(api.search(args.join(" "), { k, entries, full: o.full, mode: o.mode }), (h) => F.fmtPassages(h, { full: o.full }));
      break;
    }
    case "entries":
      out(api.searchEntries(args.join(" "), { k }), F.fmtEntries);
      break;
    case "resolve":
      out(api.resolve(args.join(" "), { k: k || 8 }), F.fmtResolve);
      break;
    case "show":
      out(await api.entry(args.join(" ")), F.fmtEntry);
      break;
    case "read":
      out(await api.read(args[0], args.slice(1).join(" ") || "preamble", { offset: Number(o.offset || 0), maxChars: Number(o.max || 12000) }), F.fmtSection);
      break;
    case "compare":
      out(await api.compare(args[0], args.slice(1)), F.fmtCompare);
      break;
    case "links":
      out(await api.neighbors(args.join(" "), { direction: o.in ? "in" : o.out ? "out" : "both" }), F.fmtNeighbors);
      break;
    case "connect":
      out(await api.connect(args[0], args[1]), F.fmtConnect);
      break;
    case "bridges":
      out(await api.bridges(args), F.fmtBridges);
      break;
    case "cites":
      out(api.bibliography(args.join(" "), { entry: o.in ? (await resolveIds([o.in]))[0] : null, k }), F.fmtBib);
      break;
    case "shared-bib":
      out(await api.sharedBibliography(args), F.fmtShared);
      break;
    case "author":
      out(api.author(args.join(" ")), F.fmtAuthor);
      break;
    case "eval": {
      const { runEval } = await import("../eval/run.js");
      await runEval(api, { file: o.file, json: o.json });
      break;
    }
    default:
      console.error(`unknown command "${cmd}"\n\n${HELP}`);
      process.exit(2);
  }
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
