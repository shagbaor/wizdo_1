# $WIZ — Mine the meme

Meme coin website for Wizdo_1 where people create an account and mine $WIZ.
It uses the Wizdo portfolio's design (glass panels, acid-lime accent, chrome type, drifting blobs).

- **Accounts**: username + password (scrypt hashed), HttpOnly session cookie.
- **Mining**: tap to start a 6-hour session. Earnings are computed on the server from timestamps,
  so they keep accruing with the tab closed and can't be faked from the browser.
- **Rig upgrades**: spend $WIZ for +25% base rate per level (max 20).
- **Referrals**: each friend who signs up with your code adds +3 WIZ/hr; they get +50 WIZ.
- **Leaderboard** and live stats.

Balances are off-chain points stored in SQLite.

## Run

Needs Node 22.13 or newer. No `npm install`: there are no dependencies.

```bash
cd wizcoin
npm start          # http://localhost:3000
npm test
```

Environment variables: `PORT` (default 3000), `DB_FILE` (default `data/wizcoin.db`),
`SECURE_COOKIES=1` when serving over HTTPS.

## Tuning

Rates, session length, costs and bonuses are in `RULES` at the top of `server.js`.
The tokenomics chart on the landing page is in `public/landing.js` (`ALLOC`).

## Files

- `server.js`: HTTP server, API, SQLite, auth
- `public/base.css`: design tokens and components taken from the portfolio
- `public/styles.css`: coin, dashboard, auth and leaderboard styles
- `public/index.html`, `login.html`, `app.html` + `landing.js`, `login.js`, `app.js`, `common.js`
