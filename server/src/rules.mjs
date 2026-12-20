// What the collection API accepts. Pure functions, no database, so they can be tested alone.
// Kept in step with src/core/share.ts in the app; the server never trusts the app to have checked.

export const SHARE_FORMAT = 'yarnchive-share/1';
export const SCHEMA_VERSION = 'yarnchive/1';
// Only documents whose source is freely licensed. Everything else is refused, snippets included.
export const OPEN_RIGHTS = ['public-domain', 'cc0', 'cc-by'];
export const SNIPPET_MAX_WORDS = 12;
export const SNIPPET_MAX_CHARS = 200;
export const MAX_SNIPPETS = 500;
export const MAX_BODY_BYTES = 2 * 1024 * 1024; // a whole open document, words and boxes only

export const LABELS = ['TITLE', 'BYLINE', 'SECTION', 'STEP', 'MATERIALS', 'GAUGE', 'SIZES', 'ABBREV', 'NOTE', 'CAPTION', 'HEADING', 'PAGE_FURNITURE', 'ADVERT'];

export const FEEDBACK_TYPES = {
  feature: { title: 'Feature request', label: 'feature request' },
  bug: { title: 'Bug', label: 'bug' },
  praise: { title: 'Praise', label: 'praise' },
  question: { title: 'Question', label: 'question' },
  other: { title: 'Other', label: 'feedback' },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const words = (s) => s.split(/\s+/).filter(Boolean).length;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

class Reject extends Error {}
const fail = (m) => {
  throw new Reject(m);
};
const only = (o, keys, where) => {
  for (const k of Object.keys(o)) if (!keys.includes(k)) fail(`${where}: unexpected field "${k}"`);
};
const short = (v, where, { maxWords = SNIPPET_MAX_WORDS, allowEmpty = false } = {}) => {
  if (typeof v !== 'string') fail(`${where} must be text`);
  if (!allowEmpty && !v.trim()) fail(`${where} is empty`);
  if (v.length > SNIPPET_MAX_CHARS) fail(`${where} is longer than ${SNIPPET_MAX_CHARS} characters`);
  if (words(v.replace(/\|/g, ' ')) > maxWords) fail(`${where} is longer than ${maxWords} words`);
};

function checkSnippet(s, i) {
  const at = `snippets[${i}]`;
  if (!isObj(s)) fail(`${at} must be an object`);
  if (s.kind === 'ocr') {
    only(s, ['kind', 'before', 'after'], at);
    short(s.before, `${at}.before`);
    short(s.after, `${at}.after`);
  } else if (s.kind === 'structure' && s.action === 'relabel') {
    only(s, ['kind', 'action', 'context_before', 'text', 'context_after', 'from', 'to'], at);
    short(s.text, `${at}.text`);
    short(s.context_before ?? '', `${at}.context_before`, { allowEmpty: true });
    short(s.context_after ?? '', `${at}.context_after`, { allowEmpty: true });
    if (words(`${s.context_before ?? ''} ${s.text} ${s.context_after ?? ''}`) > SNIPPET_MAX_WORDS) fail(`${at} is longer than ${SNIPPET_MAX_WORDS} words with its context`);
    if (s.from !== null && !LABELS.includes(s.from)) fail(`${at}.from is not a known label`);
    if (!LABELS.includes(s.to)) fail(`${at}.to is not a known label`);
  } else if (s.kind === 'structure' && (s.action === 'join' || s.action === 'split')) {
    only(s, ['kind', 'action', 'boundary'], at);
    short(s.boundary, `${at}.boundary`);
    if (!s.boundary.includes('|')) fail(`${at}.boundary must mark the boundary with |`);
  } else if (s.kind === 'reading') {
    only(s, ['kind', 'printed', 'machine', 'corrected'], at);
    short(s.printed, `${at}.printed`);
    for (const k of ['machine', 'corrected']) {
      if (!isObj(s[k])) fail(`${at}.${k} must be an object`);
      if (JSON.stringify(s[k]).length > 600) fail(`${at}.${k} is too large`);
      for (const [kk, v] of Object.entries(s[k])) {
        if (typeof v === 'string') short(v, `${at}.${k}.${kk}`, { allowEmpty: true });
        else if (typeof v !== 'number' && typeof v !== 'boolean' && v !== null) fail(`${at}.${k}.${kk} must be a number, flag or short text`);
      }
    }
  } else fail(`${at} has an unknown kind`);
}

function checkDocument(d) {
  if (!isObj(d)) fail('document must be an object');
  only(d, ['schema', 'id', 'file', 'provenance', 'pages', 'entities', 'relations'], 'document');
  if (d.schema !== SCHEMA_VERSION) fail(`document.schema must be ${SCHEMA_VERSION}`);
  if (!isObj(d.file) || Object.keys(d.file).some((k) => k !== 'kind')) fail('document.file may only say what kind of file it was');
  if (!Array.isArray(d.pages) || !d.pages.length) fail('document.pages is missing');
  for (const p of d.pages) if (isObj(p) && ('image' in p || 'original' in p)) fail('document pages must not carry images');
  if (!Array.isArray(d.entities) || !Array.isArray(d.relations)) fail('document.entities and relations are required');
  if (JSON.stringify(d).includes('data:')) fail('document must not carry embedded files');
}

// Returns { ok: true, value } or { ok: false, error }
export function validateContribution(body) {
  try {
    if (!isObj(body)) fail('expected a JSON object');
    only(body, ['format', 'schema', 'app_version', 'contributor', 'consent', 'rights', 'snippets', 'document'], 'contribution');
    if (body.format !== SHARE_FORMAT) fail(`format must be ${SHARE_FORMAT}`);
    if (body.schema !== SCHEMA_VERSION) fail(`schema must be ${SCHEMA_VERSION}`);
    if (typeof body.app_version !== 'string' || body.app_version.length > 40) fail('app_version is missing');
    if (typeof body.contributor !== 'string' || !UUID.test(body.contributor)) fail('contributor must be a random ID');
    if (!isObj(body.consent) || body.consent.accepted !== true || typeof body.consent.version !== 'string' || body.consent.version.length > 40) fail('consent was not given');
    if (!OPEN_RIGHTS.includes(body.rights)) fail('Only corrections from public-domain, CC0 or CC BY documents are accepted.');
    if (!Array.isArray(body.snippets)) fail('snippets must be a list');
    if (body.snippets.length > MAX_SNIPPETS) fail(`at most ${MAX_SNIPPETS} snippets at once`);
    body.snippets.forEach(checkSnippet);
    if (body.document !== undefined) {
      checkDocument(body.document);
      if (body.document.provenance?.rights !== body.rights) fail("document rights don't match");
    }
    if (!body.snippets.length && !body.document) fail('nothing to share');
    return { ok: true, value: body };
  } catch (e) {
    if (e instanceof Reject) return { ok: false, error: e.message };
    throw e;
  }
}

export function validateFeedback(body) {
  try {
    if (!isObj(body)) fail('expected a JSON object');
    only(body, ['type', 'title', 'body', 'app_version', 'public_ack', 'website'], 'feedback');
    if (body.website) fail('spam check failed'); // hidden field that only bots fill in
    if (!(body.type in FEEDBACK_TYPES)) fail('choose a kind of feedback');
    if (body.public_ack !== true) fail('please confirm you understand this becomes a public GitHub Issue');
    if (typeof body.title !== 'string' || body.title.trim().length < 3 || body.title.length > 120) fail('the title should be 3 to 120 characters');
    if (typeof body.body !== 'string' || body.body.trim().length < 10 || body.body.length > 5000) fail('the message should be 10 to 5,000 characters');
    if (body.app_version !== undefined && (typeof body.app_version !== 'string' || body.app_version.length > 40)) fail('bad app_version');
    return { ok: true, value: { type: body.type, title: body.title.trim(), body: body.body.trim(), app_version: body.app_version ?? 'unknown' } };
  } catch (e) {
    if (e instanceof Reject) return { ok: false, error: e.message };
    throw e;
  }
}

// Text from the public goes into the Issue as a quote, with @mentions and #references
// defused so it can't ping people or link other issues.
const defuse = (s) => s.replace(/@/g, '@\u200b').replace(/#(\d)/g, '#\u200b$1');
export function issueFor(fb) {
  const t = FEEDBACK_TYPES[fb.type];
  return {
    title: `[${t.title}] ${defuse(fb.title)}`.slice(0, 200),
    body: `${defuse(fb.body)
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n')}\n\n---\n_Sent through the Yarnchive feedback form (app ${defuse(fb.app_version)}). Posted publicly; not verified._`,
    labels: ['from feedback form', t.label],
  };
}
