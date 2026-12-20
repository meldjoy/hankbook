// "Pretty pattern" output: the pattern as row cards a maker can follow and tick off.
//  - prettyCards(): the cards as an HTML fragment (the annotator's Reader preview uses it)
//  - toPrettyHtml(): one self-contained page (works offline, prints cleanly)
//  - toPrettyMarkdown(): the same pattern as Markdown
// Styles and the small tick-off script live here too, so every output matches.
import { parseLabeled } from '../labeled';
import { prettyPattern, stepCount, type PrettyBlock, type PrettyPattern, type PrettyRow, type Token } from '../pretty';
import type { YDoc } from '../schema';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const prettyOf = (doc: YDoc): PrettyPattern => prettyPattern(parseLabeled(doc));

// ------------------------------------------------------------------ HTML

const tokens = (ts: Token[]) => ts.map((t) => (t.meaning ? `<button type="button" class="yc-ab" data-m="${esc(t.meaning)}" aria-label="${esc(`${t.text}: ${t.meaning}`)}">${esc(t.text)}</button>` : esc(t.text))).join('');

const stepLi = (ts: Token[], n: number) => `<li><label><input type="checkbox" aria-label="Step ${n} done"><span class="yc-num" aria-hidden="true">${n}</span><span class="yc-t">${tokens(ts)}</span></label></li>`;

function block(b: PrettyBlock, start: number): string {
  const list = `<ol class="yc-steps" start="${start}">${b.steps.map((s, i) => stepLi(s.tokens, start + i)).join('')}</ol>`;
  if (b.kind === 'work') return list;
  const counter = b.passes
    ? `<span class="yc-passes" role="group" aria-label="Passes done">${Array.from({ length: b.passes }, (_, i) => `<button type="button" class="yc-pass" aria-pressed="false" aria-label="Pass ${i + 1} of ${b.passes}">${i + 1}</button>`).join('')}</span>`
    : `<span class="yc-passes"><button type="button" class="yc-tally" aria-label="Count one more pass">+1</button><output class="yc-n">0</output> done</span>`;
  return `<div class="yc-rep"${b.passes ? ` data-passes="${b.passes}"` : ''}><div class="yc-rep-h"><span class="yc-rep-t"><span aria-hidden="true">↻</span> ${esc(b.heading)}</span>${counter}</div>${list}</div>`;
}

function card(r: PrettyRow): string {
  let n = 1;
  const body = r.blocks
    .map((b) => {
      const h = block(b, n);
      n += b.steps.length;
      return h;
    })
    .join('');
  const chips = [
    r.side ? `<span class="yc-side ${r.side.toLowerCase()}" title="${r.side === 'RS' ? 'Right side: the side that will show' : 'Wrong side: the inside'}">${r.side}</span>` : '',
    r.rows ? `<span class="yc-chip">${r.rows} ${/rnd|round/i.test(r.label) ? 'rounds' : 'rows'}</span>` : '',
    r.count ? `<span class="yc-count">Ends with <b>${esc(r.count)}</b></span>` : '',
  ].join('');
  const steps = stepCount(r);
  return `<article class="yc-row${r.side ? ` ${r.side.toLowerCase()}` : ''}">
<header><h4>${esc(r.label)}</h4>${chips}<span class="yc-of" aria-live="polite">${steps > 1 ? `${steps} steps` : ''}</span></header>
${body}
<details class="yc-printed"><summary>${r.reworded ? 'As printed (wording updated above)' : 'As printed'}</summary><p>${esc(r.printed)}</p></details>
</article>`;
}

export function prettyCards(p: PrettyPattern): string {
  return p.sections
    .map((s) => `<section class="yc-sec">${s.title ? `<h3 class="yc-sec-h">${esc(s.title)}</h3>` : ''}${s.rows.map(card).join('\n')}</section>`)
    .join('\n');
}

