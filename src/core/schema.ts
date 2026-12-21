// Hankbook document format (v1).
// One JSON file per document: page geometry, words with boxes, lines, image regions,
// labelled entities (groups of words), relations between entities, and provenance.
// Coordinates are in page units (PDF points, or pixels for scans), origin top-left.

export const SCHEMA_VERSION = 'hankbook/1';
// Documents saved before the app was renamed from Yarnchive. Same format, older name.
const LEGACY_SCHEMAS = ['yarnchive/1'];
export const isDocSchema = (s: unknown): boolean => typeof s === 'string' && (s === SCHEMA_VERSION || LEGACY_SCHEMAS.includes(s));
// Brings an older document up to the current name; the content needs no changes.
export function upgradeDoc<T extends { schema: string }>(d: T): T {
  if (LEGACY_SCHEMAS.includes(d.schema)) (d as { schema: string }).schema = SCHEMA_VERSION;
  return d;
}

export type Box = [x0: number, y0: number, x1: number, y1: number];

// What a piece of a pattern page is. Kept small so annotators stay consistent.
export const LABELS = [
  { id: 'TITLE', key: 't', color: '#0F6B6B', help: 'Pattern name' },
  { id: 'BYLINE', key: 'b', color: '#2C7A7B', help: 'Designer, publisher, leaflet or book number' },
  { id: 'SECTION', key: 's', color: '#1F4E8C', help: 'Section heading: Back, Crown, Directions for pillow' },
  { id: 'STEP', key: 'r', color: '#B45309', help: 'One instruction: a row, round or step (label and text together)' },
  { id: 'MATERIALS', key: 'm', color: '#6D28D9', help: 'A materials item (yarn, needles, hook, notions)' },
  { id: 'GAUGE', key: 'g', color: '#9D174D', help: 'Gauge or tension' },
  { id: 'SIZES', key: 'z', color: '#7C2D12', help: 'Sizes or finished measurements' },
  { id: 'ABBREV', key: 'a', color: '#4D7C0F', help: 'One abbreviation and its meaning' },
  { id: 'NOTE', key: 'n', color: '#475569', help: 'Notes, hints, introductions' },
  { id: 'CAPTION', key: 'c', color: '#A16207', help: 'Caption for a photo or illustration' },
  { id: 'HEADING', key: 'h', color: '#334155', help: 'Other headings (Materials, Gauge, Abbreviations…)' },
  { id: 'PAGE_FURNITURE', key: 'p', color: '#9CA3AF', help: 'Running header, footer, page number, publisher mark' },
  { id: 'ADVERT', key: 'v', color: '#9CA3AF', help: 'Advertising and unrelated text' },
] as const;
export type Label = (typeof LABELS)[number]['id'];

// Image regions are drawn as boxes. Archival leaflets mix photos, engravings and charts.
export const REGION_KINDS = [
  { id: 'PHOTO', key: '1', color: '#0E7490' },
  { id: 'ILLUSTRATION', key: '2', color: '#0369A1' },
  { id: 'CHART', key: '3', color: '#BE185D' },
  { id: 'TABLE', key: '4', color: '#7E22CE' },
  { id: 'DECORATION', key: '5', color: '#9CA3AF' },
] as const;
export type RegionKind = (typeof REGION_KINDS)[number]['id'];

export const RELATIONS = [
  { id: 'caption_of', help: 'Caption → the photo or illustration it describes' },
  { id: 'continues', help: 'Text → the text it continues (next column, next page)' },
  { id: 'in_section', help: 'Step → its section heading' },
  { id: 'refers_to', help: '“see page 22”, “same as Back” → what it points to' },
  { id: 'illustrates', help: 'Photo or chart → the steps or section it shows' },
] as const;
export type RelationType = (typeof RELATIONS)[number]['id'];

// `ocr` keeps what the OCR read when a person has corrected `text`
export type Word = { id: string; text: string; box: Box; conf?: number; ocr?: string };
export type Line = { id: string; words: string[]; box: Box; size?: number; bold?: boolean };
export type Region = { id: string; kind: RegionKind; box: Box; source?: 'pdf' | 'drawn' };

export type Page = {
  n: number;
  width: number;
  height: number;
  unit: 'pt' | 'px';
  image?: string; // the image the boxes refer to (path or data URL)
  original?: string; // the untouched scan, when `image` is a straightened working copy
  deskew?: number; // degrees the working copy was turned to straighten it
  rotation?: 0 | 90 | 180 | 270;
  textSource: 'pdf' | 'ocr' | 'manual';
  ocrEngine?: string; // e.g. "tesseract 5.3 eng"
  words: Word[];
  lines: Line[];
  regions: Region[];
  status?: 'todo' | 'prelabelled' | 'reviewed';
};

// Entities are groups of words (or one region) with a label.
export type Entity = { id: string; label: Label | RegionKind; page: number; words?: string[]; region?: string; origin: 'prelabel' | 'human' | 'model'; text?: string };
export type Relation = { id: string; type: RelationType; head: string; tail: string; origin: 'prelabel' | 'human' | 'model' };

// Archival provenance, following common library practice (Dublin Core terms).
export type Provenance = {
  title?: string;
  creator?: string; // designer or publisher
  date?: string; // as printed, e.g. "c. 1968"
  publisher?: string;
  identifier?: string; // leaflet / book number, call number, catalogue ID
  source?: string; // archive, library or collection
  sourceUrl?: string;
  rights: 'public-domain' | 'cc0' | 'cc-by' | 'permission' | 'unknown';
  rightsNote?: string;
  language?: string;
  craft?: 'knit' | 'crochet' | 'other';
  transcriptionNotes?: string;
};

export type YDoc = {
  schema: typeof SCHEMA_VERSION;
  id: string;
  file: { name: string; sha256?: string; kind: 'pdf' | 'image' };
  provenance: Provenance;
  pages: Page[];
  entities: Entity[];
  relations: Relation[];
  history?: { at: string; who?: string; what: string }[];
};

export const labelColor = (l: string) => [...LABELS, ...REGION_KINDS].find((x) => x.id === l)?.color ?? '#64748B';
export const isRegionKind = (l: string): l is RegionKind => REGION_KINDS.some((r) => r.id === l);

export function unionBox(boxes: Box[]): Box {
  return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
}

export function entityText(doc: YDoc, e: Entity): string {
  if (!e.words?.length) return e.text ?? '';
  const page = doc.pages.find((p) => p.n === e.page);
  const byId = new Map(page?.words.map((w) => [w.id, w]));
  return e.words.map((id) => byId.get(id)?.text ?? '').join(' ');
}

export function entityBox(doc: YDoc, e: Entity): Box | null {
  const page = doc.pages.find((p) => p.n === e.page);
  if (!page) return null;
  if (e.region) return page.regions.find((r) => r.id === e.region)?.box ?? null;
  const byId = new Map(page.words.map((w) => [w.id, w]));
  const boxes = (e.words ?? []).map((id) => byId.get(id)?.box).filter((b): b is Box => !!b);
  return boxes.length ? unionBox(boxes) : null;
}
