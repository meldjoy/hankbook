// Hankbook annotator: label words and picture regions on pattern pages, link captions
// and steps, review page by page, and export training data. Everything stays in this
// browser until you export it.
import { migrated } from './migrate';
// Typefaces travel with the app (nothing is fetched from a font service): Libre Caslon for
// headings and prose, Atkinson Hyperlegible for steps and controls
import '@fontsource/libre-caslon-text/latin-400.css';
import '@fontsource/libre-caslon-text/latin-400-italic.css';
import '@fontsource/atkinson-hyperlegible/latin-400.css';
import '@fontsource/atkinson-hyperlegible/latin-700.css';
import './style.css';

import { strToU8 } from 'fflate';

import { toAlto, toCoco, toText } from '../core/export';
import { PRETTY_CSS, prettyCard, prettyCards, prettyIntro, prettyOf, prettyPhotos, prettyTools, toPrettyHtml, toPrettyMarkdown, wirePretty } from '../core/export/pretty';
import { newId, prelabel } from '../core/prelabel';
import { glossaryFor, prettyRow } from '../core/pretty';
import { LABELS, REGION_KINDS, RELATIONS, entityBox, entityText, isDocSchema, isRegionKind, upgradeDoc, labelColor, unionBox, type Box, type Entity, type Label, type Page, type Provenance, type RegionKind, type RelationType, type YDoc } from '../core/schema';
import { datasetZip } from './bundle';
import { deleteDoc, listDocs, loadDoc, saveDoc } from './db';
import { fileToDataUrl, loadImages, loadPdf, reOcrPage } from './load';
import { openFeedback, openShare, sharePanel } from './outreach';
import { SAMPLES } from './samples';
import { endTour, startTour, tourActive, tourName, tourSeen, type TourName } from './tour';

type Mode = 'select' | 'region' | 'pan';
type Tab = 'label' | 'preview' | 'source';
// Craft: follow a pattern row by row. Improve Hankbook: label pages and export training data.
type AppMode = 'craft' | 'improve';
const startMode = (): AppMode => {
  const h = location.hash.slice(1);
  if (h === 'craft' || h === 'improve') return h;
  try {
    const v = localStorage.getItem('hankbook:mode');
    if (v === 'craft' || v === 'improve') return v;
  } catch {
    /* storage can be unavailable */
  }
  return 'craft';
};

const S = {
  doc: null as YDoc | null,
  pageIdx: 0,
  sel: new Set<string>(),
  selRegion: null as string | null,
  mode: (window.innerWidth < 900 ? 'pan' : 'select') as Mode,
  add: false, // touch: each tap adds to the selection
  zoom: 1,
  fit: true,
  linkFrom: null as string | null,
  pendingLink: null as { head: string; tail: string } | null,
  tab: 'label' as Tab,
  app: startMode(),
  showOrig: window.innerWidth >= 900, // Craft: the printed page beside the cards
  busy: '',
  undo: [] as string[],
  redo: [] as string[],
};

const app = document.getElementById('app')!;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const page = (): Page | undefined => S.doc?.pages[S.pageIdx];
const KEY_OF: Record<string, Label> = Object.fromEntries(LABELS.map((l) => [l.key, l.id]));
const REGION_KEY: Record<string, RegionKind> = Object.fromEntries(REGION_KINDS.map((r) => [r.key, r.id]));
const now = () => new Date().toISOString();

// ------------------------------------------------------------------ edits and undo
const snap = () => JSON.stringify({ e: S.doc!.entities, r: S.doc!.relations, p: S.doc!.pages.map((p) => ({ regions: p.regions, status: p.status })) });
function restore(s: string) {
  const v = JSON.parse(s);
  S.doc!.entities = v.e;
  S.doc!.relations = v.r;
  v.p.forEach((x: { regions: Page['regions']; status: Page['status'] }, i: number) => Object.assign(S.doc!.pages[i], x));
}
function edit(what: string, fn: () => void) {
  if (!S.doc) return;
  S.undo.push(snap());
  if (S.undo.length > 200) S.undo.shift();
  S.redo = [];
  fn();
  const p = page();
  if (p && p.status !== 'reviewed') p.status = p.status === 'todo' ? 'todo' : p.status;
  (S.doc.history ??= []).push({ at: now(), what });
  if (S.doc.history.length > 500) S.doc.history.splice(0, S.doc.history.length - 500);
  persist();
  render();
}
function undo() {
  if (!S.undo.length) return;
  S.redo.push(snap());
  restore(S.undo.pop()!);
  persist();
  render();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(snap());
  restore(S.redo.pop()!);
  persist();
  render();
}
let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => S.doc && saveDoc(S.doc), 400);
}

// ------------------------------------------------------------------ labelling actions
const entityOfWord = (w: string) => S.doc!.entities.find((e) => e.page === page()!.n && e.words?.includes(w));
const entityOfRegion = (r: string) => S.doc!.entities.find((e) => e.page === page()!.n && e.region === r);

function dropWords(words: Set<string>) {
  const doc = S.doc!;
  for (const e of doc.entities) if (e.words) e.words = e.words.filter((w) => !words.has(w));
  const gone = new Set(doc.entities.filter((e) => e.words && !e.words.length).map((e) => e.id));
  doc.entities = doc.entities.filter((e) => !gone.has(e.id));
  doc.relations = doc.relations.filter((r) => !gone.has(r.head) && !gone.has(r.tail));
}

function applyLabel(label: Label) {
  const p = page();
  if (!p) return;
  if (S.selRegion) {
    flash('Pictures take a picture kind (1–5). Select words to give them a text label.');
    return;
  }
  if (!S.sel.size) return flash('Select some words first: tap them, or drag a box around them.');
  const order = new Map(p.words.map((w, i) => [w.id, i]));
  const words = [...S.sel].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  edit(`label ${words.length} words ${label}`, () => {
    dropWords(S.sel);
    S.doc!.entities.push({ id: newId('e'), label, page: p.n, words, origin: 'human' });
  });
  S.sel.clear();
  render();
}

function applyRegionKind(kind: RegionKind) {
  const p = page();
  if (!p) return;
  if (S.selRegion) {
    const id = S.selRegion;
    edit(`region ${kind}`, () => {
      const r = p.regions.find((x) => x.id === id)!;
      r.kind = kind;
      const e = entityOfRegion(id);
      if (e) {
        e.label = kind;
        e.origin = 'human';
      } else S.doc!.entities.push({ id: newId('e'), label: kind, page: p.n, region: id, origin: 'human' });
    });
    return;
  }
  if (S.sel.size) {
    // A table or chart drawn with type: box the selected words as that kind of region
    const boxes = p.words.filter((w) => S.sel.has(w.id)).map((w) => w.box);
    addRegion(unionBox(boxes), kind);
    S.sel.clear();
    render();
  }
}

function addRegion(box: Box, kind: RegionKind) {
  const p = page()!;
  const id = `p${p.n}g${Date.now().toString(36)}`;
  edit(`draw ${kind}`, () => {
    p.regions.push({ id, kind, box, source: 'drawn' });
    S.doc!.entities.push({ id: newId('e'), label: kind, page: p.n, region: id, origin: 'human' });
  });
  S.selRegion = id;
  S.sel.clear();
}

function unlabel() {
  const p = page();
  if (!p) return;
  if (S.selRegion) {
    const id = S.selRegion;
    edit('delete region', () => {
      const e = entityOfRegion(id);
      p.regions = p.regions.filter((r) => r.id !== id);
      if (e) {
        S.doc!.entities = S.doc!.entities.filter((x) => x !== e);
        S.doc!.relations = S.doc!.relations.filter((r) => r.head !== e.id && r.tail !== e.id);
      }
    });
    S.selRegion = null;
    return;
  }
  if (!S.sel.size) return;
  edit(`unlabel ${S.sel.size} words`, () => dropWords(S.sel));
  S.sel.clear();
  render();
}

