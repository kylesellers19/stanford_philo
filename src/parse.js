// HTML -> structured data for SEP pages. Pure functions, no I/O, so they are easy to test.
//
// Builds on the selectors the original sep-api scraper used (citation_* / DCTERMS meta tags,
// #preamble, the contents.html link list) and adds the full body: sections with their anchors,
// bibliography, related entries, inline cross-references, footnotes and supplements.
import { parse as parseHtml } from "node-html-parser";

const HEADING = new Set(["H2", "H3", "H4"]);
const BLOCK = new Set(["P", "BLOCKQUOTE", "UL", "OL", "DL", "TABLE", "PRE", "FIGURE", "H5", "H6", "CENTER", "ADDRESS"]);
const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "HR", "BR", "IMG", "SVG"]);

export function cleanText(s) {
  return (s || "")
    .replace(/ /g, " ")
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Collapse a block element into readable text: lists get bullets, everything else is one paragraph.
function blockText(el) {
  if (el.tagName === "UL" || el.tagName === "OL") {
    return el
      .querySelectorAll("li")
      .filter((li) => li.parentNode === el)
      .map((li) => "- " + cleanText(li.text).replace(/\n+/g, " "))
      .join("\n");
  }
  if (el.tagName === "PRE") return el.text.trim();
  return cleanText(el.text).replace(/\n+/g, " ");
}

/** Entry id from an href like "../frege/", "../frege/#Sen", "entries/frege/", "/entries/frege/index.html". */
export function entryIdFromHref(href) {
  if (!href) return null;
  const m = href.match(/(?:^\.\.\/|(?:^|\/)entries\/)([a-z0-9][a-z0-9._-]*)\/?(?:index\.html)?(?:#([^\s]*))?$/i);
  if (!m) return null;
  return { id: m[1].toLowerCase(), anchor: m[2] || null };
}

/** contents.html -> { entries: [{id,title,authors}], aliases: [{alias,id}] } */
export function parseContents(html) {
  const root = parseHtml(html);
  const content = root.querySelector("#content") || root;
  const entries = new Map();
  const aliases = [];
  for (const li of content.querySelectorAll("li")) {
    // Only this <li>'s own text, not that of nested lists.
    const own = li.childNodes.filter((n) => !(n.tagName === "UL" || n.tagName === "OL"));
    const ownText = cleanText(own.map((n) => n.text).join(" "));
    const links = own.flatMap((n) => (n.nodeType === 1 ? (n.tagName === "A" ? [n] : n.querySelectorAll("a")) : []));
    const strongLink = links.find((a) => a.querySelector("strong") && entryIdFromHref(a.getAttribute("href")));
    if (strongLink) {
      const { id } = entryIdFromHref(strongLink.getAttribute("href"));
      const title = cleanText(strongLink.text);
      const m = ownText.slice(ownText.indexOf(title) + title.length).match(/\(([^)]*)\)/);
      const authors = m ? m[1].split(/,\s*(?:and\s+)?|\s+and\s+/).map((s) => s.trim()).filter(Boolean) : [];
      if (!entries.has(id)) entries.set(id, { id, title, authors });
      continue;
    }
    const see = ownText.match(/^(.*?)\s*[—–-]+\s*see\b/i);
    if (see) {
      for (const a of links) {
        const t = entryIdFromHref(a.getAttribute("href"));
        if (t) aliases.push({ alias: cleanText(see[1]), id: t.id, label: cleanText(a.text) });
      }
    }
  }
  return { entries: [...entries.values()], aliases };
}

function meta(root, sel) {
  return root.querySelector(sel)?.getAttribute("content")?.trim() || null;
}

/** An entry page (entries/<id>/) -> structured entry. */
export function parseEntry(html, id) {
  const root = parseHtml(html, { blockTextElements: { script: false, style: false, pre: true } });
  const art = root.querySelector("#aueditable") || root.querySelector("#article-content") || root;

  const title = meta(root, "meta[property='citation_title']") || meta(root, "meta[name='DC.title']") || cleanText(art.querySelector("h1")?.text);
  const authors = root.querySelectorAll("meta[property='citation_author'], meta[name='citation_author']").map((m) => m.getAttribute("content").trim());
  const entry = {
    id,
    title,
    authors: [...new Set(authors)],
    firstPublished: meta(root, "meta[name='DCTERMS.issued']"),
    lastModified: meta(root, "meta[name='DCTERMS.modified']"),
    pubinfo: cleanText(art.querySelector("#pubinfo")?.text),
    preamble: "",
    sections: [],
    bibliography: [],
    related: [],
    xrefs: [],
    supplements: [],
    hasNotes: false,
  };

  // Footnote markers: <sup><a href="notes.html#note-3">3</a></sup> -> " [note 3]" so numbers don't glue onto words.
  for (const a of art.querySelectorAll("a")) {
    const href = a.getAttribute("href") || "";
    const nm = href.match(/^notes\.html#note-?(\w+)/);
    if (nm) {
      entry.hasNotes = true;
      const sup = a.parentNode?.tagName === "SUP" ? a.parentNode : a;
      sup.replaceWith(` [note ${nm[1]}]`);
    }
  }

  // Supplements: local .html documents other than notes/index.
  const seenSupp = new Set();
  for (const a of art.querySelectorAll("a")) {
    const href = (a.getAttribute("href") || "").split("#")[0];
    if (/^[A-Za-z0-9_.-]+\.html$/.test(href) && href !== "notes.html" && href !== "index.html" && !seenSupp.has(href)) {
      seenSupp.add(href);
      entry.supplements.push({ file: href, label: cleanText(a.text) });
    }
  }

  const preambleEl = art.querySelector("#preamble");
  if (preambleEl) {
    const blocks = preambleEl.childNodes.filter((n) => n.nodeType === 1 && (BLOCK.has(n.tagName) || n.tagName === "DIV"));
    entry.preamble = blocks.map(blockText).filter(Boolean).join("\n\n") || cleanText(preambleEl.text);
  }
  if (entry.preamble) {
    entry.sections.push({ anchor: "preamble", number: null, heading: "Preamble", level: 1, path: "Preamble", paragraphs: entry.preamble.split(/\n\n/) });
    collectXrefs(preambleEl, "preamble", entry.xrefs);
  }

  const main = art.querySelector("#main-text");
  if (main) walkSections(main, entry);

  const bib = art.querySelector("#bibliography");
  if (bib) {
    let items = bib.querySelectorAll("li");
    if (items.length === 0) items = bib.querySelectorAll("p");
    entry.bibliography = items.map((li) => cleanText(li.text).replace(/\n+/g, " ")).filter((t) => t.length > 3);
  }

  const rel = art.querySelector("#related-entries");
  if (rel) {
    const seen = new Set();
    for (const a of rel.querySelectorAll("a")) {
      const t = entryIdFromHref(a.getAttribute("href"));
      if (t && t.id !== id && !seen.has(t.id)) {
        seen.add(t.id);
        entry.related.push({ id: t.id, label: cleanText(a.text) });
      }
    }
  }
  return entry;
}

function collectXrefs(el, sectionAnchor, out) {
  for (const a of el.querySelectorAll ? el.querySelectorAll("a") : []) {
    const href = a.getAttribute("href") || "";
    if (!href.startsWith("../")) continue;
    const t = entryIdFromHref(href);
    if (t) out.push({ target: t.id, targetAnchor: t.anchor, text: cleanText(a.text), section: sectionAnchor });
  }
}

function headingInfo(h) {
  const a = h.querySelector("a[name]") || h.querySelector("a[id]");
  const anchor = h.getAttribute("id") || a?.getAttribute("name") || a?.getAttribute("id") || null;
  const heading = cleanText(h.text).replace(/\n+/g, " ");
  const nm = heading.match(/^((?:\d+|[A-Z])(?:\.\d+)*)\.?\s+/);
  const number = nm ? nm[1] : null;
  // Trust the numbering over the tag: some entries mark a "4.2" heading up as <h2> or a "4" as <h3>.
  const level = number && /^\d+(\.\d+)*$/.test(number) ? 2 + (number.match(/\./g) || []).length : Number(h.tagName[1]);
  return { anchor, heading, number, level };
}

function walkSections(main, entry) {
  const stack = []; // [{level, label}]
  let cur = null;
  let inline = [];
  let untitledCount = 0;

  const start = (info) => {
    flushInline();
    while (stack.length && stack[stack.length - 1].level >= info.level) stack.pop();
    stack.push({ level: info.level, label: info.heading });
    // Headings without an id/name get a synthetic anchor "<nearest real anchor>~<number>"; URLs strip the "~" part.
    let anchor = info.anchor;
    if (!anchor) {
      const parentAnchor = [...entry.sections].reverse().find((s) => s.level < info.level && !s.anchor.includes("~") && s.anchor !== "preamble")?.anchor || "";
      anchor = `${parentAnchor}~${info.number || entry.sections.length}`;
    }
    cur = {
      anchor,
      number: info.number,
      heading: info.heading,
      level: info.level,
      path: stack.map((s) => s.label).join(" > "),
      paragraphs: [],
    };
    entry.sections.push(cur);
  };
  const ensure = () => {
    if (!cur) start({ anchor: `intro${untitledCount++ || ""}`, heading: "Introduction", number: null, level: 2 });
  };
  const flushInline = () => {
    const t = cleanText(inline.join("")).replace(/\n+/g, " ");
    inline = [];
    if (t) {
      ensure();
      cur.paragraphs.push(t);
    }
  };
  const containsStructure = (el) => el.querySelector("h2, h3, h4, p, blockquote, ul, ol, table, dl, pre");

  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        inline.push(child.text);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const tag = child.tagName;
      if (SKIP.has(tag)) {
        if (tag === "BR") inline.push(" ");
        continue;
      }
      if (HEADING.has(tag)) {
        start(headingInfo(child));
        continue;
      }
      if (BLOCK.has(tag)) {
        flushInline();
        const t = blockText(child);
        if (t) {
          ensure();
          cur.paragraphs.push(t);
          collectXrefs(child, cur.anchor, entry.xrefs);
        }
        continue;
      }
      if (tag === "DIV" || tag === "SECTION" || tag === "ARTICLE" || containsStructure(child)) {
        flushInline();
        walk(child);
        flushInline();
        continue;
      }
      // Inline element (a, em, span, sup...) sitting directly in a container.
      inline.push(child.text);
      const anchors = tag === "A" ? [child] : child.querySelectorAll("a");
      if (anchors.length) {
        ensure();
        collectXrefs({ querySelectorAll: () => anchors }, cur.anchor, entry.xrefs);
      }
    }
  };
  walk(main);
  flushInline();
  entry.sections = entry.sections.filter((s) => s.paragraphs.length > 0 || s.level < 3);
}

/** notes.html -> [{n, text}] */
export function parseNotes(html) {
  const root = parseHtml(html);
  const out = [];
  for (const div of root.querySelectorAll("div[id^='note-']")) {
    const n = div.getAttribute("id").replace(/^note-?/, "");
    const text = cleanText(div.text).replace(/^\s*\d+\.\s*/, "").replace(/\n+/g, " ");
    if (text) out.push({ n, text });
  }
  return out;
}

/** A supplement page -> {title, sections} (reuses the section walker on #aueditable). */
export function parseSupplement(html, file) {
  const root = parseHtml(html);
  const art = root.querySelector("#aueditable") || root.querySelector("#article-content") || root;
  const fake = { sections: [], xrefs: [] };
  const h = art.querySelector("h1, h2");
  const title = cleanText(h?.text || file).replace(/\n+/g, " ");
  walkSections(art, fake);
  return { title, sections: fake.sections, xrefs: fake.xrefs };
}
