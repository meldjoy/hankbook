// Starts the collection API. Settings come from the environment:
//   DATABASE_URL     Postgres connection string (App Platform fills this in from the attached database)
//   GITHUB_TOKEN     fine-grained token with "Issues: read and write" on GITHUB_REPO only (a secret)
//   GITHUB_REPO      where feedback Issues go, default meldjoy/yarnchive
//   ALLOWED_ORIGINS  comma-separated sites allowed to call the API, default https://meldjoy.github.io
//   PORT             default 8080
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

import pg from 'pg';

import { createHandler, githubIssueFiler } from './app.mjs';

const env = process.env;
if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

const db = new pg.Pool({
  connectionString: env.DATABASE_URL,
  // Managed databases use TLS; DATABASE_CA_CERT holds the provider's certificate when given
  ssl: env.DATABASE_CA_CERT ? { ca: env.DATABASE_CA_CERT } : /sslmode=require/.test(env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
  max: 5,
});
await db.query(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));

const fileIssue = env.GITHUB_TOKEN
  ? githubIssueFiler({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO ?? 'meldjoy/yarnchive' })
  : async () => {
      throw new Error('GITHUB_TOKEN is not set');
    };

const handler = createHandler({
  db,
  fileIssue,
  allowedOrigins: (env.ALLOWED_ORIGINS ?? 'https://meldjoy.github.io').split(',').map((s) => s.trim()).filter(Boolean),
});

const port = Number(env.PORT ?? 8080);
createServer(handler).listen(port, () => console.log(`yarnchive collection API on :${port}`));
