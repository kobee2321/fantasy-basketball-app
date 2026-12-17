# Fantasy Hoops Hub 🏀

Interactive web app for monitoring your Yahoo Fantasy NBA teams across multiple leagues, with bilingual (**English / 繁體中文**) team strength ratings, player grades, free-agent / waiver Top 10 pickup recommendations, expert news buzz, and 1-for-1 trade suggestions.

## Features

| # | Feature | Where |
|---|---------|-------|
| 1 | Live **Sign in with Yahoo** (OAuth 2.0) + multi-league team auto-detection & season switcher | Header + **Setup & status** tab |
| 2 | Team ranking with projected top-10 stats, category z-scores, and heat-map | **Team ranking** tab |
| 3 | Per-team deep dive in **English / 繁體中文 / EN+中**: strengths, weaknesses, category bars, player grades (`A+`–`D`), pickups, trades | **Team analysis** tab |
| 4 | Waiver / free-agent **Top 10 pickups** tailored to your team's weak categories + recent form + RSS news buzz + suggested drop | **Waiver top 10** tab |
| 5 | Balanced 1-for-1 **trade suggestions** across all your leagues (partner, give/get, expected category win impact) | **My trades** tab |
| 6 | Built-in **Yahoo API diagnostic probe** + manual JSON import fallback | **Setup & status** tab |

## Quick Start (Live Interactive Web App)

### 1. Configure your Yahoo Developer App
1. Open [developer.yahoo.com/apps](https://developer.yahoo.com/apps/) and create or edit a **Confidential Client** app.
2. Enable API permission: **Fantasy Sports → Read**.
3. Set the **Redirect URI** to your callback URL:
   - Local: `http://localhost:3000/callback` (or your HTTPS tunnel URL such as `https://<your-ngrok-domain>/callback` if Yahoo requires HTTPS for your app)
   - Hosted (Render / Railway / Cloud Run / Fly.io): `https://<your-app-domain>/callback`
4. Copy the **Client ID** and **Client Secret**.

### 2. Run the backend server
```bash
npm install
cp .env.example .env
# Edit .env with YAHOO_CLIENT_ID, YAHOO_CLIENT_SECRET, and REDIRECT_URI
npm start
```
Open `http://localhost:3000`, click **Sign in with Yahoo**, and approve access. The app will automatically fetch all your NBA leagues, identify your teams across every league, pull rosters + free agents + recent stats + NBA news feeds, and run the full analysis.

### Troubleshooting Yahoo Sign-In / Team Loading
If sign-in succeeds but teams do not load, open **Setup & status** and click **Run Yahoo Probe**:
- **HTTP 403 (`not authorized`)**: Your Yahoo Developer App does not have **Fantasy Sports: Read** provisioned/approved yet.
- **`redirect_uri` mismatch**: Ensure `REDIRECT_URI` in `.env` matches your Yahoo Developer App Redirect URI character-for-character.
- **No leagues found**: Confirm you signed in with the Yahoo account that owns your NBA Fantasy leagues, or switch seasons if needed.

## Running Tests
```bash
npm test
```

## Architecture
- `server.js` — Express server handling Yahoo OAuth 2.0 (`/auth/yahoo`, `/callback`, `/auth/logout`), live sync (`/api/sync`, `/api/data`), diagnostics (`/api/yahoo/probe`), manual JSON import (`/api/import`), and safe static frontend serving.
- `lib/yahoo.js` — Yahoo OAuth 2.0 + Fantasy Sports API v2 JSON client (auto token refresh, display-only stat filtering, multi-league ownership detection, H2H category & Points support).
- `lib/analysis.js` — Bilingual z-score team projection, player grading, waiver Top 10, and normal-CDF trade engine.
- `lib/articles.js` — Parallel NBA news RSS/Atom reader and 3-day player buzz scorer.
- `index.html`, `app.js`, `style.css` — Interactive bilingual frontend (also falls back gracefully to `data/latest.json` if opened statically).
- `scripts/` — Optional Python CLI scripts (`yahoo_api.py`, `analysis.py`, `run_pipeline.py`, `send_email.py`).
