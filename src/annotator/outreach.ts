// The only two places the app sends anything anywhere, and only when a person presses Send:
//  - "Share my corrections": small correction snippets from open-licensed documents
//  - the feedback form, filed as a public GitHub Issue
// Both talk to the collection API at VITE_API_URL (see server/). When the site is built without it,
// sharing is hidden and the feedback form hands over to GitHub's own Issue page instead.
// Dialogs live outside #app so the app's re-renders never close them.
import { CONSENT_VERSION, buildShare, canShare, type SharePayload, type Snippet } from '../core/share';
import type { YDoc } from '../core/schema';

export const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';
export const APP_VERSION = __APP_VERSION__;
export const REPO = 'meldjoy/yarnchive';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function contributorId(): string {
  try {
    let id = localStorage.getItem('yarnchive:contributor');
    if (!id) localStorage.setItem('yarnchive:contributor', (id = crypto.randomUUID()));
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

function dialog(id: string, html: string): HTMLDialogElement {
  document.getElementById(id)?.remove();
  const d = document.createElement('dialog');
  d.id = id;
  d.className = 'out-dlg';
  d.innerHTML = html;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => d.close()));
  d.showModal();
  return d;
}

async function postJson(path: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const r = await fetch(API_URL + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit' });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, data };
  } catch {
    return { ok: false, data: { error: "Couldn't reach the server. Check your connection and try again." } };
  }
}

// ------------------------------------------------------------------ share my corrections
const RIGHTS_WORDS: Record<string, string> = { 'public-domain': 'public domain', cc0: 'CC0', 'cc-by': 'CC BY' };
export const sharingAvailable = () => !!API_URL;

// The panel in Improve → Source & export
export function sharePanel(doc: YDoc): string {
  if (!API_URL) return '';
  const check = canShare(doc);
  return `
    <h3>Share my corrections <span class="beta">Beta</span></h3>
    <p class="muted small">Help Yarnchive read old patterns better. Only the words you corrected are sent, with a couple of words around each, and only when you press Send. Nothing else leaves this browser.</p>
    ${check.ok ? '<button class="btn" data-act="share">Review what would be shared…</button>' : `<p class="warn">${esc(check.reason)}</p>`}`;
}

const snippetLine = (s: Snippet) => {
  if (s.kind === 'ocr') return `<b>Misread</b> <q>${esc(s.before)}</q> → <q>${esc(s.after)}</q>`;
  if (s.kind === 'reading') return `<b>Reading</b> <q>${esc(s.printed)}</q>`;
  if (s.action === 'relabel') return `<b>Label</b> <q><span class="muted">${esc(s.context_before)}</span> ${esc(s.text)} <span class="muted">${esc(s.context_after)}</span></q> ${esc(s.from ?? 'none')} → ${esc(s.to)}`;
  return `<b>${s.action === 'join' ? 'Joined' : 'Split'}</b> <q>${esc(s.boundary)}</q>`;
};

