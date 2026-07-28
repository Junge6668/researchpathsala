# Research Pathsala — Vercel deployment

This project has been converted from a PHP + MySQL app (for shared PHP
hosting) into a version that runs on Vercel, backed by **MongoDB**:

- `index.html` — unchanged, the same front end. It still calls
  `api/auth.php`, `api/public.php`, `api/admin.php`, `api/forms.php`,
  `api/upload.php`, so no front-end code had to change.
- `api/*.js` — Node.js serverless functions that reimplement each PHP file's
  logic 1:1 (same routes, same request/response shapes, same validation
  rules), now querying MongoDB collections instead of MySQL tables.
- `vercel.json` — rewrites `api/xxx.php` → `api/xxx` so the existing front
  end keeps working without edits.

## 1. Database — action required

Set these in Vercel Project → Settings → Environment Variables:

| Variable | Example | Required? |
|---|---|---|
| `MONGODB_URI` | `mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/` | yes |
| `MONGODB_DB` | `research_pathsala` | no — defaults to `research_pathsala` |
| `JWT_SECRET` | a long random string — generate one, don't reuse the placeholder | yes |

Collections (`users`, `posts`, `settings`, etc.) and their indexes are
created automatically on first request — there's no schema/migration step
to run by hand, same as the old app's `config.php` self-migration behavior.

**A note on the connection string you shared earlier in this chat:**
`mongodb+srv://cluster0.yy9oklv.mongodb.net/?authSource=%24external&authMechanism=MONGODB-X509`
uses **X.509 certificate authentication** rather than a username/password.
That mechanism needs a client certificate file, which isn't embeddable in
the URI itself. If that's how your Atlas cluster is set up, also set:

| Variable | Purpose |
|---|---|
| `MONGODB_TLS_CERT_KEY_BASE64` | your Atlas-issued client `.pem` certificate, base64-encoded |

`_db.js` decodes it to a temp file at cold start and passes it to the driver
as `tlsCertificateKeyFile`. (Simpler alternative: in Atlas, add a normal
database user with username/password auth instead, and use a standard
`mongodb+srv://user:pass@...` URI — no certificate needed.)

Since you pasted a real connection string into this chat, I'd treat it as
exposed — rotate/regenerate database access in Atlas once you're set up.

## 2. File uploads — action required

The original app saved uploaded photos/PDFs to a local `/uploads` folder.
Vercel's serverless functions have a read-only, temporary filesystem, so
that approach can't work here. Uploads are now sent to **Vercel Blob**
storage instead, and the same public URL shape is returned to the front end.

To enable it: in your Vercel project, go to **Storage → Create → Blob**,
connect it to this project, and redeploy. Vercel automatically injects the
`BLOB_READ_WRITE_TOKEN` environment variable — no extra config needed.

## 3. Deploy

```bash
npm install        # optional locally; Vercel runs this automatically
vercel              # or connect the repo in the Vercel dashboard
```

Add the environment variables above in the Vercel dashboard (or via
`vercel env add`) before your first real deploy.

## 4. Create your first admin login

No admin account is created automatically — you create your own. On your
own computer, from this project folder:

```bash
npm install
```

Create a `.env` file (copy `.env.example`) with your real `MONGODB_URI`,
then run:

```bash
node create-admin.js "Your Name" you@example.com "your-password"
```

This inserts a single `superadmin` user directly into the database. Log
in on the live site with that email/password. You can delete
`create-admin.js` afterward, or keep it to create additional admins later
(just re-run it with different details).

## What changed vs. the PHP/MySQL version

- PHP/mysqli → Node.js (`mysql2`) → **Node.js (`mongodb` driver)**. Each
  MySQL table is now a MongoDB collection with the same name
  (`posts`, `users`, `settings`, ...).
- **IDs stay numeric**, unlike Mongo's usual default. `index.html` embeds
  ids as unquoted numeric literals in `onclick="editX(${row.id})"` handlers
  throughout the page and sorts/compares them as numbers
  (`.sort((a,b) => b.id - a.id)`), so switching to Mongo's default
  ObjectId strings would break both. Instead, a small `counters` collection
  hands out auto-incrementing integers per collection, mirroring MySQL's
  `AUTO_INCREMENT` — the front end needed zero changes. The `users`
  collection is the one exception: it keeps the original random hex string
  id, exactly as it worked before.
- `farm_applications.interests` / `grant_applications.interests` used to be
  a JSON-encoded string column; it's now stored as a native array field.
- Hand-rolled JWT → `jsonwebtoken` npm package (still HS256, same payload
  shape, same 7-day expiry) — unchanged by this migration.
- `password_hash()`/`password_verify()` → `bcryptjs` — unchanged by this
  migration; existing bcrypt hashes keep working.
- Local file uploads → Vercel Blob storage (see above) — unchanged by this
  migration.
- Everything else (validation rules, error messages, status codes, response
  shapes, admin permission checks) was ported as closely as possible so the
  existing front end needs zero changes.
