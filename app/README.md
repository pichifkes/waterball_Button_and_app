# 🌊 Water Ball

Mobile-first React website for tracking pool-volleyball games, scores and MVPs.

## Run it

Requires [Node.js](https://nodejs.org) (v18+). In this `app` folder:

```bash
npm install
npm run dev
```

Open the printed URL (http://localhost:5173). To open it on your phone while on the same Wi-Fi, use the "Network" URL Vite prints.

## Pages

- **Home** – play dates with game count and participant avatars; tap into a date for full detail.
- **Event detail** – every game of that date: teams, players, per-match scores, overtime, final-leg tiebreakers, MVP. Winner gets 🏆.
- **Players** – add players, tap one for a profile: photo, games/matches won, win rate, MVP count, last played, best teammate (most games together + best win % with min 3 games), playing positions.
- **＋ New game** – step 1 of the game flow: pick the date and 2–4 players per team (existing rosters auto-link to their team, new rosters get a name), then **Start game**.
- **▶ Play** – step 2: the game is scored point-by-point while it's played, from the two ESP32 button boards over Bluetooth (short press = point, long press = deduct) or the on-screen +/− buttons. The engine applies the rules automatically: first to 11 win by 2, 11-10 → overtime mini-match, best-of-5 legs, 2-2 → final leg. When a leg ends the app freezes on a **match-over screen** (and the boards blink their LED) until someone starts the next match — on screen or with a board button. The in-progress game is persisted, so reloading or leaving the page resumes it; Home shows a "Game in progress" banner. Finishing the game (step 3) asks for the MVP and saves it into the event history/stats. Boards need **Chrome on Android or desktop** (Web Bluetooth; not iOS/Firefox); firmware lives in [`/firmware`](../firmware/README.md).
- **✏️ Manual entry** (link at the bottom of New game) – backfill a game that was already played: enter final match scores, OT scores, 2-2 final leg and MVP directly.
- **Stats** – sortable table (tap headers), name search, date range and min-games filters.
- **More** – team records, export/import JSON backup, demo data, clear all.

## Data

Everything is stored in the browser's localStorage (`waterball.v1` key) — no server. Use Export backup in **More** to move data between devices.
