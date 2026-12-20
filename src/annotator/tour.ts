// A short walkthrough for each part of the app, shown once the first time you see it
// and again from the "?" button. Each step lights up one thing on the page and says
// what it's for. Steps whose target isn't on screen are skipped.

export type TourName = 'start' | 'craft' | 'improve';
type Step = { sel: string; title: string; body: string };

const TOURS: Record<TourName, Step[]> = {
  start: [
    {
      sel: '#yc-demo .yc-row',
      title: 'Every row, made easy to follow',
      body: 'This is one row from an old pattern, laid out the Yarnchive way. Try it: tick a step, or tap an underlined abbreviation such as k2tog to see what it means.',
    },
    {
      sel: '#yc-demo .yc-rep',
      title: 'Repeats, counted for you',
      body: 'Old patterns say “repeat 3 times more”. Yarnchive shows the total, and logs a pass each time you tick every step in the box.',
    },
    {
      sel: '.mode-craft',
      title: 'Craft: follow a pattern',
      body: 'Open a PDF or photos of the pages. Each row becomes a card like this one, with the pattern’s photos and charts in place. Your ticks are saved as you go.',
    },
    {
      sel: '.mode-improve',
      title: 'Improve Yarnchive: teach it to read',
      body: 'If a row reads wrong, fix the labels here. Every fix can become open training data, so the next old pattern reads better for everyone.',
    },
    {
      sel: '.start-lib',
      title: 'Pick up where you left off',
      body: 'Patterns you open stay in this browser, and nothing is uploaded. Come back here to carry on following or labelling. The ? button at the top shows this tour again.',
    },
  ],
  craft: [
    {
      sel: '#yc-craft .yc-row.current',
      title: 'Your next row',
      body: 'The highlighted card is where you are. Tick each step as you work it. Finished rows fade, and the next one lights up.',
    },
    {
      sel: '#yc-craft .yc-rep',
      title: 'Repeats',
      body: 'Work the steps in the box, tick them, and a pass is logged for you. The ticks clear for the next pass.',
    },
    {
      sel: '#yc-craft [data-yc="full"]',
      title: 'Read it your way',
      body: 'Tap any underlined abbreviation for its meaning, or spell them all out in full.',
    },
    {
      sel: '[data-act="orig"]',
      title: 'Check the printed page',
      body: 'Show or hide the original page beside the cards. Each card also keeps its text as printed, one tap away under “As printed”.',
    },
    {
      sel: '.appswitch',
      title: 'Something read wrong?',
      body: 'Switch to Improve Yarnchive to fix the labels. The cards here update straight away.',
    },
  ],
  improve: [
    {
      sel: '#pagebox',
      title: 'Label the page',
      body: 'Yarnchive has already suggested labels. Tap words, or drag a box around them, then choose a label to fix what it got wrong.',
    },
    {
      sel: '.labels',
      title: 'Labels',
      body: 'Step matters most for makers: one row, round or step, its label and text together. Each label has a keyboard letter too.',
    },
    {
      sel: '[data-act="tab"][data-t="preview"]',
      title: 'See what makers get',
      body: 'The Reader preview shows the cards Craft will show from your labels.',
    },
    {
      sel: '[data-act="reviewed"]',
      title: 'Mark pages reviewed',
      body: 'When a page looks right, mark it reviewed. Reviewed pages become trusted training data.',
    },
    {
      sel: '[data-act="tab"][data-t="source"]',
      title: 'Where it came from, and exports',
      body: 'Record the pattern’s source and rights, then export a dataset, ALTO for archives, or the pretty pattern.',
    },
  ],
};

const seenKey = (t: TourName) => `yarnchive:tour:${t}`;
export function tourSeen(t: TourName): boolean {
  try {
    return localStorage.getItem(seenKey(t)) === '1';
  } catch {
    return true; // without storage, don't show it on every visit
  }
}
const markSeen = (t: TourName) => {
  try {
    localStorage.setItem(seenKey(t), '1');
  } catch {
    /* ignore */
  }
};

let active: { name: TourName; steps: Step[]; i: number; layer: HTMLElement; cleanup: () => void } | null = null;
export const tourActive = () => !!active;

export const tourName = () => active?.name;

