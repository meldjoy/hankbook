// Runs the API against a real Postgres. Set TEST_DATABASE_URL to an empty database to run;
// without it, only the rule tests run. GitHub is replaced by a stand-in that records Issues.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import pg from 'pg';

import { createHandler, githubIssueFiler } from '../src/app.mjs';
import { issueFor, validateContribution, validateFeedback } from '../src/rules.mjs';

const ORIGIN = 'https://meldjoy.github.io';
const share = JSON.parse(readFileSync(new URL('./fixtures/app-share.json', import.meta.url)));
const clone = (x) => structuredClone(x);
const feedback = { type: 'bug', title: 'Repeat counted wrong', body: 'Row 3 says 3 times more but shows 3 passes. @someone #12', public_ack: true, app_version: '0.1.0' };

// ---------------------------------------------------------------- rules
test('the app payload passes as sent', () => assert.equal(validateContribution(clone(share)).ok, true));

test('anything not from an open-licensed document is refused', () => {
  for (const rights of ['unknown', 'permission', 'all-rights-reserved']) {
    const r = validateContribution({ ...clone(share), rights, document: undefined });
    assert.equal(r.ok, false, rights);
    assert.match(r.error, /public-domain, CC0 or CC BY/);
  }
});

test('long text, extra fields, images and file names are refused', () => {
  const long = clone(share);
  long.snippets[0].after = 'one two three four five six seven eight nine ten eleven twelve thirteen';
  assert.match(validateContribution(long).error, /12 words/);
  const extra = clone(share);
  extra.snippets[0].page_text = 'smuggled';
  assert.match(validateContribution(extra).error, /unexpected field/);
  const img = clone(share);
  img.document.pages[0].image = 'data:image/png;base64,AAAA';
  assert.match(validateContribution(img).error, /images/);
  const named = clone(share);
  named.document.file.name = 'my scan.pdf';
  assert.match(validateContribution(named).error, /what kind of file/);
  const mismatch = clone(share);
  mismatch.document.provenance.rights = 'unknown';
  assert.match(validateContribution(mismatch).error, /rights don't match/);
  assert.match(validateContribution({ ...clone(share), consent: { version: 'x', accepted: false } }).error, /consent/);
  assert.match(validateContribution({ ...clone(share), snippets: [], document: undefined }).error, /nothing to share/);
});

test('feedback needs a kind, the public notice ticked, and no bot trap filled', () => {
  assert.equal(validateFeedback(feedback).ok, true);
  assert.match(validateFeedback({ ...feedback, public_ack: false }).error, /public GitHub Issue/);
  assert.match(validateFeedback({ ...feedback, type: 'rant' }).error, /kind of feedback/);
  assert.match(validateFeedback({ ...feedback, website: 'http://spam' }).error, /spam/);
});

test('Issue text is quoted, and @mentions and #refs are defused', () => {
  const i = issueFor(validateFeedback(feedback).value);
  assert.equal(i.title, '[Bug] Repeat counted wrong');
  assert.deepEqual(i.labels, ['from feedback form', 'bug']);
  assert.ok(i.body.startsWith('> Row 3'));
  assert.ok(!/@someone/.test(i.body) && !/#12/.test(i.body));
  assert.match(i.body, /Posted publicly/);
});

test('GitHub filer retries without labels when labels are refused', async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return calls.length === 1 ? { status: 422, ok: false } : { status: 201, ok: true, json: async () => ({ number: 7, html_url: 'https://github.com/meldjoy/yarnchive/issues/7' }) };
  };
  const r = await githubIssueFiler({ token: 't', repo: 'meldjoy/yarnchive', fetchImpl: fake })({ title: 'a', body: 'b', labels: ['x'] });
  assert.equal(r.number, 7);
  assert.ok(calls[0].labels && !calls[1].labels);
});

// ---------------------------------------------------------------- API with Postgres
const dbUrl = process.env.TEST_DATABASE_URL;
let db, server, base;
const issues = [];

before(async () => {
  if (!dbUrl) return;
  db = new pg.Pool({ connectionString: dbUrl });
  await db.query('DROP TABLE IF EXISTS snippets, documents, contributions, feedback');
  await db.query(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const fileIssue = async (i) => (issues.push(i), { number: issues.length, html_url: `https://github.com/meldjoy/yarnchive/issues/${issues.length}` });
  server = createServer(createHandler({ db, fileIssue, allowedOrigins: [ORIGIN] }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server?.close();
  await db?.end();
});

const post = (path, body, origin = ORIGIN) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });

test('a contribution is stored as pending, snippets and document apart', { skip: !dbUrl }, async () => {
  const r = await post('/v1/contributions', share);
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  const j = await r.json();
  const c = await db.query('SELECT status, rights, snippet_count, has_document FROM contributions WHERE id = $1', [j.id]);
  assert.deepEqual(c.rows[0], { status: 'pending', rights: share.rights, snippet_count: share.snippets.length, has_document: true });
  const s = await db.query('SELECT kind, data FROM snippets WHERE contribution_id = $1 ORDER BY id', [j.id]);
  assert.deepEqual(s.rows.map((x) => x.data), share.snippets);
  const d = await db.query('SELECT doc FROM documents WHERE contribution_id = $1', [j.id]);
  assert.equal(JSON.stringify(d.rows[0].doc).includes('data:'), false);
});

test('restricted rights are refused and nothing is stored', { skip: !dbUrl }, async () => {
  const before = (await db.query('SELECT count(*)::int AS n FROM contributions')).rows[0].n;
  const r = await post('/v1/contributions', { ...share, rights: 'unknown', document: undefined });
  assert.equal(r.status, 422);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM contributions')).rows[0].n, before);
});

test('other sites are refused', { skip: !dbUrl }, async () => {
  assert.equal((await post('/v1/contributions', share, 'https://evil.example')).status, 403);
  const pre = await fetch(base + '/v1/feedback', { method: 'OPTIONS', headers: { origin: ORIGIN } });
  assert.equal(pre.status, 204);
});

test('feedback becomes an Issue and only its kind and link are kept', { skip: !dbUrl }, async () => {
  const r = await post('/v1/feedback', feedback);
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.match(j.url, /issues\/\d+$/);
  assert.equal(issues.at(-1).title, '[Bug] Repeat counted wrong');
  const row = (await db.query('SELECT * FROM feedback ORDER BY id DESC LIMIT 1')).rows[0];
  assert.deepEqual(Object.keys(row).sort(), ['id', 'issue_number', 'issue_url', 'received_at', 'type']);
});

test('feedback is rate limited per address', { skip: !dbUrl }, async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await post('/v1/feedback', feedback);
  assert.equal(last.status, 429);
});
