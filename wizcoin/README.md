# $WIZ — Mine the meme

Meme coin website for Wizdo_1 where people create an account and mine $WIZ.
It uses the Wizdo portfolio's design (glass panels, acid-lime accent, chrome type, drifting blobs).

- **Accounts**: username + password (scrypt hashed), HttpOnly session cookie.
- **Mining**: tap to start a 6-hour session. Earnings are computed on the server from timestamps,
  so they keep accruing with the tab closed and can't be faked from the browser.
- **Rig upgrades**: spend $WIZ for +25% base rate per level (max 20).
- **Referrals**: each friend who signs up with your code adds +3 WIZ/hr; they get +50 WIZ.
- **Leaderboard** and live stats.

- **Tokenomics**: 1B fixed supply. Mining pays from a 600M pool that halves its rate each time
  the unmined pool halves, upgrades burn 50% and recycle 50%, and bonuses come from a capped 50M pool.
  See [TOKENOMICS.md](TOKENOMICS.md).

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

Rates, session length, costs and bonuses are in `RULES` at the top of `server.js`;
supply, allocations, the bonus pool and the burn share are in `TOKENOMICS` next to it.
The landing page reads them live from `GET /api/tokenomics`.

## Files

- `server.js`: HTTP server, API, SQLite, auth
- `public/base.css`: design tokens and components taken from the portfolio
- `public/styles.css`: coin, dashboard, auth and leaderboard styles
- `public/index.html`, `login.html`, `app.html` + `landing.js`, `login.js`, `app.js`, `common.js`