export function openShare(doc: YDoc) {
  const base = buildShare(doc, { contributor: contributorId(), appVersion: APP_VERSION });
  if (!base) return;
  const n = base.snippets.length;
  const d = dialog(
    'share-dlg',
    `<h2>Share my corrections</h2>
    ${
      n
        ? `<p>These <b>${n}</b> correction${n === 1 ? '' : 's'} would be sent: only the changed words and a little context.</p>
           <ul class="snips">${base.snippets.map((s) => `<li>${snippetLine(s)}</li>`).join('')}</ul>`
        : `<p>You haven't corrected anything in this document yet. You can still share the whole document below.</p>`
    }
    <label class="check"><input type="checkbox" id="share-doc"> Also share the whole document: its words, their positions and your labels. No page images. This one is marked ${esc(RIGHTS_WORDS[doc.provenance.rights] ?? doc.provenance.rights)}.</label>
    <div class="consent small">
      <p><b>Before you send</b></p>
      <ul>
        <li>What's listed above goes to meldjoy's server and may be used to train Yarnchive's reader and shared in open training datasets.</li>
        <li>Nothing identifies you: your browser sends a random ID so your corrections can be grouped together. No name, email or address is collected.</li>
        <li>Only documents marked public domain, CC0 or CC BY can be shared.</li>
      </ul>
      <p class="muted">Terms version ${CONSENT_VERSION}, pending legal review.</p>
    </div>
    <p class="out-msg" role="status" aria-live="polite"></p>
    <div class="row"><button class="btn" data-close>Cancel</button><button class="btn primary" id="share-send">Send</button></div>`,
  );
  const send = d.querySelector('#share-send') as HTMLButtonElement;
  const msg = d.querySelector('.out-msg')!;
  const withDoc = d.querySelector('#share-doc') as HTMLInputElement;
  const sync = () => (send.disabled = !n && !withDoc.checked);
  withDoc.addEventListener('change', sync);
  sync();
  send.addEventListener('click', async () => {
    const payload: SharePayload | null = buildShare(doc, { contributor: contributorId(), appVersion: APP_VERSION, includeDocument: withDoc.checked });
    if (!payload) return;
    send.disabled = true;
    msg.textContent = 'Sending…';
    const r = await postJson('/v1/contributions', payload);
    if (r.ok) {
      msg.textContent = 'Thank you! Your corrections were received and will be reviewed before they are used.';
      send.remove();
      (d.querySelector('[data-close]') as HTMLButtonElement).textContent = 'Done';
    } else {
      msg.textContent = String(r.data.error ?? 'That didn’t work. Please try again later.');
      send.disabled = false;
    }
  });
}

// ------------------------------------------------------------------ feedback
const TYPES = [
  ['feature', 'Feature request', 'Something Yarnchive should do'],
  ['bug', 'Bug', 'Something went wrong or read wrong'],
  ['praise', 'Praise', 'Something you like'],
  ['question', 'Question', 'Something you want to know'],
  ['other', 'Other', 'Anything else'],
] as const;
const LABEL: Record<string, string> = { feature: 'feature request', bug: 'bug', praise: 'praise', question: 'question', other: 'feedback' };

export function openFeedback() {
  const d = dialog(
    'feedback-dlg',
    `<h2>Send feedback</h2>
    <p class="notice"><b>Your post will be public.</b> It becomes an Issue in Yarnchive's GitHub repository, <a href="https://github.com/${REPO}/issues" target="_blank" rel="noopener">github.com/${REPO}</a>, where anyone can read it. Please don't include your name, email or other personal details.</p>
    <form id="fb-form" novalidate>
      <fieldset class="fb-types"><legend>What kind of feedback?</legend>
        ${TYPES.map(([v, l, h], i) => `<label class="fb-type"><input type="radio" name="type" value="${v}" ${i ? '' : 'required'}><span><b>${l}</b><span class="muted small">${h}</span></span></label>`).join('')}
      </fieldset>
      <label class="field"><span>Title</span><input name="title" maxlength="120" required placeholder="A short summary"></label>
      <label class="field"><span>Message</span><textarea name="body" rows="6" maxlength="5000" required placeholder="What happened, or what would you like? For a bug, say which pattern and row."></textarea></label>
      <label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label>
      <label class="check"><input type="checkbox" name="public_ack" required> I understand this will be posted publicly as a GitHub Issue.</label>
      <p class="out-msg" role="status" aria-live="polite"></p>
      <div class="row"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">${API_URL ? 'Post as a public Issue' : 'Continue on GitHub'}</button></div>
      ${API_URL ? '' : '<p class="muted small">You\'ll finish posting on GitHub, which needs a free GitHub account.</p>'}
    </form>`,
  );
  const form = d.querySelector('#fb-form') as HTMLFormElement;
  const msg = d.querySelector('.out-msg')!;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = new FormData(form);
    const type = String(f.get('type') ?? '');
    const title = String(f.get('title') ?? '').trim();
    const body = String(f.get('body') ?? '').trim();
    const problem = !type ? 'Choose what kind of feedback this is.' : title.length < 3 ? 'Add a short title.' : body.length < 10 ? 'Add a few words to the message.' : !f.get('public_ack') ? 'Please tick the box to confirm your post will be public.' : '';
    if (problem) return void (msg.textContent = problem);
    if (!API_URL) {
      // No server configured: open GitHub's own form, filled in
      const kind = TYPES.find((t) => t[0] === type)![1];
      const q = new URLSearchParams({ title: `[${kind}] ${title}`, body: `${body}\n\n---\n_From the Yarnchive feedback form (app ${APP_VERSION})._`, labels: LABEL[type] });
      window.open(`https://github.com/${REPO}/issues/new?${q}`, '_blank', 'noopener');
      return d.close();
    }
    const submit = form.querySelector('[type=submit]') as HTMLButtonElement;
    submit.disabled = true;
    msg.textContent = 'Posting…';
    const r = await postJson('/v1/feedback', { type, title, body, public_ack: true, app_version: APP_VERSION, website: String(f.get('website') ?? '') });
    if (r.ok && typeof r.data.url === 'string') {
      form.innerHTML = `<p>Thank you! Your feedback is now <a href="${esc(r.data.url)}" target="_blank" rel="noopener">Issue #${esc(String(r.data.issue))}</a> on GitHub.</p><div class="row"><button type="button" class="btn primary" data-done>Done</button></div>`;
      form.querySelector('[data-done]')!.addEventListener('click', () => d.close());
    } else {
      msg.textContent = String(r.data.error ?? 'That didn’t work. Please try again later.');
      submit.disabled = false;
    }
  });
}
