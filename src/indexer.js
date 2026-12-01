// Crawl (politely) and index SEP entries into the local store.
import { PoliteFetcher } from "./fetcher.js";
import { parseContents, parseEntry, parseNotes, parseSupplement } from "./parse.js";
import { storeEntry, upsertCatalog } from "./store.js";

export class Indexer {
  constructor(db, { log = (m) => process.stderr.write(m + "\n"), offline = false, fetcher } = {}) {
    this.db = db;
    this.log = log;
    this.fetcher = fetcher || new PoliteFetcher({ log, offline });
  }

  async syncCatalog({ maxAgeDays = 7 } = {}) {
    const { body } = await this.fetcher.get("/contents.html", { maxAgeMs: maxAgeDays * 86400e3 });
    const cat = parseContents(body);
    if (cat.entries.length < 100) throw new Error(`contents.html parsed to only ${cat.entries.length} entries; refusing to overwrite catalog`);
    upsertCatalog(this.db, cat);
    this.log(`catalog: ${cat.entries.length} entries, ${cat.aliases.length} cross-reference aliases`);
    return cat;
  }

  async indexEntry(id, { notes = true, supplements = true, maxAgeDays } = {}) {
    const opts = maxAgeDays != null ? { maxAgeMs: maxAgeDays * 86400e3 } : {};
    const { body, fromCache } = await this.fetcher.get(`/entries/${id}/`, opts);
    const entry = parseEntry(body, id);
    if (!entry.title || entry.sections.length === 0) throw new Error(`entry ${id} parsed without content (page layout changed?)`);
    const extra = {};
    if (notes && entry.hasNotes) {
      try {
        extra.notes = parseNotes((await this.fetcher.get(`/entries/${id}/notes.html`, opts)).body);
      } catch (e) {
        this.log(`  notes for ${id}: ${e.message}`);
      }
    }
    if (supplements && entry.supplements.length) {
      extra.supplements = [];
      for (const s of entry.supplements.slice(0, 12)) {
        try {
          const sup = parseSupplement((await this.fetcher.get(`/entries/${id}/${s.file}`, opts)).body, s.file);
          extra.supplements.push({ file: s.file, ...sup, title: s.label || sup.title });
        } catch (e) {
          this.log(`  supplement ${id}/${s.file}: ${e.message}`);
        }
      }
    }
    storeEntry(this.db, entry, extra);
    return { entry, fromCache, notes: extra.notes?.length || 0, supplements: extra.supplements?.length || 0 };
  }

  /**
   * ids: explicit list, or null for every catalog entry.
   * follow: also index entries linked from "Related Entries" this many hops out.
   * skipIndexedWithinDays: don't re-process entries indexed more recently than this.
   */
  async sync({ ids = null, follow = 0, notes = true, supplements = true, skipIndexedWithinDays = null, limit = Infinity, maxAgeDays } = {}) {
    const catalog = new Set(this.db.prepare("SELECT id FROM catalog").all().map((r) => r.id));
    let queue = ids ? [...ids] : [...catalog].sort();
    const unknown = queue.filter((id) => catalog.size && !catalog.has(id));
    if (unknown.length) {
      // Don't spend requests on ids the table of contents doesn't list.
      this.log(`skipping ids not in contents.html (typo or alias? try \`sep resolve\`): ${unknown.join(", ")}`);
      queue = queue.filter((id) => !unknown.includes(id));
    }
    const seen = new Set();
    const failed = [];
    let done = 0;
    for (let hop = 0; hop <= follow && queue.length; hop++) {
      const next = [];
      for (const id of queue) {
        if (seen.has(id) || done >= limit) continue;
        seen.add(id);
        if (skipIndexedWithinDays != null) {
          const row = this.db.prepare("SELECT indexed_at FROM entries WHERE id = ?").get(id);
          if (row && Date.now() - row.indexed_at < skipIndexedWithinDays * 86400e3) {
            if (hop < follow) next.push(...this.db.prepare("SELECT dst FROM links WHERE src = ? AND kind='related'").all(id).map((r) => r.dst));
            continue;
          }
        }
        try {
          const t0 = Date.now();
          const r = await this.indexEntry(id, { notes, supplements, maxAgeDays });
          done++;
          this.log(`[${done}] ${id}: ${r.entry.sections.length} sections, ${r.notes} notes, ${r.supplements} supplements${r.fromCache ? " (cache)" : ""} ${Date.now() - t0}ms`);
          if (hop < follow) next.push(...r.entry.related.map((x) => x.id));
        } catch (e) {
          failed.push({ id, error: e.message });
          this.log(`FAILED ${id}: ${e.message}`);
        }
      }
      queue = next.filter((id) => !seen.has(id) && (!catalog.size || catalog.has(id)));
    }
    this.log(`sync done: ${done} indexed, ${failed.length} failed; network requests ${this.fetcher.stats.network}, 304s ${this.fetcher.stats.notModified}, cache hits ${this.fetcher.stats.cacheHits}`);
    return { done, failed, stats: this.fetcher.stats };
  }
}
