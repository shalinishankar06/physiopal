# PhysioPal

PhysioPal is a multi-doctor physiotherapy exercise platform for patients, physiotherapists and platform administrators. It is a React 19 + Vite frontend served by a Hono Node server with SQLite and private video files stored on local disk.

## Local development

Requires Node 24.

```bash
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3000`. Data is stored in `./data` by default (`DATA_DIR` can change it).

For frontend hot reload, run `npm start` in one terminal and `npm run dev` in another. Vite runs on `http://127.0.0.1:5173` and proxies `/api` to port 3000.

## Accounts

- Sign-in uses email and password. Passwords are hashed with scrypt and stored in `auth_identities`. Sessions are HttpOnly cookies stored in `auth_sessions`.
- The first account created on an empty platform becomes the platform administrator.
- Later accounts choose Patient or Physiotherapist during onboarding.
- Physiotherapists stay in "Verification in review" until an administrator verifies them from `/admin`.

## Deployment on Render

The repository includes `render.yaml`, which creates one Node web service with a 1 GB persistent disk mounted at `/var/data`.

1. Push this project to a GitHub repository.
2. In Render, choose **New → Blueprint**, select the repository and apply `render.yaml`.
3. After the first deploy, open the service URL and create the first account. It becomes the administrator.
4. Optional environment variables:
   - `APP_ORIGIN`: your public URL, for example `https://physiopal.onrender.com`. Set it after Render gives you the URL to enforce strict same-origin checks.
   - `ADMIN_EMAILS`: comma-separated emails allowed to become administrators.

The persistent disk is required. Without it, Render's ephemeral filesystem loses the SQLite database and uploaded videos on restart or redeploy. The `starter` plan includes disk support.

If you use a manual Web Service instead of a Blueprint, add a disk in the Render dashboard with mount path `/var/data`, and set `DATA_DIR=/var/data` and `HOST=0.0.0.0`. Check the service logs at startup: it prints `Storage: persistent disk` when saving works. `GET /api/health` also shows `persistentStorage`.

## Checks

```bash
npm run typecheck
npm run build
```

Schema SQL is generated from `migrations/0001_init.sql`:

```bash
npm run schema:generate
```
