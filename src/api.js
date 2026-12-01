// One facade used by both the CLI and the MCP server.
import { openDb } from "./store.js";
import { Indexer } from "./indexer.js";
import { config } from "./config.js";
import * as S from "./search.js";
import * as G from "./graph.js";

export class SepApi {
  constructor({ log = (m) => process.stderr.write(m + "\n"), offline = false } = {}) {
    this.db = openDb();
    this.log = log;
    this.offline = offline;
    this._indexer = null;
  }
  get indexer() {
    return (this._indexer ||= new Indexer(this.db, { log: this.log, offline: this.offline }));
  }

  /** Turn a user-supplied name into an entry id, indexing it on demand if allowed. */
  async ensure(nameOrId) {
    const cands = S.resolve(this.db, nameOrId, { k: 5 });
    if (!cands.length) {
      const e = new Error(`no SEP entry matches "${nameOrId}". Try sep_resolve or sep_search_entries.`);
      e.code = "NOT_FOUND";
      throw e;
    }
    const c = cands[0];
    if (!c.indexed) {
      if (this.offline || !config.allowOnDemandFetch) {
        const e = new Error(`"${c.id}" exists on the SEP but is not in the local index (on-demand fetching is off). Run: sep sync --entries ${c.id}`);
        e.code = "NOT_INDEXED";
        throw e;
      }
      this.log(`indexing ${c.id} on demand (polite fetch)`);
      await this.indexer.indexEntry(c.id);
    }
    return c.id;
  }

  status() { return S.status(this.db); }
  search(q, o) { return S.searchPassages(this.db, q, o); }
  searchEntries(q, o) { return S.searchEntries(this.db, q, o); }
  resolve(n, o) { return S.resolve(this.db, n, o); }
  async entry(n) { return S.getEntry(this.db, await this.ensure(n)); }
  async read(n, ref, o) { return S.readSection(this.db, await this.ensure(n), ref, o); }
  async compare(q, names, o) {
    const ids = [];
    for (const n of names) ids.push(await this.ensure(n));
    return S.compare(this.db, q, ids, o);
  }
  async searchIn(n, q, o) { return S.searchPassages(this.db, q, { ...o, entries: [await this.ensure(n)] }); }
  bibliography(q, o) { return S.searchBibliography(this.db, q, o); }
  author(n) { return S.entriesByAuthor(this.db, n); }
  async neighbors(n, o) { return G.neighbors(this.db, await this.ensure(n), o); }
  async connect(a, b, o) { return G.connect(this.db, await this.ensure(a), await this.ensure(b), o); }
  async bridges(names, o) {
    const ids = [];
    for (const n of names) ids.push(await this.ensure(n));
    return G.bridges(this.db, ids, o);
  }
  async sharedBibliography(names, o) {
    const ids = [];
    for (const n of names) ids.push(await this.ensure(n));
    return G.sharedBibliography(this.db, ids, o);
  }
}
