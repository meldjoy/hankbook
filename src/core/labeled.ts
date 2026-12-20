// Turn labelled entities back into a readable pattern, so annotators can see what a
// maker would get from their labels (and what the trained model is being taught).
import { guessCraft } from './techniques';
import { parsePattern, type ParsedPattern, type Section } from './parse';
import { entityText, type Entity, type YDoc } from './schema';
import { segmentRow } from './segment';

// Reading order: page, then top-to-bottom of the entity's first word
function ordered(doc: YDoc): Entity[] {
  const top = (e: Entity) => {
    const p = doc.pages.find((x) => x.n === e.page);
    if (!p) return 0;
    if (e.region) return p.regions.find((r) => r.id === e.region)?.box[1] ?? 0;
    const order = new Map(p.words.map((w, i) => [w.id, i]));
    return Math.min(...(e.words ?? []).map((w) => order.get(w) ?? 1e9));
  };
  return [...doc.entities].sort((a, b) => a.page - b.page || top(a) - top(b));
}

export function parseLabeled(doc: YDoc): ParsedPattern & { rows: { text: string; segments: ReturnType<typeof segmentRow> }[] } {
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
    const steps = p.sections.flatMap((s) => s.steps);
    if (!section) out.sections.push((section = { title: '', steps: [] }));
    section.steps.push(...steps);
    stepLines.length = 0;
  };
  for (const e of ordered(doc)) {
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
        break;
      case 'STEP':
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
  out.craftId = out.craftId ?? guessCraft(out.sections.flatMap((x) => x.steps.map((st) => st.text)).join(' '));
  if (!out.title) out.title = doc.provenance.title ?? doc.file.name;
  const rows = out.sections.flatMap((s) => s.steps).map((st) => ({ text: st.text, segments: segmentRow(st.text) }));
  return { ...out, rows };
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
