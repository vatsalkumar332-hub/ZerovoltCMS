# Deploying Zerovolt to Render

This guide deploys the **whole platform as one Render web service**: the Express API,
the driver app (served at `/`), and the operator CMS (served at `/cms`) all run from a
single URL. A persistent disk keeps the JSON database across restarts.

Because everything is one origin, the front-ends' `/api` calls work with no extra config.

---

## What you get after deploying

| Part            | URL                                   | Login                                   |
| --------------- | ------------------------------------- | --------------------------------------- |
| Driver app      | `https://<your-app>.onrender.com/`    | sign up as any driver                   |
| Operator CMS    | `https://<your-app>.onrender.com/cms` | `admin@zerovolt.com` / your `ADMIN_PASSWORD` |
| API (health)    | `https://<your-app>.onrender.com/api/health` | —                                |

---

## Prerequisites

1. Push this project to a **GitHub** (or GitLab) repository.
2. Create a free account at https://render.com and connect it to that Git provider.

---

## Option A — Blueprint (recommended, uses the included `render.yaml`)

1. In the Render dashboard, click **New → Blueprint**.
2. Select your Zerovolt repository. Render reads `render.yaml` and proposes a
   **web service + a 1 GB disk**.
3. Before you click apply, set the one secret it asks for:
   - **ADMIN_PASSWORD** → choose a strong operator password.
   (`JWT_SECRET` is auto-generated; `DATA_DIR`, `NODE_VERSION`, and the disk are preset.)
4. Click **Apply**. Render runs `npm install && npm run build`, then `npm start`.
   The first boot seeds 6 stations and the operator account onto the disk.
5. Open the service URL. `/` is the driver app, `/cms` is the operator console.

## Option B — Manual web service

1. **New → Web Service** → pick the repo.
2. Settings:
   - **Runtime:** Node
   - **Build command:** `npm install && npm run build`
   - **Start command:** `npm start`
   - **Instance type:** Starter or higher (needed for a disk).
3. **Environment** → add:
   - `NPM_CONFIG_PRODUCTION` = `false`  (so Vite installs and the build succeeds)
   - `JWT_SECRET` = a long random string
   - `ADMIN_EMAIL` = `admin@zerovolt.com`
   - `ADMIN_PASSWORD` = your strong password
   - `DATA_DIR` = `/var/data`
   - `NODE_VERSION` = `20`
4. **Disks** → **Add Disk**: name `zerovolt-data`, mount path `/var/data`, size `1 GB`.
5. **Create Web Service**.

---

## Important: the database and the free plan

The app stores data in a JSON file at `DATA_DIR/db.json`.

- **With a disk (paid Starter plan):** data persists across restarts and redeploys. ✅
- **On the free plan (no disk):** the filesystem is ephemeral — every restart or
  redeploy **wipes all users, wallets, and sessions** back to the seed. Fine for a
  quick demo, not for anything real.

The build never re-wipes stations you add in the CMS: seeding only runs when the
database is empty (first boot). `npm run seed` force-reseeds and is meant for local use.

### When you outgrow the JSON store

For real traffic and real money, move to Postgres: swap the `server/src/db.js`
implementation for a Postgres client (Render, Neon, and Supabase all have free tiers)
and keep the same `db.all/find/insert/update` method names so the routes don't change.
Say the word and I can do that conversion.

---

## Environment variables reference

| Variable                | Purpose                                          | Example                |
| ----------------------- | ------------------------------------------------ | ---------------------- |
| `JWT_SECRET`            | Signs auth tokens. Keep it secret and stable.    | (auto-generated)       |
| `ADMIN_EMAIL`           | Operator login for the CMS.                      | `admin@zerovolt.com`   |
| `ADMIN_PASSWORD`        | Operator password (seeded on first boot).        | your strong password   |
| `DATA_DIR`              | Where `db.json` lives — point at the disk mount. | `/var/data`            |
| `PORT`                  | Set automatically by Render.                     | —                      |
| `NPM_CONFIG_PRODUCTION` | Must be `false` on Render so Vite installs.      | `false`                |

---

## Deploying the two front-ends separately (alternative)

If you'd rather host the UIs on a static/CDN host (e.g. Vercel/Netlify) and keep the
API on Render, you can — but then the front-ends need to call the API's absolute URL
instead of the same-origin `/api`. That means adding a `VITE_API_URL` and using it in
`client/src/api.js` and `cms/src/api.js`. The single-service setup above avoids all of
that, which is why it's the recommended path. Ask me if you want the split version.
