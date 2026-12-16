# Climbing & Finger Strength AI Coach

A local-first **FastAPI + React** climbing & finger-strength analytics dashboard, paired with an **Offline-First iPhone Gym Logger PWA** (`docs/`) and multi-model AI coaching powered by your Antigravity/Gemini subscription (`Gemini 4 Carbon (High)`, `Neon`, `Opus`).

---

## 1. Quick Start on Mac

```bash
./start.sh
```

Then open **http://127.0.0.1:8000** in your browser.
On startup, the backend automatically initializes `data/coach.db` and ingests:
- `Training for climbing.textClipping`
- `Finger training.textClipping`
- `health-data.zip` (Apple Watch SE 2 sleep stages, HRV, RHR, respiratory rate, body mass, and Climbing workouts)
- Everything inside `data/inbox/` (and your optional iCloud Drive folder configured in **Sync / Inbox**).

---

## 2. iPhone Offline Gym Logger PWA (Option A: iCloud Drive Sync)

The standalone mobile logger is pre-built into `docs/` (configured with relative `./` asset paths and an offline Service Worker `sw.js`).

### Setup (2 minutes):
1. Push this repository to GitHub (`.gitignore` already excludes `health-data.zip`, `*.textClipping`, `data/coach.db`, and `data/inbox/*`).
2. In your GitHub repo: **Settings → Pages → Build and deployment → Deploy from a branch (`main` / `/docs`)**.
3. Open your GitHub Pages URL on iPhone Safari → tap **Share → Add to Home Screen** (`ClimbLog`).
4. In the **ClimbLog** app on your iPhone:
   - Log **Finger** sets (with automatic rest countdown timer, L/R RIR, Feeling Strong 1–5, Sleep OK/NOK) and **Climbing** sessions (across **Endurance**, **Power Endurance**, and **Strength** with 1–10 Pump Scale & expandable method guides) **100% offline** at any gym or crag — with zero Watch numbers to type while training.
   - Sync effortlessly between devices: tap **Copy JSON** → Mac **Sync / Inbox → Paste Phone JSON** (or **Sync** → `iCloud Drive/training_tracker/inbox`), and on Mac click **Copy Bundle for iPhone** → iPhone **Paste** (or **File** → `iphone-sync-bundle.json`).
   - Whenever you want updated Watch Sleep Score, HRV, RHR, and Watch HR on your workouts, follow the in-app **Watch Update** reminder: open iPhone **Apple Health → Profile → Export All Health Data** → save `export.zip` to `iCloud Drive/training_tracker/inbox`. Mac automatically backfills all previously logged workouts retroactively.
5. On your Mac, the app auto-configures `~/Library/Mobile Documents/com~apple~CloudDocs/training_tracker/inbox` (when iCloud Drive is enabled) and watches it every 10 seconds automatically.

---

## 3. AI Coach Subscription Setup (`Gemini 4 Carbon High` / `Neon` / `Opus`)

The AI Coach invokes the local Antigravity CLI (`agy`) using your subscription OAuth login (no separate API keys required):

```bash
agy login
```

Inside the **AI Coach** tab, switch anytime between:
- **Gemini 4 Carbon (High)** *(default)*
- **Neon**
- **Opus**

You can also click **Inspect Context Pack** or **Copy Context** to view the exact computed metrics, `%BW` finger loads, Apple Watch baselines, and Plan-vs-Actual diffs sent to the model.
