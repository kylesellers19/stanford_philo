// Compact, citation-first text renderings for LLM consumption (MCP) and terminals (CLI).
const cite = (url) => `<${url}>`;

export function fmtPassages(hits, { full = false } = {}) {
  if (!hits.length) return "No passages matched. Try fewer or different terms, synonyms, or sep_search_entries.";
  return hits
    .map((h, i) => {
      const body = full && h.text ? h.text : h.snippet;
      return `${i + 1}. ${h.title} — ${h.section}${h.kind !== "body" ? ` [${h.kind}]` : ""}\n   ${cite(h.url)}  (entry: ${h.entry}, anchor: ${h.anchor}, score ${h.score}${h.matched === "some" ? ", partial match" : ""})\n   ${body.replace(/\n+/g, "\n   ")}`;
    })
    .join("\n\n");
}

export function fmtEntries(rows) {
  if (!rows.length) return "No entries matched.";
  return rows
    .map((r, i) => `${i + 1}. ${r.title} (${r.entry}) — ${r.authors.join("; ")}${r.lastModified ? `, rev. ${r.lastModified}` : ""}\n   ${cite(r.url)}\n   best sections: ${r.bestSections.map((s) => `${s.section} [#${s.anchor}]`).join(" | ") || "(title/preamble match)"}`)
    .join("\n");
}

export function fmtEntry(e) {
  const outline = e.outline
    .map((s) => `${"  ".repeat(Math.max(0, s.level - 2))}- ${s.heading} [${s.anchor}]${s.kind !== "body" ? ` (${s.kind})` : ""} ${Math.round(s.chars / 100) / 10}k chars`)
    .join("\n");
  return [
    `# ${e.title} (${e.id})`,
    `Authors: ${e.authors.join("; ")} | ${e.pubinfo || ""} | ~${e.words} words | ${e.bibliographyItems} bibliography items`,
    `URL: ${e.url}`,
    e.aliases.length ? `Also listed under: ${e.aliases.join("; ")}` : null,
    "",
    "## Preamble",
    e.preamble,
    "",
    "## Outline (read a section with sep_read_section using the anchor in brackets)",
    outline,
    "",
    `## Related entries\n${e.related.map((r) => `${r.label} (${r.id})`).join("; ")}`,
  ].filter((x) => x !== null).join("\n");
}

export function fmtSection(r) {
  if (r.error) return `${r.error}\nAvailable sections:\n${r.available.map((s) => `- ${s.heading} [${s.anchor}]`).join("\n")}`;
  const head = `# ${r.title} — ${r.section}\nCite: ${r.url}\n${r.subsections.length ? `(includes subsections: ${r.subsections.join("; ")})\n` : ""}`;
  const more = r.nextOffset != null ? `\n\n[… ${r.totalChars - r.nextOffset} more characters; call again with offset=${r.nextOffset}]` : "";
  const notes = r.notes.length ? `\n\n## Footnotes cited above\n${r.notes.map((n) => `[note ${n.n}] ${n.text}`).join("\n")}` : "";
  return `${head}\n${r.text}${more}${notes}`;
}

export function fmtCompare(rows) {
  return rows
    .map((r) => `## ${r.title ?? r.entry} (${r.entry})\n${r.passages.length ? fmtPassages(r.passages, { full: true }) : "No matching passage in this entry."}`)
    .join("\n\n");
}

export function fmtNeighbors(n) {
  const fmt = (list) => list.map((x) => `- ${x.title} (${x.id})${x.related ? " [related]" : ""}${x.inlineMentions ? ` [${x.inlineMentions} inline mention(s) in: ${x.inSections.join(", ")}]` : ""}`).join("\n");
  return [`# Links of ${n.title} (${n.entry})`, n.outgoing ? `## Outgoing (this entry points to)\n${fmt(n.outgoing) || "(none)"}` : null, n.incoming ? `## Incoming (indexed entries pointing here)\n${fmt(n.incoming) || "(none indexed)"}` : null]
    .filter(Boolean).join("\n\n");
}

export function fmtConnect(c) {
  if (!c.paths.length) return `No path between ${c.from} and ${c.to}. ${c.note || ""}`;
  return `Shortest connection ${c.from} → ${c.to}: ${c.length} hop(s)\n\n` + c.paths
    .map((p, i) => `${i + 1}. ${p.entries.map((e) => e.title).join(" → ")}\n` + p.hops.map((h) => `   ${h.from} → ${h.to}: ` + h.evidence.map((e) => `${e.kind}${e.anchorText ? ` "${e.anchorText}"` : ""}${e.section ? ` in ${e.linkFrom}#${e.section}` : ` (from ${e.linkFrom})`}`).join("; ")).join("\n"))
    .join("\n\n");
}

export function fmtBridges(rows) {
  if (!rows.length) return "No shared neighbours found.";
  return rows.map((r) => `- ${r.title} (${r.id}) — linked with ${r.linkedTo.join(", ")}${r.indexed ? "" : " [not indexed yet]"}`).join("\n");
}

export function fmtBib(rows) {
  if (!rows.length) return "No bibliography items matched.";
  return rows.map((r) => `- ${r.title} (${r.entry}): ${r.citation}`).join("\n");
}

export function fmtShared(s) {
  if (!s.shared.length) return `No shared works found between ${s.entries.join(", ")}. ${s.note || ""}`;
  return `${s.count} works cited by all of ${s.entries.join(", ")}:\n` + s.shared.map((x) => `- ${x.citation}`).join("\n");
}

export function fmtResolve(rows) {
  if (!rows.length) return "No matching entry.";
  return rows.map((r) => `- ${r.title} (${r.id}) [${r.match}]${r.indexed ? "" : " not indexed yet"} ${r.url}`).join("\n");
}

export function fmtAuthor(rows) {
  if (!rows.length) return "No entries by that author in the catalog.";
  return rows.map((r) => `- ${r.title} (${r.id}) — ${r.authors.join(", ")}${r.indexed ? "" : " [not indexed]"}`).join("\n");
}

export function fmtStatus(s) {
  const d = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "never");
  return `Catalog: ${s.catalogEntries} entries (${s.aliases} aliases). Indexed: ${s.indexedEntries} entries, ${s.sections} sections, ${s.passages} passages, ${s.words.toLocaleString()} words, ${s.links} links, ${s.bibliographyItems} bibliography items. Indexed between ${d(s.oldestIndexed)} and ${d(s.newestIndexed)}.`;
}