function selectEntity(e: Entity) {
  S.sel.clear();
  S.selRegion = null;
  if (e.region) S.selRegion = e.region;
  else for (const w of e.words ?? []) S.sel.add(w);
  render();
}

function selectedEntity(): Entity | undefined {
  if (S.selRegion) return entityOfRegion(S.selRegion);
  const es = new Set([...S.sel].map((w) => entityOfWord(w)));
  return es.size === 1 ? [...es][0] : undefined;
}

function startLink() {
  const e = selectedEntity();
  if (!e) return flash('Select one labelled block or picture first, then choose Link.');
  S.linkFrom = e.id;
  flash('Now tap the block or picture it belongs to.');
  render();
}

function finishLink(tail: Entity | undefined) {
  if (!S.linkFrom) return;
  if (!tail || tail.id === S.linkFrom) {
    S.linkFrom = null;
    flash('Link cancelled.');
    render();
    return;
  }
  S.pendingLink = { head: S.linkFrom, tail: tail.id };
  S.linkFrom = null;
  render();
}

function addRelation(type: RelationType) {
  const l = S.pendingLink;
  if (!l) return;
  edit(`link ${type}`, () => S.doc!.relations.push({ id: newId('r'), type, head: l.head, tail: l.tail, origin: 'human' }));
  S.pendingLink = null;
  render();
}

function prelabelPage(all = false, quiet = false) {
  const doc = S.doc!;
  const { entities, relations } = prelabel(doc);
  const pages = all ? doc.pages.filter((p) => p.status !== 'reviewed' && !doc.entities.some((e) => e.page === p.n && e.origin === 'human')).map((p) => p.n) : [page()!.n];
  edit(all ? 'prelabel unreviewed pages' : `prelabel page ${pages[0]}`, () => {
    const set = new Set(pages);
    // Replace everything on these pages, keeping the regions themselves
    const old = new Set(doc.entities.filter((e) => set.has(e.page)).map((e) => e.id));
    doc.entities = [...doc.entities.filter((e) => !set.has(e.page)), ...entities.filter((e) => set.has(e.page))];
    const ids = new Set(doc.entities.map((e) => e.id));
    doc.relations = [...doc.relations.filter((r) => !old.has(r.head) && !old.has(r.tail)), ...relations.filter((r) => ids.has(r.head) && ids.has(r.tail))];
    for (const p of doc.pages) if (set.has(p.n)) p.status = 'prelabelled';
  });
  if (!quiet) flash(`Labelled ${pages.length === 1 ? 'this page' : `${pages.length} pages`} with the rules. Check each block, fix what's wrong, then mark the page reviewed.`);
}

function toggleReviewed() {
  const p = page();
  if (!p) return;
  edit(p.status === 'reviewed' ? 'unmark reviewed' : 'mark reviewed', () => {
    p.status = p.status === 'reviewed' ? (S.doc!.entities.some((e) => e.page === p.n) ? 'prelabelled' : 'todo') : 'reviewed';
  });
}

// ------------------------------------------------------------------ loading
async function busy<T>(msg: string, fn: (set: (m: string) => void) => Promise<T>): Promise<T | undefined> {
  S.busy = msg;
  render();
  try {
    return await fn((m) => {
      S.busy = m;
      const el = document.getElementById('busy-msg');
      if (el) el.textContent = m;
    });
  } catch (e) {
    flash(`Something went wrong: ${e instanceof Error ? e.message : e}`);
    return undefined;
  } finally {
    S.busy = '';
    render();
  }
}

// Craft needs rows to show: a document nobody has labelled gets the rule-based labels first
function readyForCraft() {
  if (S.doc && !S.doc.entities.length) {
    prelabelPage(true, true);
    S.undo = [];
  }
  render();
}

function setApp(m: AppMode, quiet = false) {
  if (S.app === m) return;
  S.app = m;
  try {
    localStorage.setItem('hankbook:mode', m);
  } catch {
    /* ignore */
  }
  history.replaceState(null, '', `${location.pathname}${location.search}#${m}`);
  if (quiet) return;
  if (m === 'craft') readyForCraft();
  else render();
  if (!S.doc) fillLibrary();
}

function openDoc(d: YDoc) {
  S.doc = d;
  S.pageIdx = 0;
  S.sel.clear();
  S.selRegion = null;
  S.undo = [];
  S.redo = [];
  S.fit = true;
  S.tab = 'label';
  saveDoc(d);
  render();
}

