# PhysioPal

PhysioPal is a multi-doctor physiotherapy exercise platform for patients, physiotherapists and platform administrators. It is a React 19 + Vite frontend served by a Hono Node server. The database is Supabase Postgres when `DATABASE_URL` is set, or local SQLite otherwise. Private video files are stored on local disk.

## Local development

Requires Node 24.

```bash
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3000`. Without `DATABASE_URL`, data is stored in a local SQLite file in `./data` (`DATA_DIR` can change it). With `DATABASE_URL`, the app uses Supabase Postgres and creates its tables on first start.

For frontend hot reload, run `npm start` in one terminal and `npm run dev` in another. Vite runs on `http://127.0.0.1:5173` and proxies `/api` to port 3000.

## Accounts

- Sign-in uses email and password. Passwords are hashed with scrypt and stored in `auth_identities`. Sessions are HttpOnly cookies stored in `auth_sessions`.
- The first account created on an empty platform becomes the platform administrator.
- Later accounts choose Patient or Physiotherapist during onboarding.
- Physiotherapists stay in "Verification in review" until an administrator verifies them from `/admin`.

## Deployment on Render with Supabase

The database runs on Supabase Postgres. Render runs the Node web service, and uploaded videos use a Render persistent disk.

1. Create a Supabase project at `https://supabase.com`.
2. In Supabase, open **Connect** (or **Project Settings → Database**) and copy the **Session pooler** connection string (port `5432`, host ends in `.pooler.supabase.com`). Replace `<password>` with your database password. Add `?sslmode=require` if it is not there.
3. Push this project to GitHub and deploy it on Render (Blueprint `render.yaml`, or a manual Web Service).
4. In Render → your service → **Environment**, add `DATABASE_URL` with the Supabase connection string. Keep `HOST=0.0.0.0`, `DATA_DIR=/var/data`, `NODE_ENV=production`.
5. Add a Render disk mounted at `/var/data` (1 GB) so uploaded videos survive deploys.
6. Deploy and check the **Logs**. It must print `Database: Supabase Postgres (DATABASE_URL)` and `Video storage: persistent disk`.
7. Open the service URL and create the first account. It becomes the administrator. On later deploys, accounts, patients, prescriptions, admin work and videos stay.

Notes:
   - The app creates its tables automatically in Supabase on first start. Do not run other migrations there.
   - Use the pooler connection string. The direct `db.<ref>.supabase.co` host may not work on Render.
   - Optional environment variables: `APP_ORIGIN` (your public URL, for strict same-origin checks), `ADMIN_EMAILS` (comma-separated admin emails).
   - `GET /api/health` shows `persistentStorage: true` when `DATABASE_URL` is in use.
   - Without a Render disk, the database still persists on Supabase, but uploaded video files are lost on restart.

## Checks

```bash
npm run typecheck
npm run build
```

Schema SQL is generated from `migrations/0001_init.sql`:

```bash
npm run schema:generate
```
