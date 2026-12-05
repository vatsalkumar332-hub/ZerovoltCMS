# ⚡ Zerovolt — EV Charging Platform

A full-stack EV charging platform with **two front-ends on one shared backend**, so the
apps stay in sync automatically:

- **Driver app** — sign up, find charging stations, run a live charging session, and
  manage a prepaid wallet (top up, spend, full transaction ledger).
- **Operator CMS** — a console to manage stations (add/edit/delete, take offline),
  monitor live and past charging sessions, view drivers, adjust wallets, and see
  platform-wide revenue and transactions.
- **OCPP 1.6J** — a built-in Central System (CSMS): real chargers connect over WebSocket,
  stream telemetry (energy, power, voltage, current, temperature, SoC), authorize by RFID,
  bill the wallet on metered kWh, and are remote-controlled from the CMS **Live Chargers**
  panel. See **[OCPP-INTEGRATION.md](./OCPP-INTEGRATION.md)**.
- **UPI charging + customer data** — scan a station QR → pay by UPI (Razorpay) → the charger
  auto-starts and stops at the prepaid budget → receipt + refund of the unused balance. Every
  payer is captured as a customer in the CMS. See **[UPI-PAYMENTS.md](./UPI-PAYMENTS.md)**.

Because both share **one Express API and one database**, a change an operator makes in
the CMS (a new station, a price change, taking a charger offline) is instantly live for
drivers, and every driver session and top-up shows up in the CMS in real time.

- **Frontends:** React (Vite) + React Router — `client/` (driver) and `cms/` (operator)
- **Backend:** Node.js + Express, JWT auth with roles (driver / admin), bcrypt hashing
- **Database:** file-backed JSON store (zero native dependencies — installs anywhere)

---

## Quick start

You need Node.js 18+.

```bash
npm install     # installs root, server, client, and cms
npm run seed    # loads charging stations + the operator account
npm run dev     # runs all three: API + driver app + CMS
```

Then open:

- **Driver app** → http://localhost:5173
- **Operator CMS** → http://localhost:5174
- **API** → http://localhost:4000

### Operator (CMS) login

```
email:    admin@zerovolt.com
password: admin123
```

Sign up as a normal driver on the driver app (port 5173) with any email/password.

---

## See the sync in action

1. Log into the **CMS** (5174) → **Stations** → **Add station**. 
2. Switch to the **driver app** (5173) → **Chargers** — your new station is already there.
3. As the driver, **top up** and **start charging** at any station.
4. Back in the **CMS** → **Dashboard / Sessions** — the live session, its energy and
   cost, and the revenue all update within a few seconds.
5. In the CMS → **Drivers**, open a driver and **adjust their wallet** (credit/refund) —
   the driver sees the new balance on their next load.

---

## Project layout

```
zerovolt/
├── server/                 Express API (shared by both apps)
│   ├── src/
│   │   ├── index.js        app entry, route wiring, prod static serving, first-boot seed
│   │   ├── db.js           file-backed database (honours DATA_DIR)
│   │   ├── auth.js         JWT + password helpers, requireAuth / requireAdmin
│   │   ├── seed.js         stations + operator account
│   │   └── routes/         auth, profile, chargers, wallet, sessions, admin
│   └── data/db.json        created on first run (git-ignored)
├── client/                 Driver app (React) — port 5173
├── cms/                    Operator CMS (React) — port 5174
├── render.yaml             one-click Render blueprint
└── DEPLOYMENT.md           step-by-step deploy guide
```

---

## Deploying

See **[DEPLOYMENT.md](./DEPLOYMENT.md)**. In production the backend serves both built
front-ends from one origin — the driver app at `/` and the CMS at `/cms` — so a single
Render web service hosts the entire platform. `render.yaml` sets it up including a
persistent disk for the database.

## Notes

- Top-ups are **simulated** (no real payment processor) so you can exercise the wallet
  safely. DEPLOYMENT.md notes where to add Stripe/Razorpay and how to move from the JSON
  store to Postgres for production.
- The charging session runs at 60× speed so a short click-through delivers a realistic
  amount of energy.
- Reset all data locally by deleting `server/data/db.json` and running `npm run seed`.