async function openFiles(files: FileList | File[]) {
  const list = [...files];
  if (!list.length) return;
  const json = list.find((f) => f.name.endsWith('.json'));
  if (json) {
    const d = JSON.parse(await json.text()) as YDoc;
    // Files saved under the app's old name (Yarnchive, .yarnchive.json) open too
    if (!isDocSchema(d.schema)) return flash('That JSON file is not a Hankbook document.');
    upgradeDoc(d);
    // Page images chosen alongside the document replace the relative paths it points to
    const imgs = new Map(await Promise.all(list.filter((f) => f.type.startsWith('image/')).map(async (f) => [f.name, await fileToDataUrl(f)] as const)));
    let missing = 0;
    for (const p of d.pages) {
      if (p.image && !p.image.startsWith('data:')) {
        const hit = imgs.get(p.image.split('/').pop()!);
        if (hit) p.image = hit;
        else missing++;
      }
    }
    openDoc(d);
    if (missing) flash(`${missing} page image${missing > 1 ? 's' : ''} not found. Choose the document together with its page images to see them.`);
    return;
  }
  const pdf = list.find((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  const prov: Provenance = { title: (pdf ?? list[0]).name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '), rights: 'unknown' };
  const d = await busy('Opening…', async (set) => {
    if (pdf) return loadPdf(pdf.name, await pdf.arrayBuffer(), prov, set);
    const imgs = list.filter((f) => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!imgs.length) throw new Error('Choose a PDF, page images, or a .hankbook.json file.');
    return loadImages(await Promise.all(imgs.map(async (f) => ({ name: f.name, url: await fileToDataUrl(f) }))), prov, set);
  });
  if (d) {
    openDoc(d);
    if (S.app === 'craft') {
      readyForCraft();
      flash('Opened. Tick off each step as you go. If a row looks wrong, fix it in Improve Hankbook.');
      return;
    }
    S.tab = 'source';
    flash('Opened. Fill in where it came from and its rights, then label the pages.');
    render();
  }
}

async function openSample(i: number) {
  const s = SAMPLES[i];
  const d = await busy('Opening the sample…', async (set) => {
    const url = (f: string) => new URL(f, document.baseURI).href;
    if (s.kind === 'pdf') {
      const buf = await (await fetch(url(s.file))).arrayBuffer();
      return loadPdf(s.file.split('/').pop()!, buf, s.provenance, set);
    }
    const files = await Promise.all((s.pages ?? [s.file]).map(async (f) => ({ name: f.split('/').pop()!, url: await fileToDataUrl(await (await fetch(url(f))).blob()) })));
    return loadImages(files, s.provenance, set);
  });
  if (d) {
    openDoc(d);
    prelabelPage(true, S.app === 'craft');
    S.undo = [];
  }
}

// ------------------------------------------------------------------ export
function download(name: string, data: Uint8Array | string, type: string) {
  const blob = new Blob([typeof data === 'string' ? strToU8(data) : data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  // Some embedded viewers block downloads: offer the text to copy as well
  if (typeof data === 'string') showCopy(name, data);
  else flash(`Downloading ${name}. If nothing arrives, open Hankbook in its own browser tab.`);
}

function showCopy(name: string, text: string) {
  const dlg = document.getElementById('copy-dlg') as HTMLDialogElement;
  dlg.querySelector('h2')!.textContent = name;
  (dlg.querySelector('textarea') as HTMLTextAreaElement).value = text.length > 2_000_000 ? text.slice(0, 2_000_000) + '\n… (cut here: use the download)' : text;
  dlg.showModal();
}

async function exportAs(kind: string) {
  const d = S.doc!;
  const onlyReviewed = (document.getElementById('only-reviewed') as HTMLInputElement | null)?.checked ?? false;
  if (kind === 'zip') {
    const all = await Promise.all((await listDocs()).map((x) => loadDoc(x.id)));
    const docs = all.filter((x): x is YDoc => !!x);
    const scope = (document.getElementById('zip-scope') as HTMLSelectElement | null)?.value ?? 'this';
    download(`hankbook-dataset-${new Date().toISOString().slice(0, 10)}.zip`, datasetZip(scope === 'all' ? docs : [d], { onlyReviewed }), 'application/zip');
  } else if (kind === 'json') download(`${d.id}.hankbook.json`, JSON.stringify(d), 'application/json');
  else if (kind === 'alto') download(`${d.id}-p${page()!.n}.alto.xml`, toAlto(d, page()!), 'application/xml');
  else if (kind === 'text') download(`${d.id}.txt`, toText(d), 'text/plain');
  else if (kind === 'pretty-html') download(`${d.id}.pattern.html`, toPrettyHtml(d), 'text/html');
  else if (kind === 'pretty-md') download(`${d.id}.pattern.md`, toPrettyMarkdown(d), 'text/markdown');
  else if (kind === 'coco') download(`${d.id}.coco.json`, JSON.stringify(toCoco([d]), null, 1), 'application/json');
}

// ------------------------------------------------------------------ messages
let flashTimer = 0;
function flash(msg: string) {
  const el = document.getElementById('flash');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => el.classList.remove('on'), 5200);
}

// ------------------------------------------------------------------ rendering
function render() {
  const scrollers = [...document.querySelectorAll('[data-keep-scroll]')].map((e) => [e.getAttribute('data-keep-scroll'), e.scrollTop, e.scrollLeft] as const);
  app.innerHTML = S.doc ? (S.app === 'craft' ? craftView() : workspace()) : welcome();
  for (const [k, t, l] of scrollers) {
    const e = document.querySelector(`[data-keep-scroll="${k}"]`);
    if (e) {
      e.scrollTop = t;
      e.scrollLeft = l;
    }
  }
  if (S.doc && S.app === 'improve') drawPage();
  const pv = document.getElementById('yc-preview');
  if (pv) wirePretty(pv);
  maybeTour();
  const demo = document.getElementById('yc-demo');
  if (demo) wirePretty(demo);
  const cv = document.getElementById('yc-craft');
  if (cv) wirePretty(cv, `hankbook:ticks:${S.doc!.id}`);
}

// The walkthrough for whatever is on screen: once, the first time you see it
const screenName = (): TourName => (!S.doc ? 'start' : S.app);
function maybeTour() {
  const name = screenName();
  if (tourActive() && tourName() !== name) endTour();
  if (tourActive() || tourSeen(name)) return;
  setTimeout(() => {
    if (!S.busy && !tourActive() && screenName() === name && !tourSeen(name)) startTour(name);
  }, 700);
}

// The pretty-pattern styles are shared with the exported page
document.head.insertAdjacentHTML('beforeend', `<style>${PRETTY_CSS}</style>`);

const header = () => `
  <header class="top">
    <button class="brand" data-act="home" aria-label="Hankbook home"><img class="mark" src="icon.png" alt="" width="45" height="35"> Hankbook</button>
    ${S.doc ? `<div class="appswitch" role="radiogroup" aria-label="Mode">
      <button role="radio" aria-checked="${S.app === 'craft'}" data-act="app" data-m="craft" title="Follow a pattern row by row">Craft</button>
      <button role="radio" aria-checked="${S.app === 'improve'}" data-act="app" data-m="improve" title="Label pages and export training data"><span class="long">Improve Hankbook</span><span class="short">Improve</span></button>
    </div>` : ''}
    ${S.doc ? `<span class="doc-title" title="${esc(S.doc.provenance.title ?? '')}">${esc(S.doc.provenance.title || S.doc.file.name)}</span>` : '<span class="doc-title"></span>'}
    <button class="icon help" data-act="tour" aria-label="Show me around" title="Show me around">?</button>
    <label class="btn primary"><span class="long">Open file</span><span class="short">Open</span><input type="file" accept="application/pdf,image/*,.json" multiple data-act="open" hidden></label>
  </header>`;

// The start screen: what Hankbook does, shown with a real row card, then the two ways in.
const DEMO = 'K 2, p 2, * k 1, thread over, k 2 tog; repeat from * 3 times more, k 2 (24 sts).';
function welcome() {
  const demo = prettyRow({ label: 'Row 3', side: 'RS', text: DEMO }, glossaryFor([], 'knit'), 'Row 3');
  const sample = (i: number, m: AppMode, label: string) => (SAMPLES[i] ? `<button class="link" data-act="sample" data-i="${i}" data-m="${m}">${label}</button>` : '');
  return `${header()}
  <main class="start">
    <section class="start-hero">
      <div class="start-copy">
        <h1>Any old pattern, one small step at a time</h1>
        <p>Open a knitting or crochet pattern (a leaflet PDF, a page from a book, a photo of a yellowed scan) and Hankbook lays it out row by row. Repeats are counted for you, and every abbreviation is a tap away.</p>
        <p class="start-note">Free for personal use. Everything stays in this browser, and text recognition runs here too.</p>
        <button class="start-tour" data-act="tour">Take the 1-minute tour</button>
      </div>
      <div class="start-demo yc" id="yc-demo" aria-label="Example row">
        <p class="start-demo-k">Written the old way: <q>${esc(DEMO)}</q></p>
        ${prettyCard(demo)}
      </div>
    </section>

    <section class="start-modes" aria-label="Choose what to do">
      <article class="mode mode-craft">
        <h2>Craft</h2>
        <p class="mode-lead">Follow a pattern</p>
        <p>Each row becomes a card with small steps to tick off, the stitch count to check, and the pattern's photos and charts where they belong. Your place is saved as you go.</p>
        <div class="mode-act">
          <label class="btn primary">Open a pattern<input type="file" accept="application/pdf,image/*,.json" multiple data-act="open" data-m="craft" hidden></label>
          ${sample(2, 'craft', 'Try the ripple afghan')}
        </div>
      </article>
      <article class="mode mode-improve">
        <h2>Improve Hankbook</h2>
        <p class="mode-lead">Teach it to read old patterns <span class="beta" title="This part is still being built and may change">Beta</span></p>
        <p>Check the labels Hankbook suggests on each page, fix what it got wrong, and export open training data, so the next pattern reads better for every maker.</p>
        <div class="mode-act">
          <label class="btn">Open pages to label<input type="file" accept="application/pdf,image/*,.json" multiple data-act="open" data-m="improve" hidden></label>
          ${sample(0, 'improve', 'Try a scan from 1918')}
        </div>
      </article>
    </section>

    <section class="start-lib">
      <h2>Pick up where you left off</h2>
      <div id="library" class="library"><p class="muted">Loading…</p></div>
    </section>

    <section class="start-samples">
      <h2>Public-domain patterns to try</h2>
      <p class="wip-note"><b>Antique patterns are a work in progress.</b> Old wording, worn scans and unusual layouts don't always read right yet. If a row looks wrong, check it against the printed page, and fix it in Improve Hankbook to help the next maker.</p>
      <div class="cards">
        ${SAMPLES.map((x, i) => `<button class="card" data-act="sample" data-i="${i}" data-m="craft"><span class="call" title="Call number: Project Gutenberg eBook">${esc(callNumber(x.provenance))}</span><strong>${esc(x.provenance.title ?? x.label)}</strong><span>${esc([x.provenance.creator, x.provenance.date].filter(Boolean).join(', '))}</span><span class="muted">${x.kind === 'pdf' ? 'PDF' : 'Scanned pages, read here'}</span></button>`).join('')}
      </div>
      <aside class="pg-thanks">
        <p>These patterns come from <a href="https://www.gutenberg.org/" target="_blank" rel="noopener">Project Gutenberg</a>, whose volunteers have kept free books online since 1971. Hankbook isn't affiliated with them, but leans on their work and would love to contribute to their mission.</p>
        <a class="btn pg-donate" href="https://www.gutenberg.org/donate/" target="_blank" rel="noopener">Donate to Project Gutenberg</a>
      </aside>
    </section>
    <p class="drop" id="drop">Or drop a PDF, page photos or a .hankbook.json file anywhere on this page.</p>
  </main>
  ${footer()}${busyLayer()}${chrome()}`;
}

const busyLayer = () => (S.busy ? `<div class="busy" role="status" aria-live="polite"><div class="spinner"></div><p id="busy-msg">${esc(S.busy)}</p></div>` : '');
// The number written on a sample's catalog card: its identifier, or its Project Gutenberg eBook number
const callNumber = (p: Provenance) => p.identifier ?? (/#(\d+)/.exec(p.source ?? '')?.[1] ? `PG\n${/#(\d+)/.exec(p.source ?? '')![1]}` : '');

// Shown at the bottom of every screen
const footer = () => `<footer class="site-foot"><span>A free-for-personal-use offering of meldjoy, <a href="https://www.meldjoy.co" target="_blank" rel="noopener">https://www.meldjoy.co</a></span><button class="link foot-fb" data-act="feedback">Send feedback</button><a class="foot-pg" href="https://www.gutenberg.org/donate/" target="_blank" rel="noopener">Donate to Project Gutenberg</a></footer>`;

const chrome = () => `<div id="flash" role="status" aria-live="polite"></div>
  <dialog id="copy-dlg"><h2></h2><p class="muted">If the download didn't start, copy this and save it as a file.</p><textarea readonly></textarea><div class="row"><button class="btn" data-act="copy">Copy</button><button class="btn primary" data-act="close-dlg">Done</button></div></dialog>`;

async function fillLibrary() {
  await migrated; // documents saved under the old name show up here too
  const el = document.getElementById('library');
  if (!el) return;
  const docs = await listDocs();
  // Craft progress: the share of steps ticked, from the ticks saved for that document
  const ticked = (id: string) => {
    try {
      const v = JSON.parse(localStorage.getItem(`hankbook:ticks:${id}`) ?? 'null');
      const s = String(v?.s ?? '');
      return s.length ? Math.round((s.split('1').length - 1) / s.length * 100) : null;
    } catch {
      return null;
    }
  };
  el.innerHTML = docs.length
    ? docs
        .map((d) => {
          const pc = ticked(d.id);
          return `<div class="lib-item">
          <span class="lib-title">${esc(d.title)}</span>
          <span class="lib-meta">${pc === null ? '<span class="muted">Not started</span>' : `<span class="bar" aria-hidden="true"><i style="width:${pc}%"></i></span><span>${pc}% ticked</span>`}<span class="muted">· ${d.reviewed} of ${d.pages} pages reviewed</span></span>
          <span class="lib-act"><button class="btn primary" data-act="lib-open" data-m="craft" data-id="${esc(d.id)}">Follow</button><button class="btn" data-act="lib-open" data-m="improve" data-id="${esc(d.id)}">Label</button><button class="icon" data-act="lib-del" data-id="${esc(d.id)}" aria-label="Remove ${esc(d.title)} from this browser">✕</button></span>
        </div>`;
        })
        .join('')
    : '<p class="muted">Nothing yet. Open a pattern or try one of the samples below.</p>';
}

function workspace() {
  const d = S.doc!;
  const p = page()!;
  const st = p.status ?? 'todo';
  return `${header()}
  <main class="work">
    <nav class="pages" aria-label="Pages" data-keep-scroll="pages">
      ${d.pages.map((pg, i) => `<button class="thumb ${i === S.pageIdx ? 'on' : ''}" data-act="page" data-i="${i}" aria-label="Page ${pg.n}, ${pg.status ?? 'todo'}">${pg.image ? `<img src="${pg.image}" alt="">` : '<div class="blank"></div>'}<span class="st ${pg.status ?? 'todo'}">${pg.n} · ${statusName(pg.status)}</span></button>`).join('')}
    </nav>
    <section class="stage">
      <div class="tools" role="toolbar" aria-label="Tools">
        <div class="seg" role="radiogroup" aria-label="Tool">
          ${(['select', 'region', 'pan'] as Mode[]).map((m) => `<button role="radio" aria-checked="${S.mode === m}" data-act="mode" data-m="${m}">${m === 'select' ? 'Select words' : m === 'region' ? 'Draw picture' : 'Scroll & tap'}</button>`).join('')}
        </div>
        <button class="chip ${S.add ? 'on' : ''}" aria-pressed="${S.add}" data-act="add" title="Each tap adds to the selection">Add to selection</button>
        <span class="spacer"></span>
        <button class="icon" data-act="zoom" data-z="-1" aria-label="Zoom out">−</button>
        <button class="chip" data-act="fit">${S.fit ? 'Fit' : `${Math.round(S.zoom * 100)}%`}</button>
        <button class="icon" data-act="zoom" data-z="1" aria-label="Zoom in">+</button>
        <button class="icon" data-act="undo" aria-label="Undo" ${S.undo.length ? '' : 'disabled'}>↶</button>
        <button class="icon" data-act="redo" aria-label="Redo" ${S.redo.length ? '' : 'disabled'}>↷</button>
      </div>
      <div class="pagebar">
        <button class="icon" data-act="prev" aria-label="Previous page" ${S.pageIdx ? '' : 'disabled'}>‹</button>
        <span>Page ${p.n} of ${d.pages.length} · ${p.textSource === 'ocr' ? `OCR, ${p.words.length} words` : `text layer, ${p.words.length} words`}</span>
        <button class="icon" data-act="next" aria-label="Next page" ${S.pageIdx < d.pages.length - 1 ? '' : 'disabled'}>›</button>
        <span class="spacer"></span>
        <span class="st ${st}">${statusName(st)}</span>
        <button class="btn ${st === 'reviewed' ? '' : 'primary'}" data-act="reviewed">${st === 'reviewed' ? 'Reopen page' : 'Mark reviewed'}</button>
      </div>
      ${S.linkFrom ? '<div class="banner">Linking: tap the block or picture this one belongs to. <button class="link" data-act="cancel-link">Cancel</button></div>' : ''}
      <div class="scroller ${S.mode}" id="scroller" data-keep-scroll="stage"><div class="pagebox" id="pagebox"></div></div>
    </section>
    <aside class="side">
      <div class="tabs" role="tablist">
        ${(['label', 'preview', 'source'] as Tab[]).map((t) => `<button role="tab" aria-selected="${S.tab === t}" data-act="tab" data-t="${t}">${t === 'label' ? 'Label' : t === 'preview' ? 'Reader preview' : 'Source & export'}</button>`).join('')}
      </div>
      <div class="panel" data-keep-scroll="side">${S.tab === 'label' ? labelPanel() : S.tab === 'preview' ? previewPanel() : sourcePanel()}</div>
    </aside>
  </main>
  ${footer()}${relationPicker()}${busyLayer()}${chrome()}`;
}

function craftView() {
  const d = S.doc!;
  const p = prettyOf(d);
  const pg = page()!;
  const cards = prettyCards(p);
  const empty = `<div class="craft-empty"><p>Hankbook couldn't find the rows on these pages yet.</p><p class="muted">You can teach it: mark the rows in Improve Hankbook, and they'll show up here.</p><button class="btn primary" data-act="app" data-m="improve">Open in Improve Hankbook</button></div>`;
  return `${header()}
  <main class="craft ${S.showOrig ? '' : 'noorig'}">
    <section class="craft-read" data-keep-scroll="craft">
      <div class="yc craft-yc" id="yc-craft">
        <h1 class="craft-title">${esc(p.title)}</h1>
        ${p.designer ? `<p class="muted">${esc(p.designer)}</p>` : ''}
        ${prettyPhotos(p)}
        <div class="craft-bar">
          ${cards ? prettyTools() : ''}
          <span class="spacer"></span>
          <button class="chip ${S.showOrig ? 'on' : ''}" aria-pressed="${S.showOrig}" data-act="orig">Printed page</button>
          ${cards ? '<button class="chip" data-act="export" data-k="pretty-html">Save to follow offline</button>' : ''}
        </div>
        ${prettyIntro(p)}
        ${cards || empty}
        ${cards ? '<p class="craft-fix muted small">Something read wrong? <button class="link" data-act="app" data-m="improve">Fix it in Improve Hankbook</button> and it helps the next maker too.</p>' : ''}
      </div>
    </section>
    ${
      S.showOrig
        ? `<aside class="craft-orig" aria-label="Printed page">
      <div class="pagebar">
        <button class="icon" data-act="prev" aria-label="Previous page" ${S.pageIdx ? '' : 'disabled'}>‹</button>
        <span>Printed page ${pg.n} of ${d.pages.length}</span>
        <button class="icon" data-act="next" aria-label="Next page" ${S.pageIdx < d.pages.length - 1 ? '' : 'disabled'}>›</button>
      </div>
      <div class="craft-img" data-keep-scroll="orig">${pg.image ? `<img src="${pg.image}" alt="Page ${pg.n} as printed">` : '<p class="muted">No picture of this page.</p>'}</div>
    </aside>`
        : ''
    }
  </main>
  ${footer()}${busyLayer()}${chrome()}`;
}

const statusName = (s?: string) => (s === 'reviewed' ? 'Reviewed' : s === 'prelabelled' ? 'Needs review' : 'Not labelled');

function labelPanel() {
  const d = S.doc!;
  const p = page()!;
  const ents = d.entities.filter((e) => e.page === p.n);
  const selText = S.selRegion ? `Picture: ${p.regions.find((r) => r.id === S.selRegion)?.kind.toLowerCase() ?? ''}` : S.sel.size ? `${S.sel.size} word${S.sel.size > 1 ? 's' : ''}: “${esc(p.words.filter((w) => S.sel.has(w.id)).map((w) => w.text).join(' ').slice(0, 90))}”` : 'Nothing selected. Tap words or drag a box around them.';
  const rels = d.relations.filter((r) => ents.some((e) => e.id === r.head || e.id === r.tail));
  const name = (id: string) => {
    const e = d.entities.find((x) => x.id === id);
    return e ? `${e.label.toLowerCase()}${e.words ? ` “${esc(entityText(d, e).slice(0, 28))}”` : ''}${e.page !== p.n ? ` (p${e.page})` : ''}` : '?';
  };
  return `
    <div class="selbox"><p>${selText}</p>
      <div class="row">
        <button class="btn" data-act="select-block" ${S.sel.size ? '' : 'disabled'}>Whole block</button>
        <button class="btn" data-act="link" ${S.sel.size || S.selRegion ? '' : 'disabled'}>Link…</button>
        <button class="btn" data-act="unlabel" ${S.sel.size || S.selRegion ? '' : 'disabled'}>${S.selRegion ? 'Delete picture' : 'Unlabel'}</button>
        <button class="btn" data-act="clear" ${S.sel.size || S.selRegion ? '' : 'disabled'}>Clear</button>
      </div>
    </div>
    <h3>Text labels</h3>
    <div class="labels">
      ${LABELS.map((l) => `<button class="lab" data-act="label" data-l="${l.id}" style="--c:${l.color}" title="${esc(l.help)}"><i></i>${l.id.replace('_', ' ').toLowerCase()}<kbd>${l.key}</kbd></button>`).join('')}
    </div>
    <h3>Pictures</h3>
    <div class="labels">
      ${REGION_KINDS.map((r) => `<button class="lab" data-act="region" data-k="${r.id}" style="--c:${r.color}"><i></i>${r.id.toLowerCase()}<kbd>${r.key}</kbd></button>`).join('')}
    </div>
    <div class="row">
      <button class="btn" data-act="prelabel">Suggest labels for this page</button>
      <button class="btn" data-act="prelabel-all">…for all unreviewed pages</button>
    </div>
    ${p.textSource === 'ocr' ? `<div class="row"><button class="btn" data-act="rotate">Turn page and read again</button><button class="btn" data-act="reocr">Read text again</button></div><p class="muted small">Reading again replaces this page's words and labels.</p>` : ''}
    <h3>On this page <span class="muted">(${ents.length})</span></h3>
    <ul class="ents">
      ${ents.map((e) => `<li><button data-act="ent" data-id="${e.id}" style="--c:${labelColor(e.label)}"><i></i><b>${e.label.toLowerCase().replace('_', ' ')}</b> ${e.words ? esc(entityText(d, e).slice(0, 70)) : ''}${e.origin === 'prelabel' ? '<em>suggested</em>' : ''}</button></li>`).join('') || '<li class="muted">No labels yet.</li>'}
    </ul>
    <h3>Links <span class="muted">(${rels.length})</span></h3>
    <ul class="rels">
      ${rels.map((r) => `<li><span>${name(r.head)} <b>${r.type.replace('_', ' ')}</b> ${name(r.tail)}</span><button class="icon" data-act="del-rel" data-id="${r.id}" aria-label="Remove link">✕</button></li>`).join('') || '<li class="muted">Captions link to their pictures, steps to their sections.</li>'}
    </ul>
    <details class="keys"><summary>Keyboard</summary>
      <p>Letters apply text labels (shown on each button), 1–5 picture kinds. <kbd>Esc</kbd> clear · <kbd>Del</kbd> unlabel · <kbd>W</kbd> whole block · <kbd>L</kbd> link · <kbd>[</kbd> <kbd>]</kbd> pages · <kbd>Enter</kbd> reviewed · <kbd>Ctrl Z</kbd> undo · <kbd>Ctrl Y</kbd> redo · <kbd>D</kbd> draw a picture · <kbd>Q</kbd> select words · <kbd>+</kbd> <kbd>−</kbd> zoom. Double-tap a word to select its whole block.</p>
    </details>`;
}

function previewPanel() {
  const p = prettyOf(S.doc!);
  const cards = prettyCards(p);
  return `
    <p class="muted small">What a maker would follow from these labels: one card per row, broken into small steps to tick off, with repeats counted for you.</p>
    <div class="row"><button class="btn" data-act="export" data-k="pretty-html">Export pretty pattern (.html)</button><button class="btn" data-act="export" data-k="pretty-md">Markdown</button></div>
    <div class="yc pv" id="yc-preview">
      <h2 class="pv-title">${esc(p.title)}</h2>
      ${p.designer ? `<p class="muted">${esc(p.designer)}</p>` : ''}
      ${prettyPhotos(p)}
      ${cards ? prettyTools() : ''}
      ${prettyIntro(p, false)}
      ${cards || '<p class="muted">No steps labelled yet. Label rows and rounds as “step”.</p>'}
    </div>`;
}

function sourcePanel() {
  const pv = S.doc!.provenance;
  const f = (k: keyof Provenance, label: string, hint = '') => `<label class="field"><span>${label}</span><input data-prov="${k}" value="${esc(String(pv[k] ?? ''))}" placeholder="${esc(hint)}"></label>`;
  const reviewed = S.doc!.pages.filter((p) => p.status === 'reviewed').length;
  return `
    <h3>Where this came from</h3>
    <p class="muted small">Recorded with every export, following library practice (Dublin Core).</p>
    ${f('title', 'Title')}
    ${f('creator', 'Designer or publisher', 'e.g. American Thread Company')}
    ${f('date', 'Date', 'as printed, e.g. c. 1952')}
    ${f('publisher', 'Publisher')}
    ${f('identifier', 'Leaflet, book or catalogue number', 'e.g. Star Book No. 189')}
    ${f('source', 'Archive, library or collection')}
    ${f('sourceUrl', 'Link to the source')}
    <label class="field"><span>Rights</span><select data-prov="rights">
      ${[['public-domain', 'Public domain'], ['cc0', 'CC0'], ['cc-by', 'CC BY'], ['permission', 'Used with permission'], ['unknown', 'Not known yet']].map(([v, l]) => `<option value="${v}" ${pv.rights === v ? 'selected' : ''}>${l}</option>`).join('')}
    </select></label>
    ${f('rightsNote', 'Rights note', 'why: e.g. published 1918, no notice')}
    <label class="field"><span>Craft</span><select data-prov="craft">
      ${[['', 'Not set'], ['knit', 'Knitting'], ['crochet', 'Crochet'], ['other', 'Other']].map(([v, l]) => `<option value="${v}" ${(pv.craft ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}
    </select></label>
    <label class="field"><span>Transcription notes</span><textarea data-prov="transcriptionNotes" rows="3" placeholder="Damage, missing corners, pencil notes, odd spellings kept as printed">${esc(pv.transcriptionNotes ?? '')}</textarea></label>
    ${pv.rights === 'unknown' ? '<p class="warn">Set the rights before publishing a dataset: only public-domain or openly licensed pages should go to the Hub.</p>' : ''}

    <h3>Export</h3>
    <p class="muted small">${reviewed} of ${S.doc!.pages.length} pages reviewed.</p>
    <div class="export">
      <label class="field"><span>Dataset scope</span><select id="zip-scope"><option value="this">This document</option><option value="all">Every document in this browser</option></select></label>
      <label class="check"><input type="checkbox" id="only-reviewed" ${reviewed ? 'checked' : ''}> Only reviewed pages in the training file</label>
      <button class="btn primary" data-act="export" data-k="zip">Dataset for Hugging Face (.zip)</button>
      <button class="btn" data-act="export" data-k="json">This document (.hankbook.json)</button>
      <button class="btn" data-act="export" data-k="alto">ALTO XML for this page</button>
      <button class="btn" data-act="export" data-k="pretty-html">Pretty pattern to follow (.html)</button>
      <button class="btn" data-act="export" data-k="pretty-md">Pretty pattern (.md)</button>
      <button class="btn" data-act="export" data-k="text">Transcription (.txt)</button>
      <button class="btn" data-act="export" data-k="coco">Layout boxes (COCO .json)</button>
    </div>
    ${sharePanel(S.doc!)}
    <h3>History</h3>
    <ul class="hist small">${(S.doc!.history ?? []).slice(-8).reverse().map((h) => `<li><span class="muted">${esc(h.at.slice(0, 16).replace('T', ' '))}</span> ${esc(h.what)}</li>`).join('')}</ul>`;
}

function relationPicker() {
  if (!S.pendingLink) return '';
  return `<div class="sheet" role="dialog" aria-label="Choose a link type"><h3>How are these linked?</h3>
    ${RELATIONS.map((r, i) => `<button class="btn" data-act="rel" data-t="${r.id}"><kbd>${i + 1}</kbd> ${r.id.replace('_', ' ')} <span class="muted small">${esc(r.help)}</span></button>`).join('')}
    <button class="link" data-act="cancel-rel">Cancel</button></div>`;
}

// The page: image with an SVG layer of word boxes, labelled blocks, pictures and links
function drawPage() {
  const d = S.doc!;
  const p = page()!;
  const box = document.getElementById('pagebox')!;
  const scroller = document.getElementById('scroller')!;
  const avail = Math.max(240, scroller.clientWidth - 24);
  const scale = S.fit ? avail / p.width : S.zoom * (avail / p.width);
  box.style.width = `${p.width * scale}px`;
  box.style.height = `${p.height * scale}px`;
  const ents = d.entities.filter((e) => e.page === p.n);
  const wordEnt = new Map<string, Entity>();
  for (const e of ents) for (const w of e.words ?? []) wordEnt.set(w, e);
  const sw = Math.max(0.6, 1.2 / scale);
  const words = p.words
    .map((w) => {
      const e = wordEnt.get(w.id);
      const sel = S.sel.has(w.id);
      const [x0, y0, x1, y1] = w.box;
      return `<rect class="w${sel ? ' sel' : ''}${e ? '' : ' none'}" data-w="${w.id}" x="${x0}" y="${y0}" width="${Math.max(1, x1 - x0)}" height="${Math.max(1, y1 - y0)}" style="--c:${e ? labelColor(e.label) : '#64748B'}" stroke-width="${sw}"/>`;
    })
    .join('');
  const blocks = ents
    .map((e) => {
      const b = entityBox(d, e);
      if (!b) return '';
      const pad = 2 / scale + 1;
      const c = labelColor(e.label);
      const region = isRegionKind(e.label);
      const isSel = (region && S.selRegion === e.region) || (!!S.linkFrom && S.linkFrom === e.id);
      const tagW = (e.label.length * 6.2 + 10) / scale;
      return `<g class="ent${region ? ' reg' : ''}${isSel ? ' sel' : ''}" ${region ? `data-r="${e.region}"` : ''}>
        <rect x="${b[0] - pad}" y="${b[1] - pad}" width="${b[2] - b[0] + 2 * pad}" height="${b[3] - b[1] + 2 * pad}" stroke="${c}" stroke-width="${(isSel ? 3 : 1.6) / scale}" fill="${region ? c : 'none'}" fill-opacity="${region ? 0.08 : 0}" ${region || e.origin === 'prelabel' ? `stroke-dasharray="${6 / scale} ${4 / scale}"` : ''} rx="${3 / scale}"/>
        <rect x="${b[0] - pad}" y="${b[1] - pad - 13 / scale}" width="${tagW}" height="${13 / scale}" fill="${c}" rx="${2 / scale}"/>
        <text x="${b[0] - pad + 4 / scale}" y="${b[1] - pad - 3.5 / scale}" font-size="${9.5 / scale}" fill="#fff">${e.label.toLowerCase().replace('_', ' ')}</text>
      </g>`;
    })
    .join('');
  // Regions with no entity (shouldn't happen, but keep them clickable)
  const loose = p.regions
    .filter((r) => !ents.some((e) => e.region === r.id))
    .map((r) => `<rect class="loose" data-r="${r.id}" x="${r.box[0]}" y="${r.box[1]}" width="${r.box[2] - r.box[0]}" height="${r.box[3] - r.box[1]}" stroke-width="${sw}"/>`)
    .join('');
  const centre = (e: Entity) => {
    const b = entityBox(d, e);
    return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null;
  };
  const links = d.relations
    .map((r) => {
      const h = ents.find((e) => e.id === r.head);
      const t = ents.find((e) => e.id === r.tail);
      if (!h || !t) return '';
      const a = centre(h), b = centre(t);
      if (!a || !b) return '';
      return `<line class="rel ${r.type}" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke-width="${1.4 / scale}" marker-end="url(#arrow)"/>`;
    })
    .join('');
  box.innerHTML = `${p.image ? `<img src="${p.image}" alt="Page ${p.n}" draggable="false">` : ''}
    <svg viewBox="0 0 ${p.width} ${p.height}" id="svg" role="img" aria-label="Page ${p.n} with ${p.words.length} words and ${ents.length} labels">
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#0F6B6B"/></marker></defs>
      ${p.image ? '' : `<rect width="${p.width}" height="${p.height}" fill="#fff"/>`}
      ${loose}${blocks}${words}${links}
      <rect id="rubber" class="rubber" x="0" y="0" width="0" height="0" stroke-width="${sw}" visibility="hidden"/>
    </svg>`;
  bindPage(box.querySelector('svg')!, p, scale);
}

function bindPage(svg: SVGSVGElement, p: Page, scale: number) {
  const pt = (ev: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    return [((ev.clientX - r.left) / r.width) * p.width, ((ev.clientY - r.top) / r.height) * p.height] as const;
  };
  let start: readonly [number, number] | null = null;
  let dragging = false;
  const rubber = svg.querySelector('#rubber') as SVGRectElement;
  svg.addEventListener('pointerdown', (ev) => {
    if (ev.button > 0) return;
    start = pt(ev);
    dragging = false;
    // In scroll mode a drag scrolls the page; only taps select
    if (S.mode !== 'pan') svg.setPointerCapture(ev.pointerId);
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!start) return;
    const [x, y] = pt(ev);
    if (S.mode === 'pan') {
      if (Math.hypot((x - start[0]) * scale, (y - start[1]) * scale) > 8) start = null;
      return;
    }
    if (!dragging && Math.hypot((x - start[0]) * scale, (y - start[1]) * scale) < 6) return;
    dragging = true;
    rubber.setAttribute('visibility', 'visible');
    rubber.setAttribute('x', String(Math.min(x, start[0])));
    rubber.setAttribute('y', String(Math.min(y, start[1])));
    rubber.setAttribute('width', String(Math.abs(x - start[0])));
    rubber.setAttribute('height', String(Math.abs(y - start[1])));
  });
  svg.addEventListener('pointercancel', () => (start = null));
  svg.addEventListener('pointerup', (ev) => {
    if (!start) return;
    const [x, y] = pt(ev);
    const s = start;
    start = null;
    rubber.setAttribute('visibility', 'hidden');
    if (dragging) {
      const b: Box = [Math.min(x, s[0]), Math.min(y, s[1]), Math.max(x, s[0]), Math.max(y, s[1])];
      if (S.mode === 'region') {
        if ((b[2] - b[0]) * scale > 12 && (b[3] - b[1]) * scale > 12) addRegion(b, 'PHOTO');
        flash('Picture drawn. Choose its kind: photo, illustration, chart, table or decoration.');
        return;
      }
      if (!(ev.shiftKey || S.add)) S.sel.clear();
      S.selRegion = null;
      for (const w of p.words) {
        const cx = (w.box[0] + w.box[2]) / 2, cy = (w.box[1] + w.box[3]) / 2;
        if (cx >= b[0] && cx <= b[2] && cy >= b[1] && cy <= b[3]) S.sel.add(w.id);
      }
      render();
      return;
    }
    // A tap: the word or picture under the finger
    const el = document.elementsFromPoint(ev.clientX, ev.clientY).find((e) => e instanceof SVGElement && (e.getAttribute('data-w') || e.closest('[data-r]')));
    const wid = el?.getAttribute('data-w');
    const rid = el?.closest('[data-r]')?.getAttribute('data-r');
    if (S.linkFrom) return finishLink(wid ? entityOfWord(wid) : rid ? entityOfRegion(rid) : undefined);
    if (wid) {
      S.selRegion = null;
      if (ev.detail >= 2) {
        const e = entityOfWord(wid);
        if (e) return selectEntity(e);
      }
      if (ev.shiftKey || S.add) S.sel.has(wid) ? S.sel.delete(wid) : S.sel.add(wid);
      else if (S.sel.size === 1 && S.sel.has(wid)) S.sel.clear();
      else {
        S.sel.clear();
        S.sel.add(wid);
      }
    } else if (rid) {
      S.sel.clear();
      S.selRegion = S.selRegion === rid ? null : rid;
    } else {
      S.sel.clear();
      S.selRegion = null;
    }
    render();
  });
}

// ------------------------------------------------------------------ events
app.addEventListener('click', (ev) => {
  const t = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
  if (!t || t.tagName === 'INPUT') return;
  const a = t.dataset.act!;
  const go = (i: number) => {
    S.pageIdx = Math.max(0, Math.min(S.doc!.pages.length - 1, i));
    S.sel.clear();
    S.selRegion = null;
    const sc = document.querySelector('[data-keep-scroll="stage"]');
    if (sc) sc.scrollTop = 0;
    render();
  };
  switch (a) {
    case 'app':
      setApp(t.dataset.m as AppMode);
      break;
    case 'tour':
      startTour(screenName());
      break;
    case 'orig':
      S.showOrig = !S.showOrig;
      render();
      break;
    case 'home':
      S.doc = null;
      render();
      fillLibrary();
      break;
    case 'sample':
      if (t.dataset.m) setApp(t.dataset.m as AppMode, true);
      openSample(Number(t.dataset.i));
      break;
    case 'lib-open':
      if (t.dataset.m) setApp(t.dataset.m as AppMode, true);
      loadDoc(t.dataset.id!).then((d) => {
        if (!d) return;
        openDoc(d);
        if (S.app === 'craft') readyForCraft();
      });
      break;
    case 'lib-del':
      if (confirm('Remove this document from this browser? Exported files are not affected.')) deleteDoc(t.dataset.id!).then(fillLibrary);
      break;
    case 'page':
      go(Number(t.dataset.i));
      break;
    case 'prev':
      go(S.pageIdx - 1);
      break;
    case 'next':
      go(S.pageIdx + 1);
      break;
    case 'mode':
      S.mode = t.dataset.m as Mode;
      render();
      break;
    case 'add':
      S.add = !S.add;
      render();
      break;
    case 'zoom':
      S.zoom = Math.max(0.5, Math.min(4, (S.fit ? 1 : S.zoom) * (Number(t.dataset.z) > 0 ? 1.25 : 0.8)));
      S.fit = false;
      render();
      break;
    case 'fit':
      S.fit = true;
      render();
      break;
    case 'undo':
      undo();
      break;
    case 'redo':
      redo();
      break;
    case 'reviewed':
      toggleReviewed();
      break;
    case 'tab':
      S.tab = t.dataset.t as Tab;
      render();
      break;
    case 'label':
      applyLabel(t.dataset.l as Label);
      break;
    case 'region':
      if (!S.selRegion && !S.sel.size) {
        S.mode = 'region';
        flash('Drag a box around the picture.');
        render();
      } else applyRegionKind(t.dataset.k as RegionKind);
      break;
    case 'unlabel':
      unlabel();
      break;
    case 'clear':
      S.sel.clear();
      S.selRegion = null;
      render();
      break;
    case 'select-block': {
      const es = [...new Set([...S.sel].map((w) => entityOfWord(w)).filter(Boolean))] as Entity[];
      for (const e of es) for (const w of e.words ?? []) S.sel.add(w);
      render();
      break;
    }
    case 'ent': {
      const e = S.doc!.entities.find((x) => x.id === t.dataset.id);
      if (e) selectEntity(e);
      break;
    }
    case 'link':
      startLink();
      break;
    case 'cancel-link':
      S.linkFrom = null;
      render();
      break;
    case 'rel':
      addRelation(t.dataset.t as RelationType);
      break;
    case 'cancel-rel':
      S.pendingLink = null;
      render();
      break;
    case 'del-rel':
      edit('remove link', () => (S.doc!.relations = S.doc!.relations.filter((r) => r.id !== t.dataset.id)));
      break;
    case 'prelabel':
      prelabelPage(false);
      break;
    case 'prelabel-all':
      prelabelPage(true);
      break;
    case 'rotate':
    case 'reocr': {
      const p = page()!;
      busy('Reading the page again…', (set) => reOcrPage(p, a === 'rotate' ? 90 : 0, set)).then((np) => {
        if (!np) return;
        edit(a === 'rotate' ? 'turned page and read again' : 'read page again', () => {
          S.doc!.pages[S.pageIdx] = np;
          const gone = new Set(S.doc!.entities.filter((e) => e.page === p.n).map((e) => e.id));
          S.doc!.entities = S.doc!.entities.filter((e) => !gone.has(e.id));
          S.doc!.relations = S.doc!.relations.filter((r) => !gone.has(r.head) && !gone.has(r.tail));
        });
        S.undo = [];
      });
      break;
    }
    case 'export':
      exportAs(t.dataset.k!);
      break;
    case 'copy': {
      const ta = document.querySelector('#copy-dlg textarea') as HTMLTextAreaElement;
      ta.select();
      navigator.clipboard?.writeText(ta.value).catch(() => document.execCommand('copy'));
      flash('Copied.');
      break;
    }
    case 'share':
      openShare(S.doc!);
      break;
    case 'feedback':
      openFeedback();
      break;
    case 'close-dlg':
      (document.getElementById('copy-dlg') as HTMLDialogElement).close();
      break;
  }
});

app.addEventListener('change', (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.dataset.act === 'open' && t.files) {
    if (t.dataset.m) setApp(t.dataset.m as AppMode, true);
    openFiles(t.files);
  }
  const k = t.dataset.prov as keyof Provenance | undefined;
  if (k && S.doc) {
    (S.doc.provenance as Record<string, unknown>)[k] = t.value || undefined;
    if (k === 'rights') S.doc.provenance.rights = (t.value || 'unknown') as Provenance['rights'];
    (S.doc.history ??= []).push({ at: now(), what: `set ${k}` });
    persist();
    if (k === 'rights' || k === 'title') render();
  }
});

app.addEventListener('dragover', (ev) => ev.preventDefault());
app.addEventListener('drop', (ev) => {
  ev.preventDefault();
  if (ev.dataTransfer?.files.length) openFiles(ev.dataTransfer.files);
});

window.addEventListener('keydown', (ev) => {
  const tgt = ev.target as HTMLElement;
  if (!S.doc || S.app === 'craft' || /INPUT|TEXTAREA|SELECT/.test(tgt.tagName) || tgt.closest('.yc') || (document.getElementById('copy-dlg') as HTMLDialogElement | null)?.open) return;
  const k = ev.key.toLowerCase();
  if ((ev.ctrlKey || ev.metaKey) && k === 'z') return ev.preventDefault(), ev.shiftKey ? redo() : undo();
  if ((ev.ctrlKey || ev.metaKey) && k === 'y') return ev.preventDefault(), redo();
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (S.pendingLink && /^[1-5]$/.test(k)) return addRelation(RELATIONS[Number(k) - 1].id);
  if (k === 'escape') {
    S.sel.clear();
    S.selRegion = null;
    S.linkFrom = null;
    S.pendingLink = null;
    return render();
  }
  if (k === 'delete' || k === 'backspace') return ev.preventDefault(), unlabel();
  if (k === '[') return (S.pageIdx = Math.max(0, S.pageIdx - 1)), S.sel.clear(), render();
  if (k === ']') return (S.pageIdx = Math.min(S.doc.pages.length - 1, S.pageIdx + 1)), S.sel.clear(), render();
  if (k === 'enter') return ev.preventDefault(), toggleReviewed();
  if (k === 'w') return (document.querySelector('[data-act="select-block"]') as HTMLElement | null)?.click();
  if (k === 'l') return startLink();
  if (k === 'd') return (S.mode = 'region'), render();
  if (k === 'q') return (S.mode = 'select'), render();
  if (k === '+' || k === '=') return (S.zoom = Math.min(4, (S.fit ? 1 : S.zoom) * 1.25)), (S.fit = false), render();
  if (k === '-') return (S.zoom = Math.max(0.5, (S.fit ? 1 : S.zoom) * 0.8)), (S.fit = false), render();
  if (REGION_KEY[k]) return applyRegionKind(REGION_KEY[k]);
  if (KEY_OF[k]) return applyLabel(KEY_OF[k]);
});

let resizeT = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeT);
  resizeT = window.setTimeout(() => S.doc && drawPage(), 150);
});

render();
fillLibrary();
openFromLink();
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (h === 'craft' || h === 'improve') setApp(h);
});

