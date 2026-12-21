#!/usr/bin/env node

// cli/main.ts
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// src/core/schema.ts
var SCHEMA_VERSION = "hankbook/1";
var LEGACY_SCHEMAS = ["yarnchive/1"];
function upgradeDoc(d) {
  if (LEGACY_SCHEMAS.includes(d.schema)) d.schema = SCHEMA_VERSION;
  return d;
}
var LABELS = [
  { id: "TITLE", key: "t", color: "#0F6B6B", help: "Pattern name" },
  { id: "BYLINE", key: "b", color: "#2C7A7B", help: "Designer, publisher, leaflet or book number" },
  { id: "SECTION", key: "s", color: "#1F4E8C", help: "Section heading: Back, Crown, Directions for pillow" },
  { id: "STEP", key: "r", color: "#B45309", help: "One instruction: a row, round or step (label and text together)" },
  { id: "MATERIALS", key: "m", color: "#6D28D9", help: "A materials item (yarn, needles, hook, notions)" },
  { id: "GAUGE", key: "g", color: "#9D174D", help: "Gauge or tension" },
  { id: "SIZES", key: "z", color: "#7C2D12", help: "Sizes or finished measurements" },
  { id: "ABBREV", key: "a", color: "#4D7C0F", help: "One abbreviation and its meaning" },
  { id: "NOTE", key: "n", color: "#475569", help: "Notes, hints, introductions" },
  { id: "CAPTION", key: "c", color: "#A16207", help: "Caption for a photo or illustration" },
  { id: "HEADING", key: "h", color: "#334155", help: "Other headings (Materials, Gauge, Abbreviations\u2026)" },
  { id: "PAGE_FURNITURE", key: "p", color: "#9CA3AF", help: "Running header, footer, page number, publisher mark" },
  { id: "ADVERT", key: "v", color: "#9CA3AF", help: "Advertising and unrelated text" }
];
var REGION_KINDS = [
  { id: "PHOTO", key: "1", color: "#0E7490" },
  { id: "ILLUSTRATION", key: "2", color: "#0369A1" },
  { id: "CHART", key: "3", color: "#BE185D" },
  { id: "TABLE", key: "4", color: "#7E22CE" },
  { id: "DECORATION", key: "5", color: "#9CA3AF" }
];
var isRegionKind = (l) => REGION_KINDS.some((r) => r.id === l);
function unionBox(boxes) {
  return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
}
function entityText(doc, e) {
  if (!e.words?.length) return e.text ?? "";
  const page = doc.pages.find((p) => p.n === e.page);
  const byId = new Map(page?.words.map((w) => [w.id, w]));
  return e.words.map((id) => byId.get(id)?.text ?? "").join(" ");
}
function entityBox(doc, e) {
  const page = doc.pages.find((p) => p.n === e.page);
  if (!page) return null;
  if (e.region) return page.regions.find((r) => r.id === e.region)?.box ?? null;
  const byId = new Map(page.words.map((w) => [w.id, w]));
  const boxes = (e.words ?? []).map((id) => byId.get(id)?.box).filter((b) => !!b);
  return boxes.length ? unionBox(boxes) : null;
}

