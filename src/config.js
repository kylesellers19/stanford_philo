// Central configuration. Everything can be overridden with environment variables.
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const config = {
  root: ROOT,
  baseUrl: process.env.SEP_BASE_URL || "https://plato.stanford.edu",
  dataDir: process.env.SEP_DATA_DIR || path.join(ROOT, "data"),
  // robots.txt asks for crawl-delay: 5. We never go below that, whatever the env says.
  crawlDelayMs: Math.max(5000, Number(process.env.SEP_CRAWL_DELAY_MS || 5000)),
  // Deliberately generic: no personal details in outbound requests.
  userAgent:
    process.env.SEP_USER_AGENT ||
    "TioGlock-SEP-indexer/0.1 (personal research index; honours robots.txt crawl-delay)",
  // How long a cached page is trusted before a conditional re-fetch (If-Modified-Since / ETag).
  maxAgeDays: Number(process.env.SEP_MAX_AGE_DAYS || 30),
  // Whether the MCP server may fetch an entry that is not yet indexed (one polite request).
  allowOnDemandFetch: process.env.SEP_ALLOW_FETCH !== "0",
  requestTimeoutMs: 30000,
};

export const dbPath = () => path.join(config.dataDir, "sep.sqlite");
export const cacheDir = () => path.join(config.dataDir, "html");
