# 🚀 Deploy Zerovolt on Render — step by step

A follow-along guide to get the whole platform live on the internet: the API, the driver
app, and the operator CMS, all from one Render service. No Docker, no separate database.

**Time:** ~15–20 minutes. **You need:** the `zerovolt` project folder (from the zip),
a GitHub account, and a Render account (both free to create).

When you're done you'll have a URL like `https://zerovolt.onrender.com` where:

| Part         | URL                                   | Login                              |
| ------------ | ------------------------------------- | ---------------------------------- |
| Driver app   | `https://<your-app>.onrender.com/`    | sign up with any email             |
| Operator CMS | `https://<your-app>.onrender.com/cms` | `admin@zerovolt.com` / your password |
| API health   | `https://<your-app>.onrender.com/api/health` | —                           |

---

## Step 1 — Put the code on GitHub

Render deploys from a Git repository, so the code needs to live on GitHub first.

### If you're comfortable with the terminal

Open a terminal inside the unzipped `zerovolt` folder and run:

```bash
git init
git add .
git commit -m "Zerovolt platform"
```

Then create an empty repository on GitHub (github.com → **New repository** → name it
`zerovolt` → **don't** add a README → **Create**), and run the two lines GitHub shows you
under "…or push an existing repository", which look like:

```bash
git remote add origin https://github.com/<your-username>/zerovolt.git
git branch -M main
git push -u origin main
```

### If you'd rather not use the terminal

Install **GitHub Desktop** (desktop.github.com), choose **File → Add Local Repository**,
point it at the `zerovolt` folder, click **Publish repository**, and you're done.

> ✅ Before moving on, confirm your repo on github.com shows the `server`, `client`, `cms`
> folders and the `render.yaml` file at the top level.

---

## Step 2 — Create a Render account

1. Go to **https://render.com** and sign up (choose **Sign in with GitHub** — it makes the
   next step easier).
2. When asked, **authorize Render to access your GitHub repositories**. You can grant it
   access to just the `zerovolt` repo if you prefer.

---

## Step 3 — Deploy with the Blueprint

The project already includes a `render.yaml` that describes everything, so Render can set
it up in one shot.

1. In the Render dashboard, click **New +** (top right) → **Blueprint**.
2. Pick your **zerovolt** repository from the list → **Connect**.
3. Render reads `render.yaml` and shows a plan: **one Web Service** named `zerovolt`
   plus a **1 GB disk**. 
4. It will ask you to fill in one secret value:
   - **ADMIN_PASSWORD** → type a strong password. This is how you'll log into the CMS
     (the email is `admin@zerovolt.com`). Write it down.
5. Click **Apply** (or **Create Services**).

Render now builds the app. This takes a few minutes the first time — it runs
`npm install` (installing the server, driver app, and CMS), then `npm run build` (building
both front-ends), then starts the server. You can watch the **Logs** tab.

You'll know it worked when the logs show:

```
⚡ Zerovolt API running on http://localhost:10000
   Driver app  → ...
   Operator CMS → ...
First run — seeded 6 stations and the operator account.
```

---

## Step 4 — Open it

At the top of your service page, Render shows the public URL (e.g.
`https://zerovolt.onrender.com`).

1. Open it → you should see the **driver app** login/sign-up screen.
2. Add `/cms` to the URL → you should see the **operator console** login.
3. Log into the CMS with `admin@zerovolt.com` and the password you set.
4. Sign up as a driver on the main app, top up, start a charge — then watch it appear in
   the CMS dashboard. You're live. 🎉

---

## Step 5 — Choose your plan (the one real decision)

The blueprint asks for the **Starter** plan (~$7/month) because that's what allows the
**persistent disk** where your database lives. With it, all your drivers, wallets, and
sessions survive restarts and redeploys.

**Want to try it free first?** You can, with one trade-off:

1. On the service's **Settings** page, change the **Instance Type** to **Free**.
2. Render can't attach a disk to a free service, so **remove the disk** (Settings →
   Disks) and Render will fall back to storing data on the temporary filesystem.
3. Everything works exactly the same — **but the data resets whenever the free service
   goes to sleep or redeploys** (free services sleep after ~15 minutes of no traffic and
   take a few seconds to wake up on the next visit).

Free is perfect for a demo link you're showing people. Move to Starter (keep the disk)
the moment you want the data to stick around.

---

## Updating the app later

Any time you change the code, just push to GitHub:

```bash
git add .
git commit -m "what changed"
git push
```

Render sees the push and **automatically redeploys**. Stations your operators added in
the CMS are *not* wiped by a redeploy — the app only seeds the starter stations when the
database is completely empty.

---

## Troubleshooting

**Build fails with `vite: not found`**
The `NPM_CONFIG_PRODUCTION=false` setting (already in `render.yaml`) is what fixes this —
it lets the build tools install. If you created the service manually instead of via the
blueprint, add that environment variable under **Environment** and redeploy.

**Service starts but the page is blank / 404**
Make sure the **Build Command** is `npm install && npm run build` and the **Start
Command** is `npm start`. The blueprint sets these for you.

**"Application failed to respond"**
Check the **Logs** tab. Most often it's a missing environment variable — confirm
`JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `DATA_DIR` (`/var/data`) are all set
under **Environment**.

**Can't log into the CMS**
The operator account is created on first boot from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. If
you changed `ADMIN_PASSWORD` *after* the first deploy, it won't retro-change the existing
account — the simplest reset is to clear the database (delete `db.json` on the disk via
the Render **Shell** tab, then restart) so it re-seeds with the new password.

**My data disappeared**
You're almost certainly on the Free plan without a disk (see Step 5). Switch to Starter
and keep the disk to make data permanent.

---

## Costs at a glance

| Setup                         | Monthly cost | Data persists? | Good for              |
| ----------------------------- | ------------ | -------------- | --------------------- |
| Free instance, no disk        | ₹0           | No (resets)    | Demos, sharing a link |
| Starter instance + 1 GB disk  | ~$7 (+ ~$0.25/GB) | Yes       | A real, always-on app |

---

## When you outgrow this

The file-based database is fine for a single instance. When you need to run multiple
instances or handle real scale, the next step is a managed Postgres database (Render,
Supabase, or Neon all have free tiers). The app is structured so this is a contained
change to one file — just ask and it can be done.
```