// src/core/segment.ts
var MAX_ATOMS = 3;
var MAX_CHARS = 34;
function atoms(text) {
  const out = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if ((ch === "," || ch === ";") && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function chunk(parts) {
  const out = [];
  let cur = [];
  let holding = false;
  const push = () => {
    if (cur.length) out.push({ text: cur.join(", ") });
    cur = [];
    holding = false;
  };
  for (const a of parts) {
    if (/^\(.*\)\.?$/.test(a) && !cur.length && out.length) {
      out[out.length - 1].text += `, ${a}`;
      continue;
    }
    const starts = /^(?:then\s+)?(?:in|into) (?:next|same|each|the next)\b/i.test(a) || /^then\b/i.test(a);
    if (starts) {
      push();
      holding = /^(?:then\s+)?(?:in|into)\b/i.test(a);
    }
    cur.push(a.replace(/^then\s+/i, "then "));
    const len = cur.join(", ").length;
    if (holding) {
      if (/\)$/.test(a) || cur.length >= 4) push();
    } else if (cur.length >= MAX_ATOMS || len >= MAX_CHARS || /\b(?:turn|across(?: row)?|to end|around)$/i.test(a)) push();
  }
  push();
  return out.filter((c) => !(/:$/.test(c.text) && c.text.length < 32));
}
var NUM_WORDS = { once: 1, twice: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
var times = (s) => {
  if (!s) return null;
  const t = s.toLowerCase().trim();
  if (NUM_WORDS[t]) return NUM_WORDS[t];
  const n = parseInt(t, 10);
  return Number.isFinite(n) ? n : null;
};
var REPEAT_TAIL = /[,;.]?\s*(?:and\s+)?(?:rep(?:eat)?|rpt)\s+(?:from|between)\s+(\*{1,2}|†|‡|beg(?:inning)?)(?:['’]s)?\s*(?:(\d+|once|twice|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s+times?)?(?:\s+more)?|((?:all\s+)?(?:across|around|to end|to last|until|to within|to corner|to next)[^.;,]*?)(?=\s+ending\b|[.;,]|$))?/i;
function attach(segs, more) {
  const first = more[0];
  if (first?.kind === "work" && /^\(.*\)\.?$/.test(first.chunks[0]?.text ?? "") && segs.length) {
    const last = segs[segs.length - 1];
    if (last.chunks.length) last.chunks[last.chunks.length - 1].text += ` ${first.chunks[0].text}`;
    first.chunks.shift();
  }
  segs.push(...more.filter((x) => x.chunks.length));
}
function segmentRow(text) {
  const sentences = text.trim().split(/(?<=[.:])\s+(?=[A-Z*(])/);
  if (sentences.length > 1) {
    const all = [];
    for (const x of sentences) attach(all, segmentClause(x));
    return all.reduce((acc, sg) => {
      const last = acc[acc.length - 1];
      if (last?.kind === "work" && sg.kind === "work") last.chunks.push(...sg.chunks);
      else acc.push(sg);
      return acc;
    }, []);
  }
  return segmentClause(text);
}
function segmentClause(text) {
  const t = text.trim();
  if (!t) return [];
  const segs = [];
  const rep = REPEAT_TAIL.exec(t);
  const fromBeg = !!rep && /^beg/i.test(rep[1]);
  const marker = rep ? fromBeg ? "" : rep[1] : void 0;
  let star = marker ? t.indexOf(marker) : -1;
  if (rep && fromBeg) {
    const before = t.slice(0, rep.index);
    const cut = Math.max(before.lastIndexOf(";"), before.lastIndexOf(":"), before.lastIndexOf(". "), before.lastIndexOf("then ") - 1);
    star = cut > 0 ? cut + 1 : 0;
  }
  if (rep && marker !== void 0 && star >= 0 && star < rep.index) {
    const lead = t.slice(0, star).trim().replace(/[,;]$/, "");
    let body = t.slice(star + marker.length, rep.index).trim().replace(/^then\s+/i, "").replace(/[,;]$/, "");
    const close = marker ? body.lastIndexOf(marker) : -1;
    if (close > 0) body = body.slice(0, close).trim().replace(/[,;]$/, "");
    let tail = t.slice(rep.index + rep[0].length).trim().replace(/^[,;.]\s*/, "");
    const aside = /^(\([^()]{1,30}\))[,;.]?\s*/.exec(tail);
    let name = "";
    if (aside) {
      name = ` ${aside[1]}`;
      tail = tail.slice(aside[0].length);
    }
    if (lead) segs.push({ kind: "work", chunks: chunk(atoms(lead)) });
    const n = times(rep[2]);
    const body_ = chunk(atoms(body));
    if (name && body_.length) body_[body_.length - 1].text += name;
    segs.push({ kind: "repeat", chunks: body_, times: n, passes: n === null ? null : n + 1, until: rep[3]?.trim() ?? null, marker: marker || "beg" });
    if (tail) attach(segs, segmentClause(tail));
    return segs.filter((s) => s.chunks.length);
  }
  const br = /[([]([^()[\]]{3,})[)\]]\s*(?:(\d+|twice|three|four|five|six|seven|eight|nine|ten)\s*times|x\s?(\d+))/i.exec(t);
  if (br && atoms(br[1]).length >= 2) {
    const lead = t.slice(0, br.index).trim().replace(/[,;]$/, "");
    const tail = t.slice(br.index + br[0].length).trim().replace(/^[,;.]\s*/, "");
    if (lead) segs.push(...segmentClause(lead));
    const n = times(br[2] ?? br[3]);
    segs.push({ kind: "repeat", chunks: chunk(atoms(br[1])), times: n, passes: n, until: null, marker: "()" });
    if (tail) attach(segs, segmentClause(tail));
    return segs.filter((s) => s.chunks.length);
  }
  return [{ kind: "work", chunks: chunk(atoms(t)) }];
}

// src/core/export/index.ts
var RIGHTS_NAMES = {
  "public-domain": "Public domain",
  cc0: "CC0 1.0 Universal",
  "cc-by": "Creative Commons Attribution (CC BY)",
  permission: "Used with permission",
  unknown: "Rights not known"
};
var RIGHTS_URLS = {
  "public-domain": "https://creativecommons.org/publicdomain/mark/1.0/",
  cc0: "https://creativecommons.org/publicdomain/zero/1.0/"
};
function licenseOf(doc) {
  const { rights, rightsNote } = doc.provenance;
  const note = rightsNote?.trim() || null;
  const name = RIGHTS_NAMES[rights] ?? rights;
  return { rights, rights_note: note, license: !note ? name : note.toLowerCase().startsWith(name.toLowerCase()) ? note : `${name}: ${note}`, url: RIGHTS_URLS[rights] ?? "" };
}
var licenseFields = (doc) => {
  const { rights, rights_note, license } = licenseOf(doc);
  return { rights, rights_note, license };
};
var TOKEN_LABELS = LABELS.map((l) => l.id);
var BIO = ["O", ...TOKEN_LABELS.flatMap((l) => [`B-${l}`, `I-${l}`])];
var norm = (b, p) => {
  const c = (v, max) => Math.max(0, Math.min(1e3, Math.round(v / max * 1e3)));
  return [c(b[0], p.width), c(b[1], p.height), c(b[2], p.width), c(b[3], p.height)];
};
function toHf(doc, opts = {}) {
  const out = [];
  for (const p of doc.pages) {
    if (opts.onlyReviewed && p.status !== "reviewed") continue;
    if (!p.words.length) continue;
    const tag = /* @__PURE__ */ new Map();
    for (const e of doc.entities.filter((x) => x.page === p.n && !isRegionKind(x.label) && x.words?.length)) {
      const order = new Map(p.words.map((w, i) => [w.id, i]));
      const ws = [...e.words].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      ws.forEach((w, i) => tag.set(w, `${i ? "I" : "B"}-${e.label}`));
    }
    out.push({
      id: `${doc.id}-p${p.n}`,
      doc: doc.id,
      page: p.n,
      image: opts.imagePath ? opts.imagePath(p) : null,
      width: p.width,
      height: p.height,
      words: p.words.map((w) => w.text),
      bboxes: p.words.map((w) => norm(w.box, p)),
      ner_tags: p.words.map((w) => tag.get(w.id) ?? "O"),
      reviewed: p.status === "reviewed",
      ...licenseFields(doc)
    });
  }
  return out;
}
function toRelations(doc) {
  const byId = new Map(doc.entities.map((e) => [e.id, e]));
  const side = (e) => {
    const p = doc.pages.find((x) => x.n === e.page);
    const b = entityBox(doc, e);
    return { id: e.id, label: e.label, page: e.page, text: entityText(doc, e), box: b ? norm(b, p) : null };
  };
  return doc.relations.filter((r) => byId.has(r.head) && byId.has(r.tail)).map((r) => ({ doc: doc.id, type: r.type, head: side(byId.get(r.head)), tail: side(byId.get(r.tail)), origin: r.origin, ...licenseFields(doc) }));
}
function toRows(doc) {
  return doc.entities.filter((e) => e.label === "STEP").map((e) => {
    const text = entityText(doc, e);
    return { doc: doc.id, page: e.page, text, segments: segmentRow(text), ...licenseFields(doc) };
  });
}
function toCoco(docs, imagePath = (d, p) => `${d.id}/page-${p.n}.png`) {
  const cats = [...LABELS, ...REGION_KINDS].map((c, i) => ({ id: i + 1, name: c.id, supercategory: isRegionKind(c.id) ? "region" : "text" }));
  const catId = new Map(cats.map((c) => [c.name, c.id]));
  const licenses = [];
  const licenseId = (d) => {
    const l = licenseOf(d);
    let hit = licenses.find((x) => x.name === l.license && x.url === l.url);
    if (!hit) licenses.push(hit = { id: licenses.length + 1, name: l.license, url: l.url, rights: l.rights, rights_note: l.rights_note });
    return hit.id;
  };
  const images = [];
  const annotations = [];
  for (const d of docs)
    for (const p of d.pages) {
      const id = images.length + 1;
      images.push({ id, file_name: imagePath(d, p), width: Math.round(p.width), height: Math.round(p.height), license: licenseId(d), doc: d.id, page: p.n });
      for (const e of d.entities.filter((x) => x.page === p.n)) {
        const b = entityBox(d, e);
        if (!b) continue;
        const w = b[2] - b[0], h = b[3] - b[1];
        annotations.push({ id: annotations.length + 1, image_id: id, category_id: catId.get(e.label), bbox: [b[0], b[1], w, h].map((v) => Math.round(v * 10) / 10), area: Math.round(w * h), iscrowd: 0, ...e.words ? { text: entityText(d, e) } : {} });
      }
    }
  return { info: { description: "Hankbook layout annotations", version: SCHEMA_VERSION }, licenses, categories: cats, images, annotations };
}
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function toAlto(doc, p, fileName = `${doc.id}-p${p.n}`) {
  const unit = p.unit === "pt" ? "inch1200" : "pixel";
  const k = p.unit === "pt" ? 1200 / 72 : 1;
  const pos = (b) => `HPOS="${Math.round(b[0] * k)}" VPOS="${Math.round(b[1] * k)}" WIDTH="${Math.max(1, Math.round((b[2] - b[0]) * k))}" HEIGHT="${Math.max(1, Math.round((b[3] - b[1]) * k))}"`;
  const ents = doc.entities.filter((e) => e.page === p.n);
  const wordEntity = /* @__PURE__ */ new Map();
  for (const e of ents) for (const w of e.words ?? []) wordEntity.set(w, e);
  const words = new Map(p.words.map((w) => [w.id, w]));
  const tags = [...LABELS, ...REGION_KINDS].map((l) => `    <LayoutTag ID="TAG_${l.id}" LABEL="${l.id}" DESCRIPTION="${esc("help" in l ? l.help : l.id)}"/>`).join("\n");
  const blocks = [];
  for (const l of p.lines) {
    const e = wordEntity.get(l.words[0]);
    const last = blocks[blocks.length - 1];
    if (last && e && last.tag === e.id) last.lines.push(l);
    else blocks.push({ tag: e?.id, lines: [l] });
  }
  const tb = blocks.map((b, bi) => {
    const e = b.tag ? ents.find((x) => x.id === b.tag) : void 0;
    const box = [Math.min(...b.lines.map((l) => l.box[0])), Math.min(...b.lines.map((l) => l.box[1])), Math.max(...b.lines.map((l) => l.box[2])), Math.max(...b.lines.map((l) => l.box[3]))];
    const lines = b.lines.map((l, li) => {
      const strings = l.words.map((wid) => words.get(wid)).filter((w) => !!w).map((w) => `          <String ID="${w.id}" ${pos(w.box)} CONTENT="${esc(w.text)}"${w.conf !== void 0 ? ` WC="${(w.conf / 100).toFixed(2)}"` : ""}/>`).join("\n          <SP/>\n");
      return `        <TextLine ID="b${bi}l${li}" ${pos(l.box)}>
${strings}
        </TextLine>`;
    }).join("\n");
    return `      <TextBlock ID="b${bi}" ${pos(box)}${e ? ` TAGREFS="TAG_${e.label}"` : ""}>
${lines}
      </TextBlock>`;
  }).join("\n");
  const ill = p.regions.map((r) => {
    const type = r.kind === "TABLE" ? "table" : r.kind === "CHART" ? "chart" : r.kind === "DECORATION" ? "decoration" : r.kind === "PHOTO" ? "photo" : "illustration";
    return `      <Illustration ID="${r.id}" TYPE="${type}" ${pos(r.box)} TAGREFS="TAG_${r.kind}"/>`;
  }).join("\n");
  const pv = doc.provenance;
  return `<?xml version="1.0" encoding="UTF-8"?>
<alto xmlns="http://www.loc.gov/standards/alto/ns-v4#" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.loc.gov/standards/alto/ns-v4# http://www.loc.gov/alto/v4/alto-4-4.xsd">
  <Description>
    <MeasurementUnit>${unit}</MeasurementUnit>
    <sourceImageInformation><fileName>${esc(fileName)}</fileName></sourceImageInformation>
    <Processing ID="proc1">
      <processingStepDescription>${p.textSource === "ocr" ? `Text recognised with ${esc(p.ocrEngine ?? "OCR")}` : "Text taken from the PDF text layer"}; layout labelled in Hankbook (${SCHEMA_VERSION}); page ${p.status === "reviewed" ? "reviewed by a person" : "not yet reviewed"}</processingStepDescription>
      <processingSoftware><softwareName>Hankbook</softwareName></processingSoftware>
    </Processing>
  </Description>
  <Tags>
${tags}
    <OtherTag ID="RIGHTS" LABEL="rights" VALUE="${esc(pv.rights)}"/>
    <OtherTag ID="DC_RIGHTS" LABEL="dc:rights" VALUE="${esc(licenseOf(doc).license)}"/>
${pv.title ? `    <OtherTag ID="DC_TITLE" LABEL="dc:title" VALUE="${esc(pv.title)}"/>
` : ""}${pv.creator ? `    <OtherTag ID="DC_CREATOR" LABEL="dc:creator" VALUE="${esc(pv.creator)}"/>
` : ""}${pv.date ? `    <OtherTag ID="DC_DATE" LABEL="dc:date" VALUE="${esc(pv.date)}"/>
` : ""}${pv.source ? `    <OtherTag ID="DC_SOURCE" LABEL="dc:source" VALUE="${esc(pv.source)}"/>
` : ""}${pv.identifier ? `    <OtherTag ID="DC_IDENTIFIER" LABEL="dc:identifier" VALUE="${esc(pv.identifier)}"/>
` : ""}  </Tags>
  <Layout>
    <Page ID="p${p.n}" PHYSICAL_IMG_NR="${p.n}" WIDTH="${Math.round(p.width * k)}" HEIGHT="${Math.round(p.height * k)}"${p.rotation ? ` ROTATION="${p.rotation}"` : ""}>
    <PrintSpace HPOS="0" VPOS="0" WIDTH="${Math.round(p.width * k)}" HEIGHT="${Math.round(p.height * k)}">
${tb}
${ill}
    </PrintSpace>
    </Page>
  </Layout>
</alto>
`;
}
function toText(doc) {
  const pv = doc.provenance;
  const head = [
    `# ${pv.title ?? doc.file.name}`,
    pv.creator ? `Creator: ${pv.creator}` : "",
    pv.date ? `Date: ${pv.date}` : "",
    pv.publisher ? `Publisher: ${pv.publisher}` : "",
    pv.identifier ? `Identifier: ${pv.identifier}` : "",
    pv.source ? `Source: ${pv.source}${pv.sourceUrl ? ` <${pv.sourceUrl}>` : ""}` : "",
    `Rights: ${licenseOf(doc).license}`,
    pv.transcriptionNotes ? `Transcription notes: ${pv.transcriptionNotes}` : ""
  ].filter(Boolean);
  const body = [];
  for (const p of doc.pages) {
    body.push(`
[page ${p.n}]`);
    const wordEntity = /* @__PURE__ */ new Map();
    for (const e of doc.entities.filter((x) => x.page === p.n)) for (const w of e.words ?? []) wordEntity.set(w, e);
    const byId = new Map(p.words.map((w) => [w.id, w.text]));
    let last;
    for (const l of p.lines) {
      const e = wordEntity.get(l.words[0]);
      if (e?.label === "PAGE_FURNITURE") continue;
      if (e?.label === "CAPTION" && doc.relations.some((r) => r.type === "caption_of" && r.head === e.id)) continue;
      const t = l.words.map((w) => byId.get(w) ?? "").join(" ");
      if (e && e === last) body[body.length - 1] += ` ${t}`;
      else body.push(e?.label === "SECTION" || e?.label === "TITLE" ? `
## ${t}` : t);
      last = e;
    }
    for (const r of p.regions) {
      const cap2 = doc.relations.find((x) => x.type === "caption_of" && doc.entities.find((e) => e.id === x.tail)?.region === r.id);
      const capE = cap2 && doc.entities.find((e) => e.id === cap2.head);
      body.push(`[${r.kind.toLowerCase()}${capE ? `: ${entityText(doc, capE)}` : ""}]`);
    }
  }
  return `${head.join("\n")}
${body.join("\n")}
`;
}
var jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");

// src/core/techniques.ts
var knit = [
  { strand: "knit.shaping.k2tog", re: /\bk\.?\s?2\s?tog\b|\bknit (?:2|two) together\b/i },
  { strand: "knit.shaping.ssk", re: /\bssk\b|\bslip,? slip,? knit\b|\bsl\.? ?1,? k\.? ?1,? p\.?s\.?s\.?o\b|\bslip (?:1|one),? knit (?:1|one),? pass (?:the )?slip/i },
  { strand: "knit.shaping.p2tog", re: /\bp\.?\s?2\s?tog\b|\bpurl (?:2|two) together\b/i },
  { strand: "knit.shaping.k3tog", re: /\bk\.?\s?3\s?tog\b/i },
  { strand: "knit.shaping.sssk", re: /\bsssk\b/i },
  { strand: "knit.shaping.cdd", re: /\bcdd\b|\bs2kp\b|\bcentered double decrease\b/i },
  { strand: "knit.shaping.kfb", re: /\bkfb\b|\bk(?:nit)? (?:1 )?(?:in )?front and back\b|\b3 sts in 1 st\b/i },
  { strand: "knit.shaping.m1l", re: /\bm1l\b/i },
  { strand: "knit.shaping.m1r", re: /\bm1r\b/i },
  { strand: "knit.shaping.wrap-and-turn", re: /\bw&t\b|\bwrap and turn\b|\bshort rows?\b/i },
  { strand: "knit.stitches.ribbing", re: /\b(?:k\.?\s?\d+,?\s*p\.?\s?\d+,? )?ribbing\b|\bk\.? ?1,? p\.? ?1 rib|\bk\.? ?2,? p\.? ?2 rib/i },
  { strand: "knit.stitches.seed-stitch", re: /\bseed st(?:itch)?\b|\bmoss st(?:itch)?\b/i },
  { strand: "knit.stitches.garter", re: /\bgarter st(?:itch)?\b/i },
  { strand: "knit.stitches.stockinette", re: /\bstockinette\b|\bst\.? st\b|\bstocking st(?:itch)?\b/i },
  { strand: "knit.stitches.slipped-stitches", re: /\bsl(?:ip)?\.? ?\d? ?(?:st|stitch)?(?:es)? (?:purlwise|knitwise|wyib|wyif)\b|\bslipped st/i },
  { strand: "knit.lace.yarn-overs", re: /\byo\b|\byarn over\b|\bthread forward\b|\bmake 1\b(?! [lr]\b)|\bo\b,? k\.? ?2 ?tog/i },
  { strand: "knit.cables.cables-with-a-cable-needle", re: /\bcable needle\b|\bcn\b|\bdpn\b.*\b(?:front|back) of work\b|\bcable twist\b|\bc\d+[fb]\b/i },
  { strand: "knit.colorwork.stripes", re: /\bstripes?\b/i },
  { strand: "knit.colorwork.stranded-colorwork", re: /\bstranded\b|\bfair isle\b|\bcarry (?:the )?(?:yarn|color) (?:loosely )?(?:across|behind)\b/i },
  { strand: "knit.cast-ons.knitted-cast-on", re: /\bknitted cast[- ]on\b|\bknit(?:ting)?[- ]on\b/i },
  { strand: "knit.cast-ons.long-tail-cast-on", re: /\blong[- ]tail cast[- ]on\b/i },
  { strand: "knit.cast-ons.standard-bind-off", re: /\bbind off\b|\bcast off\b/i },
  { strand: "knit.finishing.picking-up-stitches", re: /\bpick up (?:and knit )?\d*\s?sts?\b|\bpick up \d+/i },
  { strand: "knit.finishing.buttonholes", re: /\bbuttonholes?\b/i },
  { strand: "knit.finishing.kitchener-stitch", re: /\bkitchener\b|\bgraft(?:ing)?\b/i },
  { strand: "knit.finishing.three-needle-bind-off", re: /\bthree[- ]needle bind[- ]off\b|\b3[- ]needle bind[- ]off\b/i },
  { strand: "knit.finishing.mattress-stitch", re: /\bmattress st(?:itch)?\b|\bweave (?:the )?(?:side )?seams?\b/i },
  { strand: "knit.finishing.weave-in-ends", re: /\bweave in (?:all )?(?:loose )?ends\b|\bdarn in ends\b/i },
  { strand: "knit.construction.hats-in-the-round", re: /\bin the round\b|\bjoin (?:to work )?in(?:to)? (?:a )?(?:round|rnd)\b/i }
];
var crochet = [
  { strand: "crochet.foundations.chain", re: /\bch\.? ?\d+\b|\bchain \d+\b|\bch\b/i },
  { strand: "crochet.foundations.single-crochet", re: /\bs\.? ?c\b|\bsingle crochet\b/i },
  { strand: "crochet.foundations.half-double-crochet", re: /\bh\.? ?d\.? ?c\b|\bhalf double\b|\bshort double crochet\b|\bs\.? ?d\.? ?c\b/i },
  { strand: "crochet.foundations.double-crochet", re: /\bd\.? ?c\b|\bdouble crochet\b/i },
  { strand: "crochet.foundations.tall-stitches", re: /\btr\.? ?c?\b|\btreble\b|\bd\.? ?tr\b/i },
  { strand: "crochet.foundations.turning-chains", re: /\bch \d+,? turn\b|\bch \d+ to turn\b|\bturning ch\b/i },
  { strand: "crochet.foundations.magic-ring", re: /\bmagic (?:ring|loop)\b|\badjustable ring\b/i },
  { strand: "crochet.foundations.working-in-rounds", re: /\bjoin(?:ed)? (?:with sl st )?(?:to form a ring|in(?:to)? (?:a )?ring)\b|\bround\b|\brnd\b/i },
  { strand: "crochet.foundations.front-and-back-loop-work", re: /\b(?:front|back) loops?\b|\bflo\b|\bblo\b/i },
  { strand: "crochet.texture.post-stitches", re: /\bfp(?:dc|tr|sc)\b|\bbp(?:dc|tr|sc)\b|\bpost\b/i },
  { strand: "crochet.texture.bobbles", re: /\bbobbles?\b/i },
  { strand: "crochet.texture.puffs", re: /\bpuff (?:st(?:itch)?)?\b/i },
  { strand: "crochet.texture.popcorns", re: /\bpopcorns?\b|\bpc\b/i },
  { strand: "crochet.shaping.basic-increases-and-decreases", re: /\binc\b|\bdec\b|\bincrease\b|\bdecrease\b|\b2 s\.? ?c in\b|\btog\b/i },
  { strand: "crochet.colorwork.stripes", re: /\bstripes?\b|\bchange (?:to|colors?)\b|\battach [A-Z][a-z]+\b/i },
  { strand: "crochet.colorwork.granny-squares", re: /\bgranny\b/i },
  { strand: "crochet.lace.simple-mesh", re: /\bmesh(?:es)?\b|\bfilet\b/i },
  { strand: "crochet.construction.joining-motifs", re: /\bjoin (?:the )?(?:squares|motifs)\b|\bsew squares\b/i }
];
function guessCraft(text) {
  const t = text.toLowerCase();
  const k = (t.match(/\bk\.? ?2 ?tog\b|\bknit\b|\bpurl\b|\bstockinette\b|\bcast on\b|\bknitting needles?\b|\bk \d+, p \d+\b|\bp\.?s\.?s\.?o\b|\bneedles? no\.?/g) ?? []).length;
  const c = (t.match(/\bs\.? ?c\b|\bd\.? ?c\b|\bh\.? ?d\.? ?c\b|\bch \d+\b|\bsl st\b|\bcrochet hook\b|\bhook size\b|\btreble\b|\bdouble crochet\b/g) ?? []).length;
  if (!k && !c) return void 0;
  return k >= c ? "knit" : "crochet";
}
function techniquesIn(text, craft) {
  const rules = craft === "crochet" ? crochet : craft === "knit" ? knit : [];
  const found = rules.filter((r) => r.re.test(text)).map((r) => r.strand);
  return [...new Set(found)];
}

// src/core/parse.ts
var ORD = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  thirtieth: 30,
  fortieth: 40
};
var TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };
var ORD_WORD = "(?:(?:twenty|thirty|forty|fifty)[- ])?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth)";
function ordinal(word) {
  const w = word.toLowerCase().replace(/\s+/g, "-");
  if (ORD[w]) return ORD[w];
  const [a, b] = w.split("-");
  if (TENS[a] && ORD[b]) return TENS[a] + ORD[b];
  const n = parseInt(w, 10);
  return Number.isFinite(n) ? n : void 0;
}
var UNIT = "(?:rows?|rnds?|rounds?|r(?=\\s*\\d))";
var NUM = `(?:\\d{1,3}(?:st|nd|rd|th)?|${ORD_WORD})`;
var RANGE_SEP = "(?:\\s*(?:-|\u2013|\u2014|to|through|thru|&|and|,)\\s*)";
var SIDE = "(?:\\s*\\((?:rs|ws|right side|wrong side)\\))";
var ROW_A = new RegExp(`^(${UNIT})\\s*(${NUM})(?:${RANGE_SEP}(?:${UNIT}\\s*)?(${NUM}))*(?:\\s*\\(?(?:and|&)\\s+(?:all\\s+)?(?:following\\s+)?(?:alt(?:ernate)?|odd|even|ws|rs)\\s+${UNIT}\\)?)?(${SIDE})?\\s*(?:[:.]|\u2014|\u2013|-(?!\\d)|\\s(?=[A-Z*(]))\\s*`, "i");
var ROW_B = new RegExp(`^(${NUM})(?:(?:${RANGE_SEP}|\\s*\\(\\s*)(?:${NUM})\\)?)*\\s*(?:\\(\\s*${NUM}(?:${RANGE_SEP}${NUM})*\\s*\\)\\s*)?(?:and all (?:even|odd|following) )?(${UNIT})(${SIDE})?\\s*(?::\u2014|:-|[:.]|\u2014|\u2013)\\s*`, "i");
var ROW_NEXT = new RegExp(`^((?:set[- ]?up|foundation|next|last|final|following)(?:\\s+(\\d+))?\\s+${UNIT})(${SIDE})?\\s*(?:[:.]|\u2014|\u2013)\\s*`, "i");
var NUMBERED = /^(\d{1,3})\.\s+(?=[A-Z*(])/;
var ROW_MARK_INLINE = new RegExp(
  `(?<=^|[.;)!]\\s{1,3}|\\.\\s*\u2014\\s*)(?:(?:${UNIT})\\s*${NUM}(?:${RANGE_SEP}(?:${UNIT}\\s*)?${NUM})*${SIDE}?\\s*[:.]|${NUM}(?:(?:${RANGE_SEP}|\\s*\\(\\s*)${NUM}\\)?)*\\s*(?:\\(\\s*${NUM}(?:${RANGE_SEP}${NUM})*\\s*\\)\\s*)?(?:and all (?:even|odd|following) )?${UNIT}${SIDE}?\\s*(?::\u2014|[:.]|\u2014)|(?:set[- ]?up|foundation|next|last)(?:\\s+\\d+)?\\s+${UNIT}${SIDE}?\\s*[:.])`,
  "gi"
);
var CAPS_LABEL_INLINE = /(?<=^|[.;)]\s{1,3})([A-Z][A-Z’'&/-]+(?:\s+[A-Z][A-Z’'&/-]+){0,5}(?:\s+(?:for|of|and|to)\s+[A-Za-z’' ]{1,24})?(?:\s*\([^)]{1,24}\))?)(?::\s+|\s?—\s?)/g;
var HEAD = {
  materials: /^(?:materials?(?: required| needed| list)?|you(?:’ll| will)? need|what you(?:’ll)? need|supplies|yarn and (?:needles|hook)|yarn)\s*:?$/i,
  gauge: /^(?:gauge|tension)\s*:?$/i,
  abbreviations: /^(?:(?:knitting|crochet|special)\s+)?(?:abbreviations(?: and terms(?: used)?)?|stitch guide|special stitches|terms used|explanation of (?:the )?terms.*)\s*:?$/i,
  sizes: /^(?:sizes?|finished (?:size|measurements?)|measurements?|to fit)\s*:?$/i,
  notes: /^(?:notes?|pattern notes|before you begin|hints?)\s*:?$/i
};
var SECTION_WORDS = /^(?:instructions|directions|pattern|the pattern|method|body|back|front|left front|right front|fronts|sleeves?|yoke|neck(?:band| edge)?|collar|hood|brim|crown|band|cuff|cuffs|ribbing|edging|border|finishing|assembly|making up|to make up|blocking|hat|cap|beret|tam|scarf|cowl|mittens?|gloves?|socks?|booties|bootees|slippers|sweater|cardigan|jacket|vest|shawl|stole|afghan|blanket|pillow|square|motif|joining|heel|toe|foot|leg|gusset|thumb|top|bottom|sides?|straps?|ties|pocket|pockets|skirt|bodice|tassels?|fringe|flowers?|leaves|bow|button|buttons|i-cord)(?:\s*\((?:make|work) \d+\))?\s*:?$/i;
var INLINE = {
  materials: /^(?:materials?(?: required| needed)?|you(?:’ll| will)? need|supplies)\s*:\s*(.+)$/i,
  gauge: /^(?:gauge|tension)\s*:?\s*(.+)$/i,
  sizes: /^(?:sizes?|finished (?:size|measurements?)|measurements?)\s*:\s*(.+)$|^((?:approximate|approx\.?|finished)(?: blocked)? (?:size|measurements?)\b.+)$/i,
  designer: /^(?:by|designed by|design(?:er)?\s*:|pattern by|©\s*\d{4})\s+(.{2,60})$/i
};
var JUNK = [
  /^page\s+\d+(?:\s+of\s+\d+)?$/i,
  /^\d{1,3}$/,
  /^(?:©|copyright)\b.*(?:all rights|reserved|\d{4})/i,
  /^(?:www\.|https?:\/\/)\S+$/i,
  /^continued (?:on|from) page \d+/i,
  /^(?:uncaptioned|photo|image|illustration|fig(?:ure)?\.? ?\d+)$/i
];
var looksLikeRunningHeader = (t) => /^\d{1,3}\s+[A-Z]/.test(t) || /[A-Za-z]\s+\d{1,3}$/.test(t) || /[|·•]/.test(t) || /^[^A-Za-z]*$/.test(t);
var letterShare = (t) => t.replace(/[^A-Za-z]/g, "").length / Math.max(1, t.length);
var BULLET = /^[•▪●◦»›+–]\s+|^[-*]\s+(?=[A-Z0-9])/;
var clean = (s) => s.replace(/\u00ad/g, "").replace(/[\u2010\u2011]/g, "-").replace(/\ufb01/g, "fi").replace(/\ufb02/g, "fl").replace(/\s+/g, " ").trim();
var isCapsLine = (t) => {
  const letters = t.replace(/[^A-Za-z]/g, "");
  return letters.length >= 3 && letters === letters.toUpperCase() && t.length <= 48 && !/\d{2,}/.test(t) && !/[,;]/.test(t);
};
var endsSentence = (t) => /[.!?:;)\]]["”’]?$/.test(t);
var startsLower = (t) => /^[a-z(]/.test(t);
function rowMeta(text) {
  let m = text.match(ROW_A);
  if (m) {
    const unit = m[1].toLowerCase();
    const nums = [...m[0].matchAll(new RegExp(NUM, "gi"))].map((x) => ordinal(x[0].replace(/(st|nd|rd|th)$/i, ""))).filter((n) => !!n);
    const start = nums[0];
    const end = nums.length > 1 ? nums[nums.length - 1] : start;
    const round2 = unit.startsWith("r") && unit !== "r" && !unit.startsWith("row");
    const side = /\b(rs|right side)\b/i.test(m[5] ?? "") ? "RS" : /\b(ws|wrong side)\b/i.test(m[5] ?? "") ? "WS" : void 0;
    const label = `${round2 ? "Rnd" : "Row"}${start !== end ? "s" : ""} ${start}${start !== end ? `\u2013${end}` : ""}${/even|odd|alt|following/i.test(m[0]) ? ` (and ${m[0].match(/even|odd|alt\w*|following/i)[0].toLowerCase()} ${round2 ? "rnds" : "rows"})` : ""}`;
    return { label, kind: round2 ? "round" : "row", text: text.slice(m[0].length).trim(), rowStart: start, rowEnd: end, side };
  }
  m = text.match(ROW_B);
  if (m) {
    const unit = m[2].toLowerCase();
    const round2 = unit.startsWith("rnd") || unit.startsWith("round");
    const head = m[0];
    const nums = [...head.replace(/\([^)]*\)/g, " ").matchAll(new RegExp(NUM, "gi"))].map((x) => ordinal(x[0].replace(/(st|nd|rd|th)$/i, ""))).filter((n) => !!n);
    const start = nums[0];
    const end = nums.length > 1 ? nums[nums.length - 1] : start;
    const side = /\b(rs|right side)\b/i.test(m[3] ?? "") ? "RS" : /\b(ws|wrong side)\b/i.test(m[3] ?? "") ? "WS" : void 0;
    const allEven = /and all (even|odd|following)/i.exec(head);
    const label = `${round2 ? "Rnd" : "Row"}${start !== end ? "s" : ""} ${start}${start !== end ? `\u2013${end}` : ""}${allEven ? ` (and all ${allEven[1].toLowerCase()})` : ""}`;
    return { label, kind: round2 ? "round" : "row", text: text.slice(head.length).trim(), rowStart: start, rowEnd: end, side };
  }
  m = text.match(ROW_NEXT);
  if (m) {
    const round2 = /rnd|round/i.test(m[1]);
    const words = m[1].replace(/\s+/g, " ");
    return { label: words.charAt(0).toUpperCase() + words.slice(1).toLowerCase(), kind: round2 ? "round" : "row", text: text.slice(m[0].length).trim() };
  }
  return { label: null, kind: "step", text };
}
function splitRunIn(text) {
  const cuts = [];
  for (const m of text.matchAll(ROW_MARK_INLINE)) if (m.index > 0) cuts.push({ at: m.index, len: 0 });
  for (const m of text.matchAll(CAPS_LABEL_INLINE)) {
    const label = m[1].trim();
    if (/^(?:K|P|SC|DC|HDC|TR|CH|RS|WS|MC|CC|OR|AND|NOTE)$/.test(label) || /(?:^|\s)(?:ROWS?|ROUNDS?|RNDS?)$/.test(label)) continue;
    if (ROW_A.test(m[0]) || ROW_B.test(m[0]) || ROW_NEXT.test(m[0])) continue;
    cuts.push({ at: m.index, label, len: m[0].length });
  }
  cuts.sort((a, b) => a.at - b.at);
  const out = [];
  let pos = 0;
  let pendingLabel;
  for (const c of cuts) {
    if (c.at < pos) continue;
    const piece = text.slice(pos, c.at).trim();
    if (piece) out.push({ label: pendingLabel, text: piece });
    pendingLabel = c.label;
    pos = c.at + c.len;
    if (c.label === void 0) pendingLabel = void 0;
  }
  const rest = text.slice(pos).trim();
  if (rest || pendingLabel) out.push({ label: pendingLabel, text: rest });
  return out.filter((p) => p.text || p.label);
}
function parseAbbrev(line) {
  const t = clean(line);
  let m = t.match(/^([A-Za-z0-9][\w.&/() ]{0,12}?)\s*(?:[–—=:~]|\s-\s)\s*(.{2,80})$/);
  if (m) return { abbr: m[1].trim(), meaning: m[2].trim() };
  m = t.match(/^([A-Z][A-Za-z ]{2,40}?)\s+((?:[a-z][a-z.]{0,4})(?:\s[a-z][a-z.]{0,4}){0,3})$/);
  if (m) return { abbr: m[2].trim(), meaning: m[1].trim() };
  m = t.match(/^([A-Za-z][A-Za-z.()\-/]{0,8}(?:\s[a-z.]{1,3})?)\s{1,3}([A-Z][a-z].{1,60})$/);
  if (m) return { abbr: m[1].trim(), meaning: m[2].trim() };
  return null;
}
function parsePattern(input, opts) {
  const warnings = [];
  let groupN = 0;
  const mark = (ids, role, group = ++groupN) => {
    if (opts.trace) {
      for (const id of ids) if (id) opts.trace.set(id, { role, group });
    }
  };
  const pages = input.pages ?? [{ n: 1, w: 612, h: 792, lines: input.lines ?? [] }];
  const sig = (t) => t.replace(/\d+/g, "#").toLowerCase();
  const seen = {};
  for (const p of pages) for (const k of new Set(p.lines.filter((l) => (l.y ?? 400) < p.h * 0.09 || (l.y ?? 0) > p.h * 0.91).map((l) => sig(l.t)))) seen[k] = (seen[k] ?? 0) + 1;
  const lines = [];
  for (const p of pages)
    for (const l of p.lines) {
      const t = clean(l.t);
      if (!t) continue;
      const edge = (l.y ?? 400) < p.h * 0.09 || (l.y ?? 0) > p.h * 0.91;
      if (edge && pages.length > 1 && (seen[sig(t)] ?? 0) >= 2) {
        mark([l.id], "PAGE_FURNITURE");
        continue;
      }
      if (JUNK.some((re) => re.test(t))) {
        mark([l.id], "PAGE_FURNITURE");
        continue;
      }
      lines.push({ ...l, t, page: p.n });
    }
  const sizeChars = {};
  for (const l of lines) if (l.s) sizeChars[l.s.toFixed(1)] = (sizeChars[l.s.toFixed(1)] ?? 0) + l.t.length;
  const body = Number(Object.entries(sizeChars).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0) || 0;
  let title = "";
  let titleIdx = [];
  const firstPage = lines.filter((l) => l.page === pages[0].n).slice(0, 14);
  if (body && firstPage.some((l) => (l.s ?? 0) >= body * 1.3)) {
    const max = Math.max(...firstPage.map((l) => l.s ?? 0));
    const idx = firstPage.map((l, i) => (l.s ?? 0) >= max * 0.92 ? i : -1).filter((i) => i >= 0);
    const run = [idx[0]];
    for (let k = 1; k < idx.length && idx[k] === run[run.length - 1] + 1; k++) run.push(idx[k]);
    title = run.map((i) => firstPage[i].t).join(" ");
    titleIdx = run;
  } else {
    const i = firstPage.findIndex(
      (l) => l.t.length > 3 && l.t.length < 70 && letterShare(l.t) > 0.6 && /[a-z]/i.test(l.t) && l.t.split(" ").length <= 10 && !looksLikeRunningHeader(l.t) && !Object.values(HEAD).some((re) => re.test(l.t)) && !rowMeta(l.t).label && !/^(?:designed|by|pattern by|©)/i.test(l.t)
    );
    if (i >= 0) {
      title = firstPage[i].t;
      titleIdx = [i];
      const nx = firstPage[i + 1];
      if (nx && /^(?:with|and|for|in|of|&)\b/i.test(nx.t) && nx.t.length < 40) {
        title += ` ${nx.t}`;
        titleIdx.push(i + 1);
      }
    }
  }
  const titleLines = new Set(titleIdx.map((i) => firstPage[i]));
  mark([...titleLines].map((l) => l.id), "TITLE");
  title = titleCase(title.replace(/\s*[-–—:]\s*$/, "").trim()) || opts.fallbackTitle || "Imported pattern";
  const captionOf = /* @__PURE__ */ new Map();
  const captionLines = /* @__PURE__ */ new Set();
  (input.photos ?? []).forEach((p, i) => {
    const pg = pages.find((x) => x.n === p.page);
    const cap2 = pg?.lines.find(
      (l) => l.y !== void 0 && l.y > p.y + p.h - 2 && l.y < p.y + p.h + 24 && clean(l.t).length <= 70 && (l.x === void 0 || p.x === void 0 || l.x >= p.x - 6 && l.x <= p.x + p.w) && (!body || (l.s ?? body) < body * 0.97) && !rowMeta(clean(l.t)).label
    );
    if (cap2) {
      captionLines.add(cap2);
      mark([cap2.id], "CAPTION");
      if (!/^(?:uncaptioned|photo|image|illustration)$/i.test(clean(cap2.t))) captionOf.set(i, clean(cap2.t));
    }
  });
  const blocks = [];
  const isHeading = (l) => {
    const t = l.t;
    if (rowMeta(t).label || t.length > 64) return false;
    if (Object.values(HEAD).some((re) => re.test(t)) || SECTION_WORDS.test(t)) return true;
    if (!body && t.length <= 32 && t.replace(/[^A-Za-z]/g, "").length >= 4 && /^[A-Z]/.test(t) && !/[\d,;.]/.test(t) && t.split(" ").length <= 4 && letterShare(t) > 0.7 && !looksLikeRunningHeader(t)) return true;
    if (/[,;]\s|\.\s+\S/.test(t)) return false;
    if (body && (l.s ?? 0) >= body * 1.12) return true;
    if (l.b && t.length <= 48 && !endsSentence(t.replace(/:$/, ""))) return true;
    return isCapsLine(t) && !INLINE.gauge.test(t);
  };
  let listMode = false;
  for (const raw of lines) {
    if (titleLines.has(raw) || [...captionLines].some((c) => c.t === raw.t && c.y === raw.y && raw.page === pages.find((pg) => pg.lines.includes(c))?.n)) continue;
    if (!body && looksLikeRunningHeader(raw.t) && raw.t.length > 8) {
      mark([raw.id], "PAGE_FURNITURE");
      continue;
    }
    const bullet = BULLET.test(raw.t);
    const l = bullet ? { ...raw, t: raw.t.replace(BULLET, "") } : raw;
    const heading = isHeading(l) && !(listMode && !Object.values(HEAD).some((re) => re.test(l.t.replace(/:$/, ""))) && !SECTION_WORDS.test(l.t) && !(body && (l.s ?? 0) >= body * 1.12));
    if (heading) listMode = [HEAD.materials, HEAD.gauge, HEAD.sizes, HEAD.abbreviations].some((re) => re.test(l.t.replace(/:$/, "")));
    else if (INLINE.materials.test(l.t)) listMode = true;
    else if (looksLikeInstruction(l.t)) listMode = false;
    const prev = blocks[blocks.length - 1];
    const labelWrap = prev && !prev.heading && /\b\d+(?:st|nd|rd|th)\)?$/i.test(prev.t) && /^(?:rows?|rounds?|rnds?)\b/i.test(l.t);
    const continues = prev && !prev.heading && (labelWrap || startsLower(l.t) || /^(?:or|and|&|OR ANY)\b/.test(l.t) || /(?:[,(&]|\b(?:or|and|of|for|in|with|result in))$/i.test(prev.t));
    const newItem = heading || bullet || !prev || prev.heading || listMode && !continues || rowMeta(l.t).label && !labelWrap || NUMBERED.test(l.t) || INLINE.gauge.test(l.t) || INLINE.sizes.test(l.t) || INLINE.materials.test(l.t);
    const gap = prev && l.page === prev.page && l.y !== void 0 && (l.s ?? body) ? l.y - prev.y > (l.s || body || 10) * 2.1 : false;
    const join2 = labelWrap && !gap || !newItem && !gap && prev && (!endsSentence(prev.t) || startsLower(l.t)) && !(prev.page !== l.page && endsSentence(prev.t));
    if (join2 && prev) {
      prev.t = /[a-z]-$/.test(prev.t) && startsLower(l.t) ? prev.t.slice(0, -1) + l.t : `${prev.t} ${l.t}`;
      prev.y = l.y ?? prev.y;
      prev.page = l.page;
      prev.ids.push(raw.id ?? "");
    } else blocks.push({ t: l.t, heading, size: l.s ?? 0, page: l.page, y: l.y ?? 0, ids: [raw.id ?? ""] });
  }
  const out = { title, intro: [], sizes: [], materials: [], gauge: [], abbreviations: [], notes: [], sections: [], photos: [], source: opts.source, warnings };
  let mode = "intro";
  let section = null;
  let stepNo = 0;
  const allText = [];
  const pushStep = (piece) => {
    if (!section) {
      section = { title: "", steps: [] };
      out.sections.push(section);
    }
    if (piece.label && !piece.text) {
      section = { title: titleCase(piece.label), steps: [] };
      out.sections.push(section);
      return;
    }
    const numbered = piece.text.match(NUMBERED);
    let meta = rowMeta(piece.text);
    if (!meta.label && numbered) meta = { label: `Row ${numbered[1]}`, kind: "row", text: piece.text.slice(numbered[0].length), rowStart: +numbered[1], rowEnd: +numbered[1] };
    if (piece.label && meta.label) meta.label = `${titleCase(piece.label)} \xB7 ${meta.label}`;
    else if (piece.label) meta.label = titleCase(piece.label);
    section.steps.push({ id: `s${++stepNo}`, ...meta, text: meta.text || piece.text, techniques: [] });
    allText.push(piece.text);
  };
  const newSection = (t) => {
    section = { title: titleCase(t.replace(/:$/, "")), steps: [] };
    out.sections.push(section);
    mode = "steps";
  };
  for (const b of blocks) {
    const t = b.t;
    const role = (r) => mark(b.ids, r);
    if (b.heading) {
      const h = t.replace(/:$/, "");
      role(Object.values(HEAD).some((re) => re.test(h)) ? "HEADING" : mode === "materials" && !out.materials.length && !/instructions|directions|pattern/i.test(h) ? "MATERIALS" : "SECTION");
      if (HEAD.materials.test(h)) mode = "materials";
      else if (HEAD.gauge.test(h)) mode = "gauge";
      else if (HEAD.abbreviations.test(h)) mode = "abbreviations";
      else if (HEAD.sizes.test(h)) mode = "sizes";
      else if (HEAD.notes.test(h)) mode = "notes";
      else if (mode === "materials" && !out.materials.length && !/instructions|directions|pattern/i.test(h)) out.materials.push(h);
      else newSection(h);
      continue;
    }
    const designer = t.match(INLINE.designer);
    if (designer && !out.designer && t.length < 70) {
      role("BYLINE");
      out.designer = designer[1].replace(/[.,;]$/, "");
      continue;
    }
    const mat = t.match(INLINE.materials);
    if (mat) {
      role("MATERIALS");
      mode = "materials";
      out.materials.push(...splitList(mat[1]));
      continue;
    }
    const g = t.match(INLINE.gauge);
    if (g && t.length < 180) {
      role("GAUGE");
      out.gauge.push(g[1].replace(/^[:\s]+/, ""));
      if (mode === "materials") mode = "gauge";
      continue;
    }
    const sz = t.match(INLINE.sizes);
    if (sz && t.length < 200) {
      role("SIZES");
      out.sizes.push(sz[1] ?? sz[2]);
      continue;
    }
    if (/^(?:directions are given|instructions are (?:written|given)|note\s*:)/i.test(t)) {
      role("NOTE");
      out.notes.push(t.replace(/^note\s*:\s*/i, ""));
      continue;
    }
    const before = { st: allText.length, m: out.materials.length, g: out.gauge.length, z: out.sizes.length, a: out.abbreviations.length, n: out.notes.length, i: out.intro.length };
    switch (mode) {
      case "materials":
        if (looksLikeInstruction(t)) {
          mode = "steps";
          splitRunIn(t).forEach(pushStep);
        } else out.materials.push(...splitList(t));
        break;
      case "gauge":
        if (looksLikeInstruction(t)) {
          mode = "steps";
          splitRunIn(t).forEach(pushStep);
        } else out.gauge.push(t);
        break;
      case "sizes":
        if (looksLikeInstruction(t)) {
          mode = "steps";
          splitRunIn(t).forEach(pushStep);
        } else out.sizes.push(t);
        break;
      case "abbreviations": {
        if (looksLikeInstruction(t)) {
          mode = "steps";
          splitRunIn(t).forEach(pushStep);
          break;
        }
        const AB = "(?:sl st|s c|d c|h d c|tr c|dc tr|[A-Za-z][\\w()./]{0,6})";
        const many = [...t.matchAll(new RegExp(`(?:^|\\s)(${AB})\\s+[-\u2013\u2014=~]\\s+(.+?)(?=\\s+${AB}\\s+[-\u2013\u2014=~]\\s|$)`, "g"))];
        if (many.length > 1) many.forEach((m) => out.abbreviations.push({ abbr: m[1].trim(), meaning: m[2].trim() }));
        else {
          const a = parseAbbrev(t);
          if (a) out.abbreviations.push(a);
          else if (t.length > 80) out.notes.push(t);
        }
        break;
      }
      case "notes":
        if (looksLikeInstruction(t)) {
          mode = "steps";
          splitRunIn(t).forEach(pushStep);
        } else out.notes.push(t);
        break;
      case "intro":
        if (looksLikeInstruction(t)) {
          mode = "steps";
          splitRunIn(t).forEach(pushStep);
        } else out.intro.push(t);
        break;
      default:
        splitRunIn(t).forEach(pushStep);
    }
    if (allText.length > before.st) role("STEP");
    else if (out.materials.length > before.m) role("MATERIALS");
    else if (out.gauge.length > before.g) role("GAUGE");
    else if (out.sizes.length > before.z) role("SIZES");
    else if (out.abbreviations.length > before.a) role("ABBREV");
    else if (out.notes.length > before.n || out.intro.length > before.i) role("NOTE");
  }
  out.sections = out.sections.filter((s) => s.steps.length);
  const corpus = [out.materials.join(" "), allText.join(" ")].join(" ");
  out.craftId = guessCraft(corpus);
  for (const s of out.sections) for (const st of s.steps) st.techniques = techniquesIn(`${st.label ?? ""} ${st.text}`, out.craftId);
  (input.photos ?? []).forEach((p, i) => {
    out.photos.push({ uri: opts.photoUri ? opts.photoUri(p, i) : p.data, w: p.pxW ?? p.w, h: p.pxH ?? p.h, caption: captionOf.get(i) });
  });
  const area = (i) => (input.photos[i].w ?? 0) * (input.photos[i].h ?? 0);
  if (out.photos.length > 1) {
    const big = out.photos.map((_, i) => i).sort((a, b) => area(b) - area(a))[0];
    if (big > 0) out.photos.unshift(...out.photos.splice(big, 1));
  }
  if (!out.sections.length) warnings.push("No steps were found. You can still view the original and count by hand.");
  if (!out.materials.length) warnings.push("No materials list was found.");
  return out;
}
function looksLikeInstruction(t) {
  return !!rowMeta(t).label || NUMBERED.test(t) || /^(?:with|using|cast on|ch \d|chain|starting|beg(?:in)?|work|join|attach|make|knit|purl|rep(?:eat)?|turn|fasten|sl(?:ip)?)\b/i.test(t) || ROW_MARK_INLINE.test(t);
}
function splitList(t) {
  const parts = t.split(/\s*(?:;|•|▪|\n)\s*/).map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts : [t];
}
function titleCase(s) {
  if (s !== s.toUpperCase()) return s;
  const small = /* @__PURE__ */ new Set(["a", "an", "and", "at", "for", "in", "of", "on", "or", "the", "to", "with"]);
  return s.toLowerCase().split(" ").map((w, i) => i > 0 && small.has(w) ? w : w.replace(/(^|[(/-])([a-z’'])/g, (_m, a, b) => a + b.toUpperCase())).join(" ");
}

// src/core/labeled.ts
function ordered(doc) {
  const top = (e) => {
    const p = doc.pages.find((x) => x.n === e.page);
    if (!p) return 0;
    const order = new Map(p.words.map((w, i) => [w.id, i]));
    if (e.region) {
      const r = p.regions.find((x) => x.id === e.region);
      if (!r) return 0;
      const [x0, y0, x1] = r.box;
      const below = p.words.findIndex((w) => w.box[1] >= y0 && w.box[0] < x1 && w.box[2] > x0);
      const any = p.words.findIndex((w) => w.box[1] >= y0);
      return (below >= 0 ? below : any >= 0 ? any : p.words.length) - 0.5;
    }
    return Math.min(...(e.words ?? []).map((w) => order.get(w) ?? 1e9));
  };
  return [...doc.entities].sort((a, b) => a.page - b.page || top(a) - top(b));
}
function parseLabeled(doc) {
  const out = {
    title: "",
    designer: void 0,
    craftId: void 0,
    intro: [],
    sizes: [],
    materials: [],
    gauge: [],
    abbreviations: [],
    notes: [],
    sections: [],
    photos: [],
    source: doc.file.kind === "pdf" ? "pdf" : "scan",
    warnings: []
  };
  let section = null;
  const stepLines = [];
  const flush = () => {
    if (!stepLines.length) return;
    const p = parsePattern({ lines: stepLines.map((t) => ({ t })) }, { source: out.source });
    let steps = p.sections.flatMap((s) => s.steps);
    if (!steps.length) steps = [{ id: `l${out.sections.length}-${stepLines.length}`, label: null, kind: "step", text: stepLines.join(" "), techniques: [] }];
    if (!section) out.sections.push(section = { title: "", steps: [] });
    section.steps.push(...steps);
    stepLines.length = 0;
  };
  const figures = [];
  const placeOf = /* @__PURE__ */ new Map();
  const here = () => ({ section: out.sections.length - 1, after: section?.steps.length ?? 0 });
  for (const e of ordered(doc)) {
    if (e.region) {
      flush();
      const pg = doc.pages.find((x) => x.n === e.page);
      const r = pg?.regions.find((x) => x.id === e.region);
      if (pg && r && e.label !== "DECORATION") {
        const cap2 = doc.relations.find((x) => x.type === "caption_of" && x.tail === e.id);
        const capE = cap2 && doc.entities.find((x) => x.id === cap2.head);
        figures.push({ id: e.id, kind: e.label, page: pg.n, box: r.box, pageW: pg.width, pageH: pg.height, image: pg.image, caption: capE ? entityText(doc, capE).replace(/\s+/g, " ").trim() : void 0, ...here() });
      }
      continue;
    }
    const t = entityText(doc, e).replace(/\s+/g, " ").trim();
    switch (e.label) {
      case "TITLE":
        out.title = out.title ? `${out.title} ${t}` : t;
        break;
      case "BYLINE":
        out.designer = t;
        break;
      case "SECTION":
        flush();
        out.sections.push(section = { title: t.replace(/:$/, ""), steps: [] });
        placeOf.set(e.id, here());
        break;
      case "STEP":
        if (!stepLines.length) placeOf.set(`batch:${e.id}`, here());
        placeOf.set(e.id, placeOf.get([...placeOf.keys()].filter((k) => k.startsWith("batch:")).pop()));
        stepLines.push(t);
        break;
      case "MATERIALS":
        out.materials.push(t);
        break;
      case "GAUGE":
        out.gauge.push(t);
        break;
      case "SIZES":
        out.sizes.push(t);
        break;
      case "ABBREV":
        out.abbreviations.push(...splitAbbrevs(t));
        break;
      case "NOTE":
        out.notes.push(t);
        break;
      default:
    }
    if (e.label !== "STEP") flush();
  }
  flush();
  for (const f of figures) {
    const to = doc.relations.find((r) => r.type === "illustrates" && r.head === f.id && placeOf.has(r.tail));
    if (to) Object.assign(f, placeOf.get(to.tail), { linked: true });
    if (f.section < 0 && to) f.section = 0;
  }
  out.craftId = out.craftId ?? guessCraft(out.sections.flatMap((x) => x.steps.map((st) => st.text)).join(" "));
  if (!out.title) out.title = doc.provenance.title ?? doc.file.name;
  const rows = out.sections.flatMap((s) => s.steps).map((st) => ({ text: st.text, segments: segmentRow(st.text) }));
  return { ...out, rows, figures };
}
function splitAbbrevs(t) {
  const parts = t.split(/\s+[–—=-]\s+|\s*:\s+/);
  if (parts.length < 2) return [{ abbr: t, meaning: "" }];
  const out = [];
  let abbr = parts[0].trim();
  for (let i = 1; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const m = last ? null : /^(.*\S)\s+(\S+)$/.exec(parts[i].trim());
    out.push({ abbr, meaning: (m ? m[1] : parts[i]).trim().replace(/[;,]$/, "") });
    abbr = m ? m[2] : "";
  }
  return out.filter((x) => x.abbr);
}

// src/core/pretty.ts
var COMMON = [
  { abbr: "st(s)", meaning: "stitch(es)" },
  { abbr: "beg", meaning: "beginning" },
  { abbr: "rep", meaning: "repeat" },
  { abbr: "rpt", meaning: "repeat" },
  { abbr: "rnd(s)", meaning: "round(s)" },
  { abbr: "inc", meaning: "increase" },
  { abbr: "dec", meaning: "decrease" },
  { abbr: "tog", meaning: "together" },
  { abbr: "patt", meaning: "pattern" },
  { abbr: "rem", meaning: "remaining" },
  { abbr: "RS", meaning: "right side (the side that will show)" },
  { abbr: "WS", meaning: "wrong side (the inside)" },
  { abbr: "MC", meaning: "main color" },
  { abbr: "CC", meaning: "contrast color" },
  { abbr: "yo", meaning: "yarn over" }
];
var KNIT = [
  { abbr: "k", meaning: "knit" },
  { abbr: "p", meaning: "purl" },
  { abbr: "k2tog", meaning: "knit 2 stitches together (a right-leaning decrease)" },
  { abbr: "p2tog", meaning: "purl 2 stitches together" },
  { abbr: "k3tog", meaning: "knit 3 stitches together" },
  { abbr: "ssk", meaning: "slip, slip, knit: slip 2 stitches one at a time knitwise, then knit them together through the back" },
  { abbr: "sl", meaning: "slip a stitch from the left needle to the right without working it" },
  { abbr: "psso", meaning: "pass the slipped stitch over the stitch just worked" },
  { abbr: "kfb", meaning: "knit into the front and back of the same stitch (an increase)" },
  { abbr: "m1", meaning: "make 1: lift the bar between stitches and knit into it (an increase)" },
  { abbr: "st st", meaning: "stockinette stitch: knit on the right side, purl on the wrong side" },
  { abbr: "dpn", meaning: "double-pointed needle" },
  { abbr: "cn", meaning: "cable needle" },
  { abbr: "wyib", meaning: "with yarn in back" },
  { abbr: "wyif", meaning: "with yarn in front" },
  { abbr: "pm", meaning: "place marker" },
  { abbr: "sm", meaning: "slip marker" }
];
var CROCHET = [
  { abbr: "ch(s)", meaning: "chain(s)" },
  { abbr: "sl st", meaning: "slip stitch" },
  { abbr: "sc", meaning: "single crochet" },
  { abbr: "hdc", meaning: "half double crochet" },
  { abbr: "dc", meaning: "double crochet" },
  { abbr: "tr", meaning: "treble crochet" },
  { abbr: "dtr", meaning: "double treble crochet" },
  { abbr: "sk", meaning: "skip" },
  { abbr: "sp(s)", meaning: "space(s)" },
  { abbr: "lp(s)", meaning: "loop(s)" },
  { abbr: "blo", meaning: "back loop only" },
  { abbr: "flo", meaning: "front loop only" }
];
var escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function glossaryFor(own, craft) {
  const out = /* @__PURE__ */ new Map();
  const key = (a) => a.toLowerCase().replace(/[.\s]/g, "");
  for (const a of own) if (a.abbr && a.meaning) out.set(key(a.abbr), { abbr: a.abbr.replace(/\.$/, ""), meaning: a.meaning });
  const extra = [...COMMON, ...craft === "crochet" ? CROCHET : craft === "knit" ? KNIT : [...KNIT, ...CROCHET]];
  for (const a of extra) if (!out.has(key(a.abbr))) out.set(key(a.abbr), a);
  return [...out.values()];
}
function forms(abbr) {
  const a = abbr.replace(/\./g, "").trim();
  const m = /^(.*)\((\w{1,3})\)$/.exec(a);
  return m ? [m[1] + m[2], m[1]] : [a];
}
function tokenize(text, glossary) {
  const meaning = /* @__PURE__ */ new Map();
  for (const g of glossary) {
    const fs = forms(g.abbr);
    fs.forEach((f, i) => {
      const plural = fs.length > 1 && i === 0;
      const m = fs.length > 1 ? g.meaning.replace(/\((\w{1,3})\)/g, plural ? "$1" : "") : g.meaning;
      if (f.length && !meaning.has(f.toLowerCase())) meaning.set(f.toLowerCase(), m);
    });
  }
  const alts = [...meaning.keys()].sort((a, b) => b.length - a.length).map((f) => escRe(f).replace(/\\? /g, "\\s"));
  if (!alts.length) return [{ text }];
  const re = new RegExp(`(?<![A-Za-z0-9])(?:${alts.join("|")})(?![A-Za-z])`, "gi");
  const out = [];
  let pos = 0;
  for (const m of text.matchAll(re)) {
    const w = m[0];
    if (w.length === 1 && !/^[\s\d,;.)]|^$/.test(text.slice(m.index + 1, m.index + 2))) continue;
    if (m.index > pos) out.push({ text: text.slice(pos, m.index) });
    out.push({ text: w, meaning: meaning.get(w.toLowerCase().replace(/\s+/g, " ")) });
    pos = m.index + w.length;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}
var MODERN = [
  [/\bh\.?\s?d\.?\s?c\b\.?/gi, "hdc"],
  [/\bd\.?\s?tr\b\.?/gi, "dtr"],
  [/\b([sd])\.\s?c\.(?=\s|,|;|$)/gi, (_, a) => `${a.toLowerCase()}c`],
  [/\b([sd])\s+c\b(?!\.\w)/gi, (_, a) => `${a.toLowerCase()}c`],
  [/\bsl\.?\s+st\b\.?/gi, "sl st"],
  [/\bp\.\s?s\.\s?s\.\s?o\.?/gi, "psso"],
  [/\b([kp])\.?\s?(\d+)\s?tog\b/gi, (_, a, n) => `${a.toLowerCase()}${n}tog`],
  [/\b([KP])\.?\s?(\d+)\b(?!\s*(?:sts?|stitches|rows?|rnds?|inch|in\.|oz|times))/g, (_, a, n) => `${a.toLowerCase()}${n}`],
  [/\b([kp])\s(\d+)\b(?!\s*(?:sts?|stitches|rows?|rnds?|inch|in\.|oz|times))/g, (_, a, n) => `${a}${n}`],
  [/\bch(?:ain)?\s?(\d+)\s+to turn all rows\b/gi, "ch $1, turn (end every row this way)"],
  [/\bch(?:ain)?\s?(\d+)\s+to turn\b/gi, "ch $1, turn"],
  [/\bthread over\b/gi, "yarn over"],
  [/\s+,/g, ","],
  [/\s{2,}/g, " "]
];
function modernize(text) {
  let t = text;
  for (const [re, to] of MODERN) t = t.replace(re, to);
  return t.trim();
}
var cap = (s) => s.replace(/^([("“]*)([a-z])/, (_, p, c) => p + c.toUpperCase());
function untilPhrase(u) {
  if (!u) return "";
  const c = /\s*\((\d+ [a-z]+)\)\s*$/i.exec(u);
  if (c) return `${untilPhrase(u.slice(0, c.index))} \xB7 ends with ${c[1]}`;
  const t = u.replace(/^all\s+/i, "").trim().toLowerCase();
  if (/^across(?: row)?$/.test(t) || t === "to end") return "to the end of the row";
  if (/^across ch(?:ain)?$/.test(t)) return "to the end of the chain";
  if (/^around$/.test(t)) return "all the way around";
  const last = /^to (?:within )?last (\d+) (sts?|stitches|ch|sc|dc)$/.exec(t);
  if (last) return `until ${last[1]} ${last[2]} remain`;
  return t;
}
var COUNT_UNITS = "sts?|stitches|sc|dc|hdc|tr|ch|sps?|spaces|loops?|meshes|blocks|shells|points|groups|ribs";
var COUNT_TAIL = new RegExp(`[\\s,;.]*(?:[\u2014\u2013-]\\s*|\\(\\s*|\\[\\s*)(\\d+)\\s+(${COUNT_UNITS})(?:\\s+(?:on needle|in all|in row|in rnd|remain(?:ing)?|left))?\\s*[)\\]]?\\.?\\s*$`, "i");
var COUNT_SENTENCE = new RegExp(`(?:^|[.;]\\s+)(?:there (?:are|should be|will be)|you should have|you now have|having)\\s+(\\d+)\\s+(${COUNT_UNITS})(?:\\s+(?:on (?:the )?needle|in all|in (?:the )?row|in (?:the )?rnd|remain(?:ing)?))?\\.?\\s*$`, "i");
var CAST_ON = new RegExp(`\\bcast on (\\d+)\\s+(sts?|stitches)\\b`, "i");
function stitchCount(text) {
  for (const re of [COUNT_TAIL, COUNT_SENTENCE]) {
    const m = re.exec(text);
    if (m) return { count: `${m[1]} ${m[2].toLowerCase().replace(/^stitches$/, "sts").replace(/^st$/, "sts")}`, rest: text.slice(0, m.index).replace(/[,;]\s*$/, "").trim() + (/[.]$/.test(text.slice(0, m.index).trim()) ? "" : ".") };
  }
  const c = CAST_ON.exec(text);
  if (c) return { count: `${c[1]} sts`, rest: text };
  return { rest: text };
}
function step(text, glossary) {
  const t = cap(text.replace(/^[,;.\s]+/, "").replace(/[,;]\s*$/, "").trim());
  return { text: t, tokens: tokenize(t, glossary) };
}
function mergeLists(steps, glossary) {
  const out = [];
  for (const x of steps) {
    const cont = /^(?:[A-JL-OQ-Z]|[A-Z][a-z]+)(?:,|\.?$|\s+then\b)/.test(x.text) && !/^(?:Then|Join|Turn|Work|Skip|Repeat|Rep|Rpt|Fasten|Cut|With|Insert|Draw|Sew|Continue|Place|Attach|Ch|Sc|Dc|Hdc|Tr|Sl|Knit|Purl|Bind|Cast|Slip|Break|Pick|Weave)\b/.test(x.text);
    const prev = out[out.length - 1];
    if (cont && prev) {
      const t = `${prev.text.replace(/[.]$/, "")}, ${x.text}`;
      out[out.length - 1] = { text: t, tokens: tokenize(t, glossary) };
    } else out.push(x);
  }
  return out;
}
function prettyRow(st, glossary, fallback) {
  const printed = st.text;
  const modern = modernize(printed);
  const { count, rest } = stitchCount(modern);
  const blocks = segmentRow(rest).map((s) => {
    const steps = mergeLists(s.chunks.map((c) => step(c.text, glossary)).filter((x) => x.text), glossary);
    if (s.kind === "work") return { kind: "work", steps };
    const until = untilPhrase(s.until);
    const heading = s.passes === 1 ? "Work once" : s.passes ? `Repeat ${s.passes} times in all` : until ? `Repeat ${until}` : "Repeat as needed";
    return { kind: "repeat", steps, passes: s.passes, heading };
  });
  const span = st.rowStart && st.rowEnd && st.rowEnd > st.rowStart ? st.rowEnd - st.rowStart + 1 : void 0;
  return {
    label: st.label ?? fallback,
    side: st.side,
    rows: span,
    count,
    blocks: blocks.filter((b) => b.steps.length),
    printed,
    reworded: modern.replace(/\s+/g, " ") !== printed.replace(/\s+/g, " ").trim()
  };
}
var PATTERN_ROW = /(?:^|(?<=[.;]\s{1,3}))(?:(\d{1,2})(?:st|nd|rd|th)\s+)?PATTERN\s+(ROW|RND|ROUND)\s*(\d{1,2})?\s*:\s*/gi;
function splitPatternRows(st) {
  const cuts = [...st.text.matchAll(PATTERN_ROW)];
  if (!cuts.length) return [st];
  const out = [];
  const head = st.text.slice(0, cuts[0].index).trim();
  if (head) out.push({ ...st, text: head });
  cuts.forEach((m, i) => {
    const end = i + 1 < cuts.length ? cuts[i + 1].index : st.text.length;
    const n = m[1] ?? m[3];
    const unit = /^r(?:nd|ound)$/i.test(m[2]) ? "Pattern rnd" : "Pattern row";
    out.push({ ...st, id: `${st.id}.p${i}`, label: n ? `${unit} ${n}` : unit, side: void 0, rowStart: void 0, rowEnd: void 0, text: st.text.slice(m.index + m[0].length, end).trim() });
  });
  return out;
}
function splitStep(st) {
  const pieces = splitRunIn(st.text);
  if (pieces.length < 2) return [st];
  return pieces.map((p, i) => {
    if (i === 0 && !p.label) return { ...st, text: p.text };
    const meta = rowMeta(p.text);
    const label = p.label ? cap(p.label.toLowerCase()) : meta.label;
    return { ...st, id: `${st.id}.${i}`, ...meta, label, text: meta.text };
  });
}
var figOf = (f) => ({ kind: f.kind, page: f.page, box: f.box, pageW: f.pageW, pageH: f.pageH, image: f.image, caption: f.caption });
function prettyPattern(p) {
  const glossary = glossaryFor(p.abbreviations, p.craftId);
  const figs = p.figures ?? [];
  const atTop = (f) => f.section < 0 || f.kind === "PHOTO" && !f.linked;
  const sections = p.sections.map((s, si) => {
    let n = 0;
    const from = [];
    const rows = s.steps.flatMap((st, oi) => {
      const parts = splitStep(st).flatMap(splitPatternRows).filter((x) => x.text.trim() && x.text.replace(/[.:\s]+$/, "").toLowerCase() !== (x.label ?? "").toLowerCase());
      parts.forEach(() => from.push(oi));
      return parts;
    }).map((st) => prettyRow(st, glossary, `Step ${++n}`));
    const figures = figs.filter((f) => f.section === si && !atTop(f)).map((f) => {
      const at = from.findIndex((oi) => oi >= f.after);
      return { before: at < 0 ? rows.length : at, fig: figOf(f) };
    });
    return { title: s.title, rows, figures };
  }).filter((s) => s.rows.length || s.figures.length);
  const used = new Set(sections.flatMap((s) => s.rows.flatMap((r) => r.blocks.flatMap((b) => b.steps.flatMap((x) => x.tokens.filter((t) => t.meaning).map((t) => t.text.toLowerCase().replace(/\s+/g, " ")))))));
  return {
    title: p.title,
    designer: p.designer,
    craft: p.craftId,
    sizes: p.sizes,
    materials: p.materials,
    gauge: p.gauge,
    notes: p.notes,
    photos: figs.filter(atTop).map(figOf),
    glossary: glossary.filter((g) => forms(g.abbr).some((f) => used.has(f.toLowerCase())) || p.abbreviations.some((a) => a.abbr === g.abbr)),
    sections
  };
}
var stepCount = (r) => r.blocks.reduce((n, b) => n + b.steps.length, 0);

// src/core/export/pretty.ts
var esc2 = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
var prettyOf = (doc) => prettyPattern(parseLabeled(doc));
var tokens = (ts) => ts.map((t) => t.meaning ? `<button type="button" class="yc-ab" data-m="${esc2(t.meaning)}" aria-label="${esc2(`${t.text}: ${t.meaning}`)}">${esc2(t.text)}</button>` : esc2(t.text)).join("");
var stepLi = (ts, n) => `<li><label><input type="checkbox" aria-label="Step ${n} done"><span class="yc-num" aria-hidden="true">${n}</span><span class="yc-t">${tokens(ts)}</span></label></li>`;
function block(b, start) {
  const list2 = `<ol class="yc-steps" start="${start}">${b.steps.map((s, i) => stepLi(s.tokens, start + i)).join("")}</ol>`;
  if (b.kind === "work") return list2;
  const counter = b.passes ? `<span class="yc-passes" role="group" aria-label="Passes done">${Array.from({ length: b.passes }, (_, i) => `<button type="button" class="yc-pass" aria-pressed="false" aria-label="Pass ${i + 1} of ${b.passes}">${i + 1}</button>`).join("")}</span>` : `<span class="yc-passes"><button type="button" class="yc-tally" aria-label="Count one more pass">+1</button><output class="yc-n">0</output> done</span>`;
  return `<div class="yc-rep"${b.passes ? ` data-passes="${b.passes}"` : ""}><div class="yc-rep-h"><span class="yc-rep-t"><span aria-hidden="true">\u21BB</span> ${esc2(b.heading)}</span>${counter}</div>${list2}</div>`;
}
function prettyCard(r) {
  let n = 1;
  const body = r.blocks.map((b) => {
    const h = block(b, n);
    n += b.steps.length;
    return h;
  }).join("");
  const chips = [
    r.side ? `<span class="yc-side ${r.side.toLowerCase()}" title="${r.side === "RS" ? "Right side: the side that will show" : "Wrong side: the inside"}">${r.side}</span>` : "",
    r.rows ? `<span class="yc-chip">${r.rows} ${/rnd|round/i.test(r.label) ? "rounds" : "rows"}</span>` : "",
    r.count ? `<span class="yc-count">Ends with <b>${esc2(r.count)}</b></span>` : ""
  ].join("");
  const steps = stepCount(r);
  return `<article class="yc-row${r.side ? ` ${r.side.toLowerCase()}` : ""}">
<header><h4>${esc2(r.label)}</h4>${chips}<span class="yc-of" aria-live="polite">${steps > 1 ? `${steps} steps` : ""}</span></header>
${body}
<details class="yc-printed"><summary>${r.reworded ? "As printed (wording updated above)" : "As printed"}</summary><p>${esc2(r.printed)}</p></details>
</article>`;
}
var KIND_NAME = { PHOTO: "Photo", ILLUSTRATION: "Illustration", CHART: "Chart", TABLE: "Table" };
var pageKey = (f) => `yc-pg-${f.page}`;
function pageStyles(p) {
  const pages = /* @__PURE__ */ new Map();
  for (const f of [...p.photos, ...p.sections.flatMap((s) => s.figures.map((x) => x.fig))]) if (f.image) pages.set(pageKey(f), f.image);
  return pages.size ? `<style>${[...pages].map(([k, img]) => `.${k}{background-image:url("${img.replace(/["\\\n]/g, "")}")}`).join("")}</style>` : "";
}
function figure(f, hero = false) {
  if (!f.image) return "";
  const [x0, y0, x1, y1] = f.box;
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const pos = (a, span, full) => full - span > 0.5 ? a / (full - span) * 100 : 0;
  const style = `aspect-ratio:${w.toFixed(1)}/${h.toFixed(1)};background-size:${(f.pageW / w * 100).toFixed(2)}% auto;background-position:${pos(x0, w, f.pageW).toFixed(2)}% ${pos(y0, h, f.pageH).toFixed(2)}%`;
  const name = `${KIND_NAME[f.kind] ?? "Picture"} from page ${f.page}`;
  if (f.caption && /^(?:photo(?:graph)?|illustration|chart|diagram|table|fig(?:ure)?\.?\s*\d*)\.?$/i.test(f.caption.trim())) f = { ...f, caption: void 0 };
  return `<figure class="yc-fig ${f.kind.toLowerCase()}${hero ? " hero" : ""}"><button type="button" class="yc-crop ${pageKey(f)}" style="${style}" aria-label="${esc2(`${name}${f.caption ? `: ${f.caption}` : ""}. Tap to enlarge`)}"></button><figcaption>${f.caption ? `${esc2(f.caption)} \xB7 ` : ""}<span>${esc2(name)}</span></figcaption></figure>`;
}
var prettyPhotos = (p) => p.photos.some((f) => f.image) ? `<div class="yc-photos">${p.photos.map((f, i) => figure(f, i === 0)).join("")}</div>` : "";
function prettyCards(p) {
  const body = p.sections.map((s) => {
    const items = [];
    for (let i = 0; i <= s.rows.length; i++) {
      for (const x of s.figures.filter((f) => f.before === i)) items.push(figure(x.fig));
      if (i < s.rows.length) items.push(prettyCard(s.rows[i]));
    }
    return `<section class="yc-sec">${s.title ? `<h3 class="yc-sec-h">${esc2(s.title)}</h3>` : ""}${items.join("\n")}</section>`;
  }).join("\n");
  return p.sections.some((s) => s.rows.length) ? pageStyles(p) + body : "";
}
var list = (title, xs, ul = false) => xs.length ? `<div><h4>${title}</h4>${ul ? `<ul>${xs.map((x) => `<li>${esc2(x)}</li>`).join("")}</ul>` : xs.map((x) => `<p>${esc2(x)}</p>`).join("")}</div>` : "";
function prettyIntro(p, open = true) {
  const prep = [list("Sizes", p.sizes), list("Materials", p.materials, true), list("Gauge", p.gauge), list("Notes", p.notes)].join("");
  const gl = p.glossary.length ? `<div class="yc-gloss"><h4>Abbreviations</h4><dl>${p.glossary.map((g) => `<div><dt>${esc2(g.abbr)}</dt><dd>${esc2(g.meaning)}</dd></div>`).join("")}</dl></div>` : "";
  return prep || gl ? `<details class="yc-prep"${open ? " open" : ""}><summary>Before you start</summary>${prep}${gl}</details>` : "";
}
var PRETTY_CSS = `
.yc { --yc-ink:#1f2a37; --yc-soft:#4b5563; --yc-rule:#ddd5c7; --yc-teal:#0f6b6b; --yc-tint:#e8f1ef; --yc-amber:#b45309; --yc-sand:#fdf3e1; color:var(--yc-ink); line-height:1.5; }
.yc-tools { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:8px 0 14px; }
.yc-tools button { font:inherit; font-weight:600; font-size:.9rem; min-height:38px; padding:4px 14px; border-radius:999px; border:1.5px solid var(--yc-rule); background:#fff; color:var(--yc-ink); cursor:pointer; }
.yc-tools button[aria-pressed="true"] { background:var(--yc-tint); border-color:var(--yc-teal); color:var(--yc-teal); }
.yc-prep { background:#fff; border:1.5px solid var(--yc-rule); border-radius:14px; padding:4px 16px 10px; margin:0 0 18px; }
.yc-prep > summary { font-weight:700; padding:10px 0; cursor:pointer; color:var(--yc-teal); }
.yc-prep h4 { margin:12px 0 4px; font-size:.78rem; text-transform:uppercase; letter-spacing:.05em; color:var(--yc-soft); }
.yc-prep p, .yc-prep ul { margin:2px 0; } .yc-prep ul { padding-left:20px; }
.yc-gloss dl { display:grid; grid-template-columns:repeat(auto-fill,minmax(210px,1fr)); gap:4px 16px; margin:4px 0; }
.yc-gloss dl div { display:flex; gap:8px; } .yc-gloss dt { font-weight:700; min-width:3.2em; } .yc-gloss dd { margin:0; color:var(--yc-soft); }
.yc-sec-h { font-size:1rem; text-transform:uppercase; letter-spacing:.06em; color:var(--yc-teal); margin:26px 0 10px; padding-bottom:6px; border-bottom:2px solid var(--yc-tint); }
.yc-row { background:#fff; border:1.5px solid var(--yc-rule); border-left:6px solid var(--yc-rule); border-radius:14px; padding:12px 14px 6px; margin:0 0 12px; transition:opacity .2s, border-color .2s; }
.yc-row.rs { border-left-color:var(--yc-teal); } .yc-row.ws { border-left-color:var(--yc-amber); }
.yc-row.current { box-shadow:0 0 0 3px #f2b44166; border-color:#e0a63a; }
.yc-row.done { opacity:.62; } .yc-row.done h4::after { content:" \u2713"; color:var(--yc-teal); }
.yc-row header { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:6px; }
.yc-row h4 { margin:0; font-size:1.12rem; }
.yc-side, .yc-chip, .yc-count { font-size:.8rem; font-weight:700; border-radius:999px; padding:2px 10px; white-space:nowrap; }
.yc-side.rs { background:var(--yc-tint); color:var(--yc-teal); } .yc-side.ws { background:var(--yc-sand); color:#8a4b0c; }
.yc-chip { background:#f1ede6; color:var(--yc-soft); }
.yc-count { background:#eef2ff; color:#3730a3; font-weight:600; } .yc-count b { font-weight:800; }
.yc-of { margin-left:auto; font-size:.8rem; color:var(--yc-soft); }
.yc-steps { list-style:none; margin:0; padding:0; }
.yc-num { flex:none; min-width:1.6em; height:1.6em; margin-top:1px; border-radius:999px; background:#f1ede6; color:var(--yc-soft); font-size:.78rem; font-weight:800; display:inline-grid; place-content:center; }
.yc-steps input:checked ~ .yc-num { background:var(--yc-tint); color:var(--yc-teal); }
.yc-steps li { border-top:1px solid #efe9df; } .yc-steps li:first-child { border-top:0; }
.yc-steps label { display:flex; gap:10px; align-items:flex-start; padding:8px 2px; min-height:44px; cursor:pointer; font-size:1.04rem; }
.yc-steps input { width:22px; height:22px; margin:2px 0 0; flex:none; accent-color:var(--yc-teal); }
.yc-steps input:checked ~ .yc-t { color:var(--yc-soft); text-decoration:line-through; text-decoration-color:#9ca3af; }
.yc-rep { border:2px dashed #d9a43a; background:#fffaf0; border-radius:12px; padding:6px 10px 2px; margin:6px 0; }
.yc-rep-h { display:flex; flex-wrap:wrap; align-items:center; gap:8px; justify-content:space-between; font-weight:700; color:#7a5a12; font-size:.92rem; padding:2px 0 4px; }
.yc-passes { display:inline-flex; flex-wrap:wrap; gap:4px; align-items:center; font-weight:600; }
.yc-pass, .yc-tally { font:inherit; font-size:.8rem; font-weight:700; min-width:30px; min-height:30px; border-radius:999px; border:1.5px solid #d9a43a; background:#fff; color:#7a5a12; cursor:pointer; }
.yc-pass[aria-pressed="true"] { background:#d9a43a; color:#fff; }
.yc-ab { font:inherit; color:inherit; background:none; border:0; padding:0; margin:0; border-bottom:1.5px dotted var(--yc-teal); cursor:help; position:relative; }
.yc-ab:hover { color:var(--yc-teal); }
.yc-ab:focus { outline:none; background:var(--yc-tint); border-radius:3px; }
.yc-ab:focus::after { content:attr(data-m); position:absolute; left:0; top:calc(100% + 6px); z-index:9; width:max-content; max-width:min(260px,70vw); white-space:normal; text-align:left; font-size:.85rem; font-weight:600; line-height:1.35; background:var(--yc-ink); color:#fff; padding:6px 10px; border-radius:8px; box-shadow:0 4px 14px rgb(0 0 0 / .2); text-decoration:none; }
.yc.full .yc-ab::before { content:attr(data-m); }
.yc.full .yc-ab { font-size:0; border-bottom:0; } .yc.full .yc-ab::before { font-size:1.04rem; color:var(--yc-teal); }
.yc-photos { display:grid; grid-template-columns:repeat(auto-fill,minmax(130px,1fr)); gap:10px; margin:4px 0 18px; }
.yc-photos .yc-fig.hero { grid-column:1/-1; }
.yc-fig { margin:0 0 12px; max-width:440px; }
.yc-photos .yc-fig { max-width:none; margin:0; }
.yc-fig.big { max-width:none; }
.yc-crop { display:block; width:100%; padding:0; border:1.5px solid var(--yc-rule); border-radius:12px; background-color:#fff; background-repeat:no-repeat; cursor:zoom-in; box-shadow:0 1px 4px rgb(0 0 0 / .08); }
.yc-photos .yc-fig.hero .yc-crop { width:min(100%, 300px); margin:0 auto; }
.yc-photos .yc-fig.hero figcaption { text-align:center; }
.yc-fig.big .yc-crop { cursor:zoom-out; }
.yc-fig figcaption { font-size:.84rem; color:var(--yc-soft); margin-top:4px; line-height:1.35; }
.yc-fig figcaption span { white-space:nowrap; }
.yc-fig.chart .yc-crop, .yc-fig.table .yc-crop { border-color:#d9a43a; }
.yc-printed { margin:4px 0 6px; font-size:.86rem; color:var(--yc-soft); }
.yc-printed summary { cursor:pointer; padding:4px 0; }
.yc-printed p { margin:4px 0; padding:8px 10px; background:#faf7f1; border-radius:8px; font-family:Georgia,'Times New Roman',serif; }
@media print { .yc-tools, .yc-printed, .yc-passes { display:none; } .yc-row { break-inside:avoid; } .yc-row.done { opacity:1; } }
`;
function wirePretty(root, store) {
  const save = () => {
    if (!store) return;
    try {
      const s = [...root.querySelectorAll(".yc-steps input")].map((i) => i.checked ? 1 : 0).join("");
      const p = [...root.querySelectorAll(".yc-pass")].map((b) => b.getAttribute("aria-pressed") === "true" ? 1 : 0).join("");
      const t = [...root.querySelectorAll(".yc-n")].map((o) => o.textContent).join(",");
      localStorage.setItem(store, JSON.stringify({ s, p, t }));
    } catch {
    }
  };
  const refresh = () => {
    let current = false;
    root.querySelectorAll(".yc-row").forEach((row) => {
      const boxes = [...row.querySelectorAll(".yc-steps input")];
      const reps = [...row.querySelectorAll(".yc-rep[data-passes]")];
      const left = boxes.filter((b) => !b.checked && !(b.closest(".yc-rep[data-passes]") && b.closest(".yc-rep").querySelectorAll('.yc-pass[aria-pressed="true"]').length === Number(b.closest(".yc-rep").getAttribute("data-passes")))).length;
      const repsDone = reps.every((r) => r.querySelectorAll('.yc-pass[aria-pressed="true"]').length === Number(r.getAttribute("data-passes")));
      const done = boxes.length > 0 && left === 0 && repsDone;
      row.classList.toggle("done", done);
      row.classList.toggle("current", !done && !current && (current = true));
      const of = row.querySelector(".yc-of");
      if (of && boxes.length > 1) of.textContent = done ? "Done" : `${boxes.length - left} of ${boxes.length} steps`;
    });
    save();
  };
  root.addEventListener("change", (e) => {
    const box = e.target;
    const rep = box.closest(".yc-rep");
    if (rep) {
      const inner = [...rep.querySelectorAll("input")];
      if (inner.every((i) => i.checked)) {
        const next = rep.querySelector('.yc-pass[aria-pressed="false"]');
        const tally = rep.querySelector(".yc-n");
        if (next || tally) {
          if (next) next.setAttribute("aria-pressed", "true");
          if (tally) tally.textContent = String(Number(tally.textContent) + 1);
          const more = !!rep.querySelector('.yc-pass[aria-pressed="false"]') || !!tally;
          if (more) setTimeout(() => {
            inner.forEach((i) => i.checked = false);
            refresh();
          }, 450);
        }
      }
    }
    refresh();
  });
  root.addEventListener("click", (e) => {
    const t = e.target;
    if (t.classList.contains("yc-crop")) {
      t.parentElement.classList.toggle("big");
    } else if (t.classList.contains("yc-pass")) {
      t.setAttribute("aria-pressed", t.getAttribute("aria-pressed") === "true" ? "false" : "true");
      t.closest(".yc-rep").querySelectorAll("input").forEach((i) => i.checked = false);
      refresh();
    } else if (t.classList.contains("yc-tally")) {
      const o = t.parentElement.querySelector(".yc-n");
      o.textContent = String(Number(o.textContent) + 1);
      t.closest(".yc-rep").querySelectorAll("input").forEach((i) => i.checked = false);
      refresh();
    } else if (t.dataset.yc === "full") {
      const on = root.classList.toggle("full");
      t.setAttribute("aria-pressed", String(on));
    } else if (t.dataset.yc === "reset") {
      root.querySelectorAll(".yc-steps input").forEach((i) => i.checked = false);
      root.querySelectorAll(".yc-pass").forEach((b) => b.setAttribute("aria-pressed", "false"));
      root.querySelectorAll(".yc-n").forEach((o) => o.textContent = "0");
      refresh();
    }
  });
  if (store) {
    try {
      const v = JSON.parse(localStorage.getItem(store) ?? "null");
      if (v) {
        root.querySelectorAll(".yc-steps input").forEach((i, k) => i.checked = v.s[k] === "1");
        root.querySelectorAll(".yc-pass").forEach((b, k) => b.setAttribute("aria-pressed", String(v.p[k] === "1")));
        const t = String(v.t).split(",");
        root.querySelectorAll(".yc-n").forEach((o, k) => o.textContent = t[k] || "0");
      }
    } catch {
    }
  }
  refresh();
}
var prettyTools = () => `<div class="yc-tools"><button type="button" data-yc="full" aria-pressed="false">Spell out abbreviations</button><button type="button" data-yc="reset">Clear ticks</button><span style="font-size:.85rem;color:#4b5563">Tap an abbreviation for its meaning.</span></div>`;
function toPrettyHtml(doc) {
  const p = prettyOf(doc);
  const pv = doc.provenance;
  const source = [pv.creator, pv.date, pv.identifier].filter(Boolean).join(" \xB7 ");
  const credit = [
    pv.source ? `Source: ${esc2(pv.source)}${pv.sourceUrl ? ` (<a href="${esc2(pv.sourceUrl)}">link</a>)` : ""}` : "",
    `Rights: ${esc2(licenseOf(doc).license)}`,
    pv.transcriptionNotes ? `Transcription notes: ${esc2(pv.transcriptionNotes)}` : ""
  ].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="${esc2(pv.language ?? "en")}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc2(p.title)}</title>
<style>
body { margin:0; background:#fbf8f3; font-family:'Atkinson Hyperlegible', system-ui, -apple-system, 'Segoe UI', sans-serif; }
main { max-width:720px; margin:0 auto; padding:24px 16px 60px; }
h1 { font-size:clamp(1.5rem,5vw,2.1rem); margin:0 0 4px; line-height:1.15; }
.by { color:#4b5563; margin:0 0 6px; }
footer { margin-top:30px; padding-top:12px; border-top:1px solid #ddd5c7; font-size:.82rem; color:#4b5563; }
footer p { margin:3px 0; } a { color:#0f6b6b; }
${PRETTY_CSS}
</style>
</head>
<body>
<main class="yc" id="yc">
<h1>${esc2(p.title)}</h1>
${p.designer || source ? `<p class="by">${esc2(p.designer ?? source)}</p>` : ""}
${prettyPhotos(p)}
${prettyTools()}
${prettyIntro(p)}
${prettyCards(p) || "<p>No steps labelled yet.</p>"}
<footer>${credit.map((c) => `<p>${c}</p>`).join("")}<p>Made with Hankbook from <i>${esc2(doc.file.name)}</i>. Ticks stay in this browser.</p></footer>
</main>
<script>
(${wirePretty.toString()})(document.getElementById('yc'), ${JSON.stringify(`hankbook:${doc.id}`)});
</script>
</body>
</html>
`;
}
var md = (s) => s.replace(/([\\*_`[\]<>#|])/g, "\\$1");
function toPrettyMarkdown(doc) {
  const p = prettyOf(doc);
  const pv = doc.provenance;
  const out = [`# ${md(p.title)}`];
  if (p.designer) out.push(`*${md(p.designer)}*`);
  const sec = (t, xs, bullets = false) => {
    if (!xs.length) return;
    out.push(`**${t}**`, ...xs.map((x) => bullets ? `- ${md(x)}` : md(x)), "");
  };
  if (p.sizes.length || p.materials.length || p.gauge.length || p.notes.length) {
    out.push("", "## Before you start", "");
    sec("Sizes", p.sizes);
    sec("Materials", p.materials, true);
    sec("Gauge", p.gauge);
    sec("Notes", p.notes);
  }
  if (p.glossary.length) out.push("", "## Abbreviations", "", ...p.glossary.map((g) => `- **${md(g.abbr)}**: ${md(g.meaning)}`));
  const figNote = (f) => `> *${KIND_NAME[f.kind] ?? "Picture"} on page ${f.page}${f.caption ? `: ${md(f.caption)}` : ""}*`;
  if (p.photos.length) out.splice(p.designer ? 2 : 1, 0, "", ...p.photos.map(figNote));
  for (const s of p.sections) {
    out.push("", `## ${md(s.title || "Instructions")}`);
    s.rows.forEach((r, i) => {
      for (const x of s.figures.filter((f) => f.before === i)) out.push("", figNote(x.fig));
      const meta = [r.side, r.rows ? `${r.rows} ${/rnd|round/i.test(r.label) ? "rounds" : "rows"}` : "", r.count ? `ends with ${r.count}` : ""].filter(Boolean);
      out.push("", `### ${md(r.label)}${meta.length ? ` \xB7 ${meta.join(" \xB7 ")}` : ""}`, "");
      let n = 1;
      for (const b of r.blocks) {
        if (b.kind === "work") for (const x of b.steps) out.push(`${n++}. [ ] ${md(x.text)}`);
        else {
          out.push(`${n++}. **\u21BB ${md(b.heading)}:**`);
          for (const x of b.steps) out.push(`    - [ ] ${md(x.text)}`);
        }
      }
      out.push("", `> As printed: ${md(r.printed)}`);
    });
    for (const x of s.figures.filter((f) => f.before >= s.rows.length)) out.push("", figNote(x.fig));
  }
  out.push("", "---", "", `Source: ${md([pv.creator, pv.date, pv.source].filter(Boolean).join(", ") || doc.file.name)}${pv.sourceUrl ? ` <${pv.sourceUrl}>` : ""}  `, `Rights: ${md(licenseOf(doc).license)}`, "");
  return out.join("\n");
}

// src/core/pdf.ts
var mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
function wordsOfRun(r, pageH, nextId) {
  const out = [];
  const top = pageH - r.y - r.size * 0.82;
  const bottom = pageH - r.y + r.size * 0.22;
  const len = Math.max(1, r.str.length);
  const re = /\S+/g;
  let m;
  while (m = re.exec(r.str)) {
    const x0 = r.x + r.w * m.index / len;
    const x1 = r.x + r.w * (m.index + m[0].length) / len;
    out.push({ id: nextId(), text: m[0], box: [round(x0), round(top), round(x1), round(bottom)] });
  }
  return out;
}
var round = (n) => Math.round(n * 10) / 10;
function buildLines(runs, pageW, pageH, nextWord, nextLine) {
  runs.sort((a, b) => b.y - a.y || a.x - b.x);
  const groups = [];
  for (const r of runs) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g.y - r.y) < Math.max(2, r.size * 0.4)) g.runs.push(r);
    else groups.push({ y: r.y, runs: [r] });
  }
  const raw = [];
  for (const g of groups) {
    g.runs.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const r of g.runs) {
      if (cur && r.x - cur.x1 < r.size * 1.6) {
        cur.runs.push(r);
        cur.x1 = Math.max(cur.x1, r.x + r.w);
        cur.size = Math.max(cur.size, r.size);
        cur.bold = cur.bold && r.bold;
      } else {
        cur = { runs: [r], x: r.x, x1: r.x + r.w, y: g.y, size: r.size, bold: r.bold };
        raw.push(cur);
      }
    }
  }
  const mid = pageW / 2;
  const inBody = (l) => pageH - l.y > pageH * 0.08 && pageH - l.y < pageH * 0.92;
  const leftL = raw.filter((l) => inBody(l) && l.x1 < mid + 6);
  const rightL = raw.filter((l) => inBody(l) && l.x > mid - 6);
  const ext = (ls) => ls.length ? Math.max(...ls.map((l) => l.y)) - Math.min(...ls.map((l) => l.y)) : 0;
  const body = raw.filter(inBody);
  const bodyH = body.length ? Math.max(...body.map((l) => l.y)) - Math.min(...body.map((l) => l.y)) : 0;
  let ordered2 = raw;
  if (leftL.length > 4 && rightL.length > 4 && body.length - leftL.length - rightL.length < body.length * 0.35 && ext(leftL) > bodyH * 0.35 && ext(rightL) > bodyH * 0.35) {
    ordered2 = [];
    let band = [];
    const flush = () => {
      ordered2.push(...band.filter((l) => l.x1 < mid + 6), ...band.filter((l) => !(l.x1 < mid + 6)));
      band = [];
    };
    for (const l of raw) {
      if (l.x < mid - 6 && l.x1 > mid + 6) {
        flush();
        ordered2.push(l);
      } else band.push(l);
    }
    flush();
  }
  const words = [];
  const lines = [];
  for (const l of ordered2) {
    const ws = [];
    let prev = null;
    for (const r of l.runs) {
      const part = wordsOfRun(r, pageH, nextWord);
      const touching = prev && !/\s$/.test(prev.str) && !/^\s/.test(r.str) && r.x - (prev.x + prev.w) < r.size * 0.12;
      if (touching && ws.length && part.length) {
        const last = ws[ws.length - 1];
        const first = part.shift();
        last.text += first.text;
        last.box = [last.box[0], Math.min(last.box[1], first.box[1]), first.box[2], Math.max(last.box[3], first.box[3])];
      }
      ws.push(...part);
      prev = r;
    }
    if (!ws.length) continue;
    words.push(...ws);
    const box = [Math.min(...ws.map((w) => w.box[0])), Math.min(...ws.map((w) => w.box[1])), Math.max(...ws.map((w) => w.box[2])), Math.max(...ws.map((w) => w.box[3]))];
    lines.push({ id: nextLine(), words: ws.map((w) => w.id), box, size: round(l.size), bold: l.bold });
  }
  return { words, lines };
}
async function objGet(objs, id) {
  return new Promise((resolve) => {
    try {
      if (objs.has?.(id)) return resolve(objs.get(id));
      objs.get(id, resolve);
    } catch {
      resolve(null);
    }
    setTimeout(() => resolve(null), 3e3);
  });
}
async function extractPdf(pdfjs, data, opts = {}) {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true, disableFontFace: true }).promise;
  const pages = [];
  let chars = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    let wordN = 0;
    let lineN = 0;
    const tc = await page.getTextContent();
    const boldOf = {};
    const runs = [];
    for (const it of tc.items) {
      if (!it.str?.trim()) continue;
      if (!(it.fontName in boldOf)) {
        const f = await objGet(page.commonObjs, it.fontName);
        boldOf[it.fontName] = /bold|black|heavy|semibold|demi/i.test(f?.name ?? "");
      }
      runs.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10, bold: boldOf[it.fontName] });
    }
    const { words, lines } = buildLines(runs, vp.width, vp.height, () => `p${n}w${++wordN}`, () => `p${n}l${++lineN}`);
    chars += words.reduce((a, w) => a + w.text.length, 0);
    const regions = [];
    try {
      const ops = await page.getOperatorList();
      const O = pdfjs.OPS;
      let ctm = vp.transform.slice();
      const stack = [];
      let rn = 0;
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i];
        if (fn === O.save) stack.push(ctm.slice());
        else if (fn === O.restore) ctm = stack.pop() ?? ctm;
        else if (fn === O.transform) ctm = mul(ctm, ops.argsArray[i]);
        else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject) {
          const w = Math.hypot(ctm[0], ctm[1]);
          const h = Math.hypot(ctm[2], ctm[3]);
          const x0 = ctm[4];
          const y0 = Math.min(ctm[5], ctm[5] + ctm[3]);
          if (w > vp.width * 0.08 && h > 30) regions.push({ id: `p${n}g${++rn}`, kind: "PHOTO", box: [round(x0), round(y0), round(x0 + w), round(y0 + h)], source: "pdf" });
        }
      }
    } catch {
    }
    const image = opts.render ? await opts.render(page, opts.renderScale ?? 1.5) : void 0;
    pages.push({ n, width: round(vp.width), height: round(vp.height), unit: "pt", image, textSource: "pdf", words, lines, regions, status: "todo" });
  }
  await doc.destroy();
  return { pages, scanned: chars < 40 * pages.length };
}

// src/core/prelabel.ts
var seq = 0;
var newId = (p) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
function lineText(page, lineId) {
  const line = page.lines.find((l) => l.id === lineId);
  if (!line) return "";
  const byId = new Map(page.words.map((w) => [w.id, w.text]));
  return line.words.map((w) => byId.get(w) ?? "").join(" ");
}
function toRaw(doc) {
  const pages = doc.pages.map((p) => ({
    n: p.n,
    w: p.width,
    h: p.height,
    lines: p.lines.map((l) => ({
      id: l.id,
      t: lineText(p, l.id),
      s: p.textSource === "pdf" ? l.size : void 0,
      b: l.bold,
      page: p.n,
      x: Math.round(l.box[0]),
      y: Math.round(l.box[3] - (l.size ?? (l.box[3] - l.box[1]) / 1.04) * 0.22)
    }))
  }));
  const photos = doc.pages.flatMap(
    (p) => p.regions.filter((r) => r.kind === "PHOTO" || r.kind === "ILLUSTRATION").map((r) => ({ page: p.n, x: r.box[0], y: r.box[1], w: r.box[2] - r.box[0], h: r.box[3] - r.box[1], data: "" }))
  );
  return { pages, photos };
}
function prelabel(doc) {
  const trace = /* @__PURE__ */ new Map();
  const raw = toRaw(doc);
  const parsed = parsePattern(raw, { source: doc.file.kind === "pdf" ? "pdf" : "scan", fallbackTitle: doc.provenance.title, trace });
  const entities = [];
  const relations = [];
  for (const page of doc.pages) {
    for (const r of page.regions) entities.push({ id: newId("e"), label: r.kind, page: page.n, region: r.id, origin: "prelabel" });
    let cur = null;
    let curGroup = -1;
    for (const line of page.lines) {
      const t = trace.get(line.id);
      if (!t) {
        cur = null;
        continue;
      }
      if (cur && t.group === curGroup && cur.label === t.role) cur.words.push(...line.words);
      else {
        cur = { id: newId("e"), label: t.role, page: page.n, words: [...line.words], origin: "prelabel" };
        curGroup = t.group;
        entities.push(cur);
      }
    }
  }
  const centre = (doc_, e) => {
    const p = doc_.pages.find((x) => x.n === e.page);
    const boxes = e.region ? [p.regions.find((r) => r.id === e.region).box] : p.words.filter((w) => e.words.includes(w.id)).map((w) => w.box);
    const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1])), x1 = Math.max(...boxes.map((b) => b[2])), y1 = Math.max(...boxes.map((b) => b[3]));
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, top: y0, bottom: y1 };
  };
  const pics = entities.filter((e) => e.label === "PHOTO" || e.label === "ILLUSTRATION" || e.label === "CHART");
  for (const cap2 of entities.filter((e) => e.label === "CAPTION")) {
    const c = centre(doc, cap2);
    const near = pics.filter((p) => p.page === cap2.page).map((p) => ({ p, d: Math.hypot(centre(doc, p).x - c.x, Math.min(Math.abs(c.top - centre(doc, p).bottom), Math.abs(centre(doc, p).top - c.bottom))) })).sort((a, b) => a.d - b.d)[0];
    if (near) relations.push({ id: newId("r"), type: "caption_of", head: cap2.id, tail: near.p.id, origin: "prelabel" });
  }
  let section = null;
  for (const e of entities) {
    if (e.label === "SECTION") section = e;
    if (e.label === "STEP" && section) relations.push({ id: newId("r"), type: "in_section", head: e.id, tail: section.id, origin: "prelabel" });
  }
  return { entities, relations, parsed };
}

// cli/main.ts
var args = process.argv.slice(2);
var flag = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return void 0;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
var bool = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
var read = (f) => upgradeDoc(JSON.parse(readFileSync(f, "utf8")));
var write = (f, d) => writeFileSync(f, typeof d === "string" ? d : JSON.stringify(d, null, 1));
var slug = (s) => s.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
async function main() {
  const cmd = args.shift();
  if (cmd === "extract") {
    const out = flag("out");
    const title = flag("title");
    const rights = flag("rights") ?? "unknown";
    const file = args[0];
    if (!file) throw new Error("extract needs a PDF");
    const data = new Uint8Array(readFileSync(file));
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const { pages, scanned } = await extractPdf(pdfjs, data);
    const doc = {
      schema: SCHEMA_VERSION,
      id: slug(basename(file)),
      file: { name: basename(file), sha256: createHash("sha256").update(data).digest("hex"), kind: "pdf" },
      provenance: { title, rights },
      pages,
      entities: [],
      relations: [],
      history: [{ at: (/* @__PURE__ */ new Date()).toISOString(), what: "extracted text layer" }]
    };
    if (scanned) console.error("This PDF has little or no text layer: it is a scan. Run python/prepare.py (OCR with Tesseract) or open it in the annotator.");
    write(out ?? `${doc.id}.hankbook.json`, doc);
    console.log(`${pages.length} pages, ${pages.reduce((a, p) => a + p.words.length, 0)} words, ${pages.reduce((a, p) => a + p.regions.length, 0)} picture regions \u2192 ${out ?? `${doc.id}.hankbook.json`}`);
  } else if (cmd === "prelabel") {
    for (const f of args) {
      const doc = read(f);
      const keep = doc.entities.filter((e) => e.origin !== "prelabel");
      const keepPages = new Set(keep.map((e) => e.page));
      const { entities, relations } = prelabel(doc);
      doc.entities = [...keep, ...entities.filter((e) => !keepPages.has(e.page))];
      const ids = new Set(doc.entities.map((e) => e.id));
      doc.relations = [...doc.relations.filter((r) => r.origin !== "prelabel"), ...relations.filter((r) => ids.has(r.head) && ids.has(r.tail))];
      for (const p of doc.pages) if (p.status !== "reviewed" && !keepPages.has(p.n)) p.status = "prelabelled";
      (doc.history ??= []).push({ at: (/* @__PURE__ */ new Date()).toISOString(), what: "prelabelled with rules" });
      write(f, doc);
      console.log(`${f}: ${entities.length} entities, ${relations.length} relations`);
    }
  } else if (cmd === "parse") {
    const p = parseLabeled(read(args[0]));
    console.log(JSON.stringify(p, null, 1));
  } else if (cmd === "export") {
    const format = flag("format") ?? "hf";
    const outDir = flag("out") ?? "export";
    const reviewed = bool("reviewed");
    mkdirSync(outDir, { recursive: true });
    const docs = args.map(read);
    const img = (d, n) => `images/${d.id}/page-${n}.png`;
    if (format === "hf") write(join(outDir, "pages.jsonl"), jsonl(docs.flatMap((d) => toHf(d, { onlyReviewed: reviewed, imagePath: (p) => p.image ? img(d, p.n) : null }))));
    else if (format === "rel") write(join(outDir, "relations.jsonl"), jsonl(docs.flatMap(toRelations)));
    else if (format === "rows") write(join(outDir, "rows.jsonl"), jsonl(docs.flatMap(toRows)));
    else if (format === "coco") write(join(outDir, "coco.json"), toCoco(docs, (d, p) => img(d, p.n)));
    else if (format === "alto") for (const d of docs) for (const p of d.pages) write(join(outDir, `${d.id}-p${p.n}.alto.xml`), toAlto(d, p));
    else if (format === "text") for (const d of docs) write(join(outDir, `${d.id}.txt`), toText(d));
    else if (format === "pretty") for (const d of docs) write(join(outDir, `${d.id}.pattern.html`), toPrettyHtml(d));
    else if (format === "md") for (const d of docs) write(join(outDir, `${d.id}.pattern.md`), toPrettyMarkdown(d));
    else throw new Error(`unknown format ${format}`);
    console.log(`${format} \u2192 ${outDir}`);
  } else {
    console.log(readFileSync(new URL(import.meta.url)).toString().split("\n").slice(0, 6).join("\n").replace(/^\/\/ ?/gm, ""));
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