export function endTour() {
  if (!active) return;
  markSeen(active.name);
  active.cleanup();
  active.layer.remove();
  active = null;
}

export function startTour(name: TourName) {
  endTour();
  const steps = TOURS[name].filter((s) => document.querySelector(s.sel));
  if (!steps.length) return;
  const layer = document.createElement('div');
  layer.className = 'tour';
  layer.innerHTML = `<div class="tour-hole" aria-hidden="true"></div>
    <div class="tour-tip" role="dialog" aria-modal="false" aria-labelledby="tour-t">
      <p class="tour-n"></p><h2 id="tour-t"></h2><p class="tour-b"></p>
      <div class="tour-row"><button type="button" class="link tour-skip">Skip tour</button><span class="tour-sp"></span><button type="button" class="btn tour-back">Back</button><button type="button" class="btn primary tour-next">Next</button></div>
    </div>`;
  document.body.appendChild(layer);
  const place = () => {
    if (!active) return;
    const st = active.steps[active.i];
    const el = document.querySelector(st.sel) as HTMLElement | null;
    const hole = layer.querySelector('.tour-hole') as HTMLElement;
    const tip = layer.querySelector('.tour-tip') as HTMLElement;
    if (!el) {
      hole.style.opacity = '0';
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 6;
    Object.assign(hole.style, { opacity: '1', left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    // Phones: the tip sits at the bottom of the screen. Wider: below the target, or above it
    if (window.innerWidth < 640) {
      tip.classList.add('dock');
      tip.style.left = tip.style.top = '';
      return;
    }
    tip.classList.remove('dock');
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const gap = pad + 12;
    const clampY = (y: number) => Math.min(Math.max(8, y), H - th - 8);
    let left = Math.min(Math.max(12, r.left + r.width / 2 - tw / 2), W - tw - 12);
    let top: number;
    if (r.bottom + gap + th < H - 8) top = r.bottom + gap; // below
    else if (r.top - gap - th >= 8) top = r.top - gap - th; // above
    else if (r.right + gap + tw < W - 8) [left, top] = [r.right + gap, clampY(r.top)]; // beside, right
    else if (r.left - gap - tw > 8) [left, top] = [r.left - gap - tw, clampY(r.top)]; // beside, left
    else {
      tip.classList.add('dock'); // no room anywhere: dock at the bottom
      tip.style.left = tip.style.top = '';
      return;
    }
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  const show = () => {
    if (!active) return;
    const { steps: ss, i } = active;
    const st = ss[i];
    layer.querySelector('.tour-n')!.textContent = `${i + 1} of ${ss.length}`;
    layer.querySelector('#tour-t')!.textContent = st.title;
    layer.querySelector('.tour-b')!.textContent = st.body;
    (layer.querySelector('.tour-back') as HTMLButtonElement).hidden = i === 0;
    const next = layer.querySelector('.tour-next') as HTMLButtonElement;
    next.textContent = i === ss.length - 1 ? 'Got it' : 'Next';
    const el = document.querySelector(st.sel);
    const tall = !!el && el.getBoundingClientRect().height > window.innerHeight * 0.55;
    el?.scrollIntoView({ block: tall ? 'start' : 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    place();
    setTimeout(place, 350);
    next.focus({ preventScroll: true });
  };
  const go = (d: number) => {
    if (!active) return;
    const n = active.i + d;
    if (n >= active.steps.length) return endTour();
    active.i = Math.max(0, n);
    show();
  };
  layer.querySelector('.tour-next')!.addEventListener('click', () => go(1));
  layer.querySelector('.tour-back')!.addEventListener('click', () => go(-1));
  layer.querySelector('.tour-skip')!.addEventListener('click', endTour);
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') endTour();
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // Follow the page as it scrolls, resizes or redraws underneath
  const onMove = () => requestAnimationFrame(place);
  window.addEventListener('keydown', key, true);
  window.addEventListener('resize', onMove);
  window.addEventListener('scroll', onMove, true);
  const mo = new MutationObserver(onMove);
  mo.observe(document.getElementById('app') ?? document.body, { childList: true, subtree: true });
  active = {
    name,
    steps,
    i: 0,
    layer,
    cleanup: () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
      mo.disconnect();
    },
  };
  show();
}
