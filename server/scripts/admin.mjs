// Review shared corrections before they are used for training.
//
//   DATABASE_URL=... node scripts/admin.mjs pending            list contributions waiting for review
//   DATABASE_URL=... node scripts/admin.mjs show <id>          print one contribution's snippets
//   DATABASE_URL=... node scripts/admin.mjs accept <id> [...]  mark as accepted
//   DATABASE_URL=... node scripts/admin.mjs reject <id> [...]  mark as rejected
//   DATABASE_URL=... node scripts/admin.mjs export <folder>    write accepted data for training:
//        <folder>/snippets.jsonl and <folder>/docs/<id>.yarnchive.json
//        (the docs/ folder goes straight into python/to_hf.py and train.py)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import pg from 'pg';

const [cmd, ...args] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const db = new pg.Client({ connectionString: url, ssl: /sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined });
await db.connect();

try {
  if (cmd === 'pending') {
    const { rows } = await db.query(`SELECT id, received_at, rights, snippet_count, has_document, app_version FROM contributions WHERE status = 'pending' ORDER BY received_at`);
    if (!rows.length) console.log('Nothing waiting.');
    for (const r of rows) console.log(`${r.id}  ${r.received_at.toISOString().slice(0, 16)}  ${r.rights.padEnd(13)} ${String(r.snippet_count).padStart(4)} snippets${r.has_document ? ' + document' : ''}  app ${r.app_version}`);
  } else if (cmd === 'show') {
    const { rows } = await db.query('SELECT kind, data FROM snippets WHERE contribution_id = $1 ORDER BY id', [args[0]]);
    for (const r of rows) console.log(JSON.stringify(r.data));
  } else if (cmd === 'accept' || cmd === 'reject') {
    const { rowCount } = await db.query(`UPDATE contributions SET status = $1, reviewed_at = now() WHERE id = ANY($2::uuid[])`, [cmd === 'accept' ? 'accepted' : 'rejected', args]);
    console.log(`${rowCount} marked ${cmd}ed.`);
  } else if (cmd === 'export') {
    const out = args[0] ?? 'export';
    mkdirSync(join(out, 'docs'), { recursive: true });
    const s = await db.query(`SELECT s.data, c.rights, c.app_version FROM snippets s JOIN contributions c ON c.id = s.contribution_id WHERE c.status = 'accepted' ORDER BY s.id`);
    writeFileSync(join(out, 'snippets.jsonl'), s.rows.map((r) => JSON.stringify({ ...r.data, rights: r.rights, app_version: r.app_version })).join('\n') + (s.rows.length ? '\n' : ''));
    const d = await db.query(`SELECT d.contribution_id, d.doc FROM documents d JOIN contributions c ON c.id = d.contribution_id WHERE c.status = 'accepted'`);
    for (const r of d.rows) writeFileSync(join(out, 'docs', `${r.contribution_id}.yarnchive.json`), JSON.stringify({ ...r.doc, file: { name: `${r.contribution_id}.pdf`, ...r.doc.file } }));
    console.log(`Wrote ${s.rows.length} snippets and ${d.rows.length} documents to ${out}/`);
  } else {
    console.log('Usage: node scripts/admin.mjs pending | show <id> | accept <id...> | reject <id...> | export <folder>');
    process.exitCode = 1;
  }
} finally {
  await db.end();
}