const list = (title: string, xs: string[], ul = false) => (xs.length ? `<div><h4>${title}</h4>${ul ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : xs.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : '');

export function prettyIntro(p: PrettyPattern, open = true): string {
  const prep = [list('Sizes', p.sizes), list('Materials', p.materials, true), list('Gauge', p.gauge), list('Notes', p.notes)].join('');
  const gl = p.glossary.length ? `<div class="yc-gloss"><h4>Abbreviations</h4><dl>${p.glossary.map((g) => `<div><dt>${esc(g.abbr)}</dt><dd>${esc(g.meaning)}</dd></div>`).join('')}</dl></div>` : '';
  return prep || gl ? `<details class="yc-prep"${open ? ' open' : ''}><summary>Before you start</summary>${prep}${gl}</details>` : '';
}

export const PRETTY_CSS = `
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
.yc-row.done { opacity:.62; } .yc-row.done h4::after { content:" ✓"; color:var(--yc-teal); }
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
.yc-printed { margin:4px 0 6px; font-size:.86rem; color:var(--yc-soft); }
.yc-printed summary { cursor:pointer; padding:4px 0; }
.yc-printed p { margin:4px 0; padding:8px 10px; background:#faf7f1; border-radius:8px; font-family:Georgia,'Times New Roman',serif; }
@media print { .yc-tools, .yc-printed, .yc-passes { display:none; } .yc-row { break-inside:avoid; } .yc-row.done { opacity:1; } }
`;

// Tick-off behaviour. Self-contained so it can be written into exported pages as is.
// Ticking every step of a counted repeat marks one pass and clears the ticks for the next.
export function wirePretty(root: HTMLElement, store?: string) {
  const save = () => {
    if (!store) return;
    try {
      const s = [...root.querySelectorAll<HTMLInputElement>('.yc-steps input')].map((i) => (i.checked ? 1 : 0)).join('');
      const p = [...root.querySelectorAll('.yc-pass')].map((b) => (b.getAttribute('aria-pressed') === 'true' ? 1 : 0)).join('');
      const t = [...root.querySelectorAll('.yc-n')].map((o) => o.textContent).join(',');
      localStorage.setItem(store, JSON.stringify({ s, p, t }));
    } catch {
      /* storage can be unavailable */
    }
  };
  const refresh = () => {
    let current = false;
    root.querySelectorAll<HTMLElement>('.yc-row').forEach((row) => {
      const boxes = [...row.querySelectorAll<HTMLInputElement>('.yc-steps input')];
      const reps = [...row.querySelectorAll<HTMLElement>('.yc-rep[data-passes]')];
      const left = boxes.filter((b) => !b.checked && !(b.closest('.yc-rep[data-passes]') && b.closest('.yc-rep')!.querySelectorAll('.yc-pass[aria-pressed="true"]').length === Number(b.closest('.yc-rep')!.getAttribute('data-passes')))).length;
      const repsDone = reps.every((r) => r.querySelectorAll('.yc-pass[aria-pressed="true"]').length === Number(r.getAttribute('data-passes')));
      const done = boxes.length > 0 && left === 0 && repsDone;
      row.classList.toggle('done', done);
      row.classList.toggle('current', !done && !current && (current = true));
      const of = row.querySelector('.yc-of');
      if (of && boxes.length > 1) of.textContent = done ? 'Done' : `${boxes.length - left} of ${boxes.length} steps`;
    });
    save();
  };
  root.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement;
    const rep = box.closest<HTMLElement>('.yc-rep');
    if (rep) {
      const inner = [...rep.querySelectorAll<HTMLInputElement>('input')];
      if (inner.every((i) => i.checked)) {
        const next = rep.querySelector('.yc-pass[aria-pressed="false"]');
        const tally = rep.querySelector('.yc-n');
        if (next || tally) {
          if (next) next.setAttribute('aria-pressed', 'true');
          if (tally) tally.textContent = String(Number(tally.textContent) + 1);
          const more = !!rep.querySelector('.yc-pass[aria-pressed="false"]') || !!tally;
          if (more) setTimeout(() => { inner.forEach((i) => (i.checked = false)); refresh(); }, 450);
        }
      }
    }
    refresh();
  });
  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    if (t.classList.contains('yc-pass')) {
      t.setAttribute('aria-pressed', t.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
      t.closest('.yc-rep')!.querySelectorAll<HTMLInputElement>('input').forEach((i) => (i.checked = false));
      refresh();
    } else if (t.classList.contains('yc-tally')) {
      const o = t.parentElement!.querySelector('.yc-n')!;
      o.textContent = String(Number(o.textContent) + 1);
      t.closest('.yc-rep')!.querySelectorAll<HTMLInputElement>('input').forEach((i) => (i.checked = false));
      refresh();
    } else if (t.dataset.yc === 'full') {
      const on = root.classList.toggle('full');
      t.setAttribute('aria-pressed', String(on));
    } else if (t.dataset.yc === 'reset') {
      root.querySelectorAll<HTMLInputElement>('.yc-steps input').forEach((i) => (i.checked = false));
      root.querySelectorAll('.yc-pass').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      root.querySelectorAll('.yc-n').forEach((o) => (o.textContent = '0'));
      refresh();
    }
  });
  if (store) {
    try {
      const v = JSON.parse(localStorage.getItem(store) ?? 'null');
      if (v) {
        root.querySelectorAll<HTMLInputElement>('.yc-steps input').forEach((i, k) => (i.checked = v.s[k] === '1'));
        root.querySelectorAll('.yc-pass').forEach((b, k) => b.setAttribute('aria-pressed', String(v.p[k] === '1')));
        const t = String(v.t).split(',');
        root.querySelectorAll('.yc-n').forEach((o, k) => (o.textContent = t[k] || '0'));
      }
    } catch {
      /* ignore */
    }
  }
  refresh();
}

export const prettyTools = () => `<div class="yc-tools"><button type="button" data-yc="full" aria-pressed="false">Spell out abbreviations</button><button type="button" data-yc="reset">Clear ticks</button><span style="font-size:.85rem;color:#4b5563">Tap an abbreviation for its meaning.</span></div>`;

export function toPrettyHtml(doc: YDoc): string {
  const p = prettyOf(doc);
  const pv = doc.provenance;
  const source = [pv.creator, pv.date, pv.identifier].filter(Boolean).join(' · ');
  const credit = [
    pv.source ? `Source: ${esc(pv.source)}${pv.sourceUrl ? ` (<a href="${esc(pv.sourceUrl)}">link</a>)` : ''}` : '',
    `Rights: ${esc(pv.rights)}${pv.rightsNote ? `, ${esc(pv.rightsNote)}` : ''}`,
    pv.transcriptionNotes ? `Transcription notes: ${esc(pv.transcriptionNotes)}` : '',
  ].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="${esc(pv.language ?? 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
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
<h1>${esc(p.title)}</h1>
${p.designer || source ? `<p class="by">${esc(p.designer ?? source)}</p>` : ''}
${prettyTools()}
${prettyIntro(p)}
${prettyCards(p) || '<p>No steps labelled yet.</p>'}
<footer>${credit.map((c) => `<p>${c}</p>`).join('')}<p>Made with Yarnchive from <i>${esc(doc.file.name)}</i>. Ticks stay in this browser.</p></footer>
</main>
<script>
(${wirePretty.toString()})(document.getElementById('yc'), ${JSON.stringify(`yarnchive:${doc.id}`)});
</script>
</body>
</html>
`;
}

// ------------------------------------------------------------------ Markdown

const md = (s: string) => s.replace(/([\\*_`[\]<>#|])/g, '\\$1');

export function toPrettyMarkdown(doc: YDoc): string {
  const p = prettyOf(doc);
  const pv = doc.provenance;
  const out: string[] = [`# ${md(p.title)}`];
  if (p.designer) out.push(`*${md(p.designer)}*`);
  const sec = (t: string, xs: string[], bullets = false) => {
    if (!xs.length) return;
    out.push(`**${t}**`, ...xs.map((x) => (bullets ? `- ${md(x)}` : md(x))), '');
  };
  if (p.sizes.length || p.materials.length || p.gauge.length || p.notes.length) {
    out.push('', '## Before you start', '');
    sec('Sizes', p.sizes);
    sec('Materials', p.materials, true);
    sec('Gauge', p.gauge);
    sec('Notes', p.notes);
  }
  if (p.glossary.length) out.push('', '## Abbreviations', '', ...p.glossary.map((g) => `- **${md(g.abbr)}**: ${md(g.meaning)}`));
  for (const s of p.sections) {
    out.push('', `## ${md(s.title || 'Instructions')}`);
    for (const r of s.rows) {
      const meta = [r.side, r.rows ? `${r.rows} ${/rnd|round/i.test(r.label) ? 'rounds' : 'rows'}` : '', r.count ? `ends with ${r.count}` : ''].filter(Boolean);
      out.push('', `### ${md(r.label)}${meta.length ? ` · ${meta.join(' · ')}` : ''}`, '');
      let n = 1;
      for (const b of r.blocks) {
        if (b.kind === 'work') for (const x of b.steps) out.push(`${n++}. [ ] ${md(x.text)}`);
        else {
          out.push(`${n++}. **↻ ${md(b.heading)}:**`);
          for (const x of b.steps) out.push(`    - [ ] ${md(x.text)}`);
        }
      }
      out.push('', `> As printed: ${md(r.printed)}`);
    }
  }
  out.push('', '---', '', `Source: ${md([pv.creator, pv.date, pv.source].filter(Boolean).join(', ') || doc.file.name)}${pv.sourceUrl ? ` <${pv.sourceUrl}>` : ''}  `, `Rights: ${md(pv.rights)}${pv.rightsNote ? ` (${md(pv.rightsNote)})` : ''}`, '');
  return out.join('\n');
}
