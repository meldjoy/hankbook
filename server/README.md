# Yarnchive collection API

A small Node service that receives two things from the Yarnchive app, and only when a person presses a button:

1. **Shared corrections** (`POST /v1/contributions`), from **Share my corrections** in Improve Yarnchive.
2. **Feedback** (`POST /v1/feedback`), from the feedback form. Each post is filed as a **public Issue** in `meldjoy/yarnchive`.

The app works without it. Nothing is sent anywhere unless someone uses one of those two buttons.

## What is accepted

- **Only documents whose source is public domain, CC0 or CC BY.** Corrections to any other document are refused, snippets included. The app blocks them too, but the server checks on its own.
- **Snippets, not documents.** Each correction is only the changed words with at most two words either side, never more than 12 words. The kinds are:
  - `ocr`: a misread word and its correction
  - `structure`: a relabel, join or split
  - `reading`: a row the reader understood wrong, which the app will produce once its cards can be edited

  Unknown fields are refused, so nothing else can ride along.
- **A whole document only if the person ticks the box for it.** It holds words, boxes and labels only. Page images, embedded files, file names and edit history are all refused.
- **No personal data.** Contributors are random IDs made in their browser. IP addresses are used in memory for rate limits and never stored. For feedback, only the kind and the Issue link are kept. The text lives in the GitHub Issue.
- **Limits.** Requests are capped at 2 MB and 500 snippets. Each address may send 20 contributions and 5 feedback posts an hour. Only the sites in `ALLOWED_ORIGINS` may call the API from a browser.

Everything arrives as `pending`. Nothing is used for training until it's accepted.

## Reviewing and exporting

```sh
export DATABASE_URL=...            # from the DigitalOcean database page
node scripts/admin.mjs pending      # what's waiting
node scripts/admin.mjs show <id>    # the snippets in one contribution
node scripts/admin.mjs accept <id>  # or: reject <id>
node scripts/admin.mjs export out/  # out/snippets.jsonl and out/docs/*.yarnchive.json
```

`out/docs/` goes straight into the training kit: `python python/to_hf.py out/docs`, then `train.py`.

## Running it

| Variable | What |
|---|---|
| `DATABASE_URL` | Postgres connection string. The tables are created on start (`schema.sql`). |
| `DATABASE_CA_CERT` | The managed database's CA certificate (App Platform fills it in) |
| `GITHUB_TOKEN` | A fine-grained token with **Issues: Read and write** on `GITHUB_REPO` only. Keep it secret. |
| `GITHUB_REPO` | Where feedback Issues go, default `meldjoy/yarnchive` |
| `ALLOWED_ORIGINS` | Sites allowed to call the API, default `https://meldjoy.github.io` |

Deployment is described in `../.do/app.yaml`. Once it's running, put its address in the repository variable `YARNCHIVE_API_URL`, and the next site build shows the share button and the feedback form.

Tests: `npm test` runs the rule tests. With `TEST_DATABASE_URL` pointing at an empty Postgres database, it also runs the API tests.
