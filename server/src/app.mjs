// The collection API: two routes, plus a health check.
//   POST /v1/contributions  shared corrections (see rules.mjs)
//   POST /v1/feedback       a feedback form post, filed as a GitHub Issue
//   GET  /health
// The database and GitHub are passed in, so tests can run against a real Postgres
// and a stand-in for GitHub.
import { MAX_BODY_BYTES, issueFor, validateContribution, validateFeedback } from './rules.mjs';

const LIMITS = { contribution: { max: 20, per: 3600e3 }, feedback: { max: 5, per: 3600e3 } };

export function createHandler({ db, fileIssue, allowedOrigins, now = () => Date.now() }) {
  // Per-address counters, kept in memory only and never written anywhere
  const hits = new Map();
  const limited = (kind, ip) => {
    const { max, per } = LIMITS[kind];
    const key = `${kind}:${ip}`;
    const t = now();
    const list = (hits.get(key) ?? []).filter((x) => t - x < per);
    list.push(t);
    hits.set(key, list);
    if (hits.size > 50_000) hits.clear();
    return list.length > max;
  };

  const send = (res, origin, status, body) => {
    const h = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'origin' };
    if (origin && allowedOrigins.includes(origin)) Object.assign(h, { 'access-control-allow-origin': origin });
    res.writeHead(status, h);
    res.end(JSON.stringify(body));
  };

  const readJson = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY_BYTES) {
          reject(Object.assign(new Error('too large'), { status: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Object.assign(new Error('not JSON'), { status: 400 }));
        }
      });
      req.on('error', reject);
    });

  return async function handle(req, res) {
    const origin = req.headers.origin;
    const url = new URL(req.url, 'http://x');
    // App Platform puts the visitor's address in this header
    const ip = String(req.headers['do-connecting-ip'] ?? req.socket.remoteAddress ?? '');

    if (req.method === 'OPTIONS') {
      const ok = origin && allowedOrigins.includes(origin);
      res.writeHead(ok ? 204 : 403, ok ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'origin' } : {});
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/health') return send(res, origin, 200, { ok: true });
    if (req.method !== 'POST' || !['/v1/contributions', '/v1/feedback'].includes(url.pathname)) return send(res, origin, 404, { error: 'not found' });
    // Browsers from other sites are refused; tools without an Origin header still get the same checks
    if (origin && !allowedOrigins.includes(origin)) return send(res, origin, 403, { error: 'origin not allowed' });
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, origin, 415, { error: 'send JSON' });

    const kind = url.pathname === '/v1/feedback' ? 'feedback' : 'contribution';
    if (limited(kind, ip)) return send(res, origin, 429, { error: 'Too many at once. Please try again in an hour.' });

    let body;
    try {
      body = await readJson(req);
    } catch (e) {
      return send(res, origin, e.status ?? 400, { error: e.message });
    }

    try {
      if (kind === 'contribution') {
        const v = validateContribution(body);
        if (!v.ok) return send(res, origin, 422, { error: v.error });
        const c = v.value;
        const client = await db.connect();
        try {
          await client.query('BEGIN');
          const { rows } = await client.query(
            `INSERT INTO contributions (contributor, app_version, consent_version, rights, snippet_count, has_document)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [c.contributor, c.app_version, c.consent.version, c.rights, c.snippets.length, !!c.document],
          );
          const id = rows[0].id;
          for (const s of c.snippets) await client.query('INSERT INTO snippets (contribution_id, kind, data) VALUES ($1, $2, $3)', [id, s.kind, s]);
          if (c.document) await client.query('INSERT INTO documents (contribution_id, doc) VALUES ($1, $2)', [id, c.document]);
          await client.query('COMMIT');
          return send(res, origin, 201, { id, snippets: c.snippets.length, document: !!c.document });
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      }

      const v = validateFeedback(body);
      if (!v.ok) return send(res, origin, 422, { error: v.error });
      const issue = await fileIssue(issueFor(v.value));
      await db.query('INSERT INTO feedback (type, issue_number, issue_url) VALUES ($1, $2, $3)', [v.value.type, issue.number, issue.html_url]);
      return send(res, origin, 201, { issue: issue.number, url: issue.html_url });
    } catch (e) {
      console.error(kind, e?.message ?? e);
      return send(res, origin, 502, { error: 'Something went wrong on our side. Please try again later.' });
    }
  };
}

// Files an Issue with a fine-grained token that can only write Issues on one repository.
// If the labels can't be added (they need to exist, or the token lacks rights), the Issue is filed without them.
export function githubIssueFiler({ token, repo, fetchImpl = fetch }) {
  return async (issue) => {
    const post = (payload) =>
      fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'yarnchive-feedback' },
        body: JSON.stringify(payload),
      });
    let r = await post(issue);
    if (r.status === 422 && issue.labels) r = await post({ title: issue.title, body: issue.body });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const j = await r.json();
    return { number: j.number, html_url: j.html_url };
  };
}
