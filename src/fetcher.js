// Polite, cached HTTP fetcher for plato.stanford.edu.
//
// - Reads robots.txt once and refuses Disallow'ed paths (notably /archives/ and /search/).
// - Waits at least max(config.crawlDelayMs, robots crawl-delay) between network requests.
// - Caches every page on disk and revalidates with If-None-Match / If-Modified-Since,
//   so re-syncs mostly cost 304s instead of full downloads.
// - Backs off on 429 / 5xx, honouring Retry-After.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config, cacheDir } from "./config.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseRobots(text) {
  const rules = { disallow: [], allow: [], crawlDelay: null };
  let groupAgents = [];
  let inGroupBody = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      if (inGroupBody) { groupAgents = []; inGroupBody = false; }
      groupAgents.push(val.toLowerCase());
      continue;
    }
    // A crawl-delay before any user-agent line applies globally (that is how SEP writes it).
    if (key === "crawl-delay") {
      if (groupAgents.length === 0 || groupAgents.includes("*")) rules.crawlDelay = Number(val) || rules.crawlDelay;
      continue;
    }
    inGroupBody = true;
    if (!groupAgents.includes("*")) continue;
    if (key === "disallow" && val) rules.disallow.push(val);
    if (key === "allow" && val) rules.allow.push(val);
  }
  return rules;
}

export function isAllowed(rules, urlPath) {
  // Longest-match semantics, case-sensitive, as in RFC 9309.
  let best = { len: -1, allow: true };
  for (const p of rules.allow) if (urlPath.startsWith(p) && p.length > best.len) best = { len: p.length, allow: true };
  for (const p of rules.disallow) if (urlPath.startsWith(p) && p.length > best.len) best = { len: p.length, allow: false };
  // SEP lists every capitalisation of /archives/; treat the whole family as disallowed.
  if (/^\/archives\//i.test(urlPath)) return false;
  return best.allow;
}

export class PoliteFetcher {
  constructor({ fetchImpl = globalThis.fetch, log = () => {}, offline = false } = {}) {
    this.fetchImpl = fetchImpl;
    this.log = log;
    this.offline = offline;
    this.lastRequestAt = 0;
    this.rules = null;
    this.stats = { network: 0, notModified: 0, cacheHits: 0, bytes: 0 };
    fs.mkdirSync(cacheDir(), { recursive: true });
  }

  delayMs() {
    const robots = this.rules?.crawlDelay ? this.rules.crawlDelay * 1000 : 0;
    return Math.max(config.crawlDelayMs, robots);
  }

  cachePaths(urlPath) {
    const safe = urlPath.replace(/^\//, "").replace(/\/$/, "/index.html").replace(/[^A-Za-z0-9._/-]/g, "_");
    const file = path.join(cacheDir(), safe || "index.html");
    if (!file.startsWith(cacheDir())) {
      const h = crypto.createHash("sha1").update(urlPath).digest("hex");
      return { body: path.join(cacheDir(), h + ".html"), meta: path.join(cacheDir(), h + ".meta.json") };
    }
    return { body: file, meta: file + ".meta.json" };
  }

  readCache(urlPath) {
    const p = this.cachePaths(urlPath);
    if (!fs.existsSync(p.body) || !fs.existsSync(p.meta)) return null;
    return { body: fs.readFileSync(p.body, "utf8"), meta: JSON.parse(fs.readFileSync(p.meta, "utf8")) };
  }

  writeCache(urlPath, body, meta) {
    const p = this.cachePaths(urlPath);
    fs.mkdirSync(path.dirname(p.body), { recursive: true });
    fs.writeFileSync(p.body, body);
    fs.writeFileSync(p.meta, JSON.stringify(meta));
  }

  async throttle() {
    const wait = this.lastRequestAt + this.delayMs() - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastRequestAt = Date.now();
  }

  async rawGet(urlPath, headers = {}) {
    await this.throttle();
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), config.requestTimeoutMs);
    try {
      this.stats.network++;
      return await this.fetchImpl(config.baseUrl + urlPath, {
        headers: { "User-Agent": config.userAgent, Accept: "text/html,text/plain", ...headers },
        signal: ctrl.signal,
        redirect: "follow",
      });
    } finally {
      clearTimeout(t);
    }
  }

  async loadRobots() {
    if (this.rules) return this.rules;
    const cached = this.readCache("/robots.txt");
    const fresh = cached && Date.now() - cached.meta.fetchedAt < 86400e3;
    if (fresh || (cached && this.offline)) {
      this.rules = parseRobots(cached.body);
      return this.rules;
    }
    if (this.offline) {
      this.rules = parseRobots("Disallow: /archives/\nDisallow: /search/\ncrawl-delay: 5");
      return this.rules;
    }
    const res = await this.rawGet("/robots.txt");
    const text = res.ok ? await res.text() : "";
    this.writeCache("/robots.txt", text, { fetchedAt: Date.now(), status: res.status });
    this.rules = parseRobots(text);
    this.log(`robots.txt: crawl-delay ${this.rules.crawlDelay ?? "none"}s, ${this.rules.disallow.length} disallow rules`);
    return this.rules;
  }

  /**
   * Get a page by site-relative path. Returns { body, status, fromCache }.
   * maxAgeMs: trust the cache without revalidating if younger than this.
   */
  async get(urlPath, { maxAgeMs = config.maxAgeDays * 86400e3 } = {}) {
    const rules = await this.loadRobots();
    if (!isAllowed(rules, urlPath)) throw new Error(`robots.txt disallows ${urlPath}; not fetching`);
    const cached = this.readCache(urlPath);
    if (cached && (this.offline || Date.now() - cached.meta.fetchedAt < maxAgeMs)) {
      this.stats.cacheHits++;
      return { body: cached.body, status: cached.meta.status ?? 200, fromCache: true };
    }
    if (this.offline) throw new Error(`offline mode and ${urlPath} is not cached`);

    const headers = {};
    if (cached?.meta.etag) headers["If-None-Match"] = cached.meta.etag;
    if (cached?.meta.lastModified) headers["If-Modified-Since"] = cached.meta.lastModified;

    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await this.rawGet(urlPath, headers);
      if (res.status === 304 && cached) {
        this.stats.notModified++;
        this.writeCache(urlPath, cached.body, { ...cached.meta, fetchedAt: Date.now() });
        return { body: cached.body, status: 200, fromCache: true };
      }
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get("retry-after"));
        const backoff = Number.isFinite(ra) && ra > 0 ? ra * 1000 : this.delayMs() * 2 ** (attempt + 1);
        this.log(`HTTP ${res.status} for ${urlPath}; backing off ${Math.round(backoff / 1000)}s`);
        await sleep(backoff);
        continue;
      }
      const body = await res.text();
      this.stats.bytes += body.length;
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} for ${urlPath}`);
        err.status = res.status;
        throw err;
      }
      this.writeCache(urlPath, body, {
        fetchedAt: Date.now(),
        status: res.status,
        etag: res.headers.get("etag"),
        lastModified: res.headers.get("last-modified"),
      });
      return { body, status: res.status, fromCache: false };
    }
    throw new Error(`gave up on ${urlPath} after repeated 429/5xx responses`);
  }
}
