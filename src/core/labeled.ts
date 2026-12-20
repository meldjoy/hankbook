// Turn labelled entities back into a readable pattern, so annotators can see what a
// maker would get from their labels (and what the trained model is being taught).
import { guessCraft } from './techniques';
import { parsePattern, type ParsedPattern, type Section } from './parse';
import { entityText, type Box, type Entity, type RegionKind, type YDoc } from './schema';
import { segmentRow } from './segment';

// Reading order: page, then top-to-bottom of the entity's first word
function ordered(doc: YDoc): Entity[] {
  const top = (e: Entity) => {
    const p = doc.pages.find((x) => x.n === e.page);
    if (!p) return 0;
    const order = new Map(p.words.map((w, i) => [w.id, i]));
    if (e.region) {
      // A picture reads where the text below it starts: the first word (in reading order)
      // under its top edge and in its column, falling back to any word below it.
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

// A labelled picture and where it sits in the pattern. section -1 = before any section;
// after = how many steps of that section come before it.
export type LabeledFigure = {
  id: string;
  kind: RegionKind;
  page: number;
  box: Box;
  pageW: number;
  pageH: number;
  image?: string;
  caption?: string;
  section: number;
  after: number;
  linked?: boolean; // placed by an "illustrates" link rather than by reading order
};

export function parseLabeled(doc: YDoc): ParsedPattern & { rows: { text: string; segments: ReturnType<typeof segmentRow> }[]; figures: LabeledFigure[] } {
  const out: ParsedPattern = {
    title: '',
    designer: undefined,
    craftId: undefined,
    intro: [],
    sizes: [],
    materials: [],
    gauge: [],
    abbreviations: [],
    notes: [],
    sections: [],
    photos: [],
    source: doc.file.kind === 'pdf' ? 'pdf' : 'scan',
    warnings: [],
  };
  let section: Section | null = null;
  const stepLines: string[] = [];
  const flush = () => {
    if (!stepLines.length) return;
    // The rule-based reader splits run-in rows ("Row 1: … Row 2: …") and labels them
    const p = parsePattern({ lines: stepLines.map((t) => ({ t })) }, { source: out.source });
    let steps = p.sections.flatMap((s) => s.steps);
    // These lines were labelled as steps by a person or the prelabeller: never drop them
    if (!steps.length) steps = [{ id: `l${out.sections.length}-${stepLines.length}`, label: null, kind: 'step', text: stepLines.join(' '), techniques: [] }];
    if (!section) out.sections.push((section = { title: '', steps: [] }));
    section.steps.push(...steps);
    stepLines.length = 0;
  };
  const figures: LabeledFigure[] = [];
  const placeOf = new Map<string, { section: number; after: number }>(); // section and step entities
  const here = () => ({ section: out.sections.length - 1, after: section?.steps.length ?? 0 });
  for (const e of ordered(doc)) {
    if (e.region) {
      flush();
      const pg = doc.pages.find((x) => x.n === e.page);
      const r = pg?.regions.find((x) => x.id === e.region);
      if (pg && r && e.label !== 'DECORATION') {
        const cap = doc.relations.find((x) => x.type === 'caption_of' && x.tail === e.id);
        const capE = cap && doc.entities.find((x) => x.id === cap.head);
        figures.push({ id: e.id, kind: e.label as RegionKind, page: pg.n, box: r.box, pageW: pg.width, pageH: pg.height, image: pg.image, caption: capE ? entityText(doc, capE).replace(/\s+/g, ' ').trim() : undefined, ...here() });
      }
      continue;
    }
    const t = entityText(doc, e).replace(/\s+/g, ' ').trim();
    switch (e.label) {
      case 'TITLE':
        out.title = out.title ? `${out.title} ${t}` : t;
        break;
      case 'BYLINE':
        out.designer = t;
        break;
      case 'SECTION':
        flush();
        out.sections.push((section = { title: t.replace(/:$/, ''), steps: [] }));
        placeOf.set(e.id, here());
        break;
      case 'STEP':
        // Steps are parsed in batches; the batch starts after the steps already in the section
        if (!stepLines.length) placeOf.set(`batch:${e.id}`, here());
        placeOf.set(e.id, placeOf.get([...placeOf.keys()].filter((k) => k.startsWith('batch:')).pop()!)!);
        stepLines.push(t);
        break;
      case 'MATERIALS':
        out.materials.push(t);
        break;
      case 'GAUGE':
        out.gauge.push(t);
        break;
      case 'SIZES':
        out.sizes.push(t);
        break;
      case 'ABBREV':
        out.abbreviations.push(...splitAbbrevs(t));
        break;
      case 'NOTE':
        out.notes.push(t);
        break;
      default:
    }
    if (e.label !== 'STEP') flush();
  }
  flush();
  // A picture linked to a section or step ("illustrates") goes there instead
  for (const f of figures) {
    const to = doc.relations.find((r) => r.type === 'illustrates' && r.head === f.id && placeOf.has(r.tail));
    if (to) Object.assign(f, placeOf.get(to.tail), { linked: true });
    // A section opened before any step batch: steps land in section 0 once flushed
    if (f.section < 0 && to) f.section = 0;
  }
  out.craftId = out.craftId ?? guessCraft(out.sections.flatMap((x) => x.steps.map((st) => st.text)).join(' '));
  if (!out.title) out.title = doc.provenance.title ?? doc.file.name;
  const rows = out.sections.flatMap((s) => s.steps).map((st) => ({ text: st.text, segments: segmentRow(st.text) }));
  return { ...out, rows, figures };
}

// "k – knit dec – decrease p – purl" → three pairs. The word before each dash is the next abbreviation.
export function splitAbbrevs(t: string): { abbr: string; meaning: string }[] {
  const parts = t.split(/\s+[–—=-]\s+|\s*:\s+/);
  if (parts.length < 2) return [{ abbr: t, meaning: '' }];
  const out: { abbr: string; meaning: string }[] = [];
  let abbr = parts[0].trim();
  for (let i = 1; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const m = last ? null : /^(.*\S)\s+(\S+)$/.exec(parts[i].trim());
    out.push({ abbr, meaning: (m ? m[1] : parts[i]).trim().replace(/[;,]$/, '') });
    abbr = m ? m[2] : '';
  }
  return out.filter((x) => x.abbr);
}