// ------------------------------------------------------------------ opened with ?src=…
// The Chrome extension (and any link) can open a PDF or page image by address:
//   index.html?src=https://example.org/leaflet.pdf
async function openFromLink() {
  const src = new URLSearchParams(location.search).get('src');
  if (!src || !/^(https?|file):/i.test(src)) return;
  history.replaceState(null, '', location.pathname);
  const name = decodeURIComponent(src.split(/[?#]/)[0].split('/').pop() || 'page');
  const ext = (globalThis as { chrome?: { permissions?: { contains: (p: object) => Promise<boolean>; request: (p: object) => Promise<boolean> } } }).chrome;
  const origin = (() => {
    try {
      return new URL(src).origin + '/*';
    } catch {
      return null;
    }
  })();
  const load = async () => {
    // Public files first; with the site's permission, send its cookies too (for files behind a sign-in)
    let res = await fetch(src, { credentials: 'omit' }).catch(() => null);
    if ((!res || !res.ok) && origin && ext?.permissions && (await ext.permissions.contains({ origins: [origin] }))) res = await fetch(src, { credentials: 'include' });
    if (!res) throw new Error('The download was blocked.');
    if (!res.ok) throw new Error(`The page answered ${res.status}.`);
    const blob = await res.blob();
    const type = blob.type || (/\.pdf$/i.test(name) ? 'application/pdf' : 'image/jpeg');
    await openFiles([new File([blob], name, { type })]);
    if (S.doc) {
      S.doc.provenance.sourceUrl = src;
      S.doc.provenance.source = S.doc.provenance.source ?? new URL(src).hostname;
      persist();
      render();
    }
  };
  try {
    await load();
  } catch {
    // In the extension, Hankbook may first need permission to read files from that site
    if (ext?.permissions && origin && !src.startsWith('file:') && !(await ext.permissions.contains({ origins: [origin] }))) {
      const host = new URL(src).hostname;
      flashAction(`Hankbook needs permission to read files from ${host}.`, 'Allow', async () => {
        if (await ext.permissions!.request({ origins: [origin] })) load().catch((e) => flash(`Couldn’t open it: ${e instanceof Error ? e.message : e}`));
      });
    } else if (src.startsWith('file:')) {
      flash('To open files from your computer, turn on “Allow access to file URLs” for Hankbook in chrome://extensions. Or use Open file.');
    } else {
      flash('Couldn’t download that file. Save it, then use Open file.');
    }
  }
}

// A message with one button, for actions that need a click (like granting permission)
function flashAction(msg: string, label: string, act: () => void) {
  const bar = document.createElement('div');
  bar.className = 'actionbar';
  bar.setAttribute('role', 'alert');
  bar.innerHTML = `<span></span><button class="btn primary"></button><button class="icon" aria-label="Dismiss">✕</button>`;
  bar.querySelector('span')!.textContent = msg;
  const [go, close] = bar.querySelectorAll('button');
  go.textContent = label;
  go.addEventListener('click', () => (bar.remove(), act()));
  close.addEventListener('click', () => bar.remove());
  document.body.appendChild(bar);
}
