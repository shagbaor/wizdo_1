// $WIZ — meme coin mining site. Zero dependencies: Node >= 22.13 (node:sqlite).
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

/* ---------------------------------------------------------------
   Game rules (all amounts are stored in milli-WIZ to avoid floats)
   --------------------------------------------------------------- */
const RULES = {
  sessionMs: 6 * 60 * 60 * 1000,       // one mining session lasts 6 hours
  baseRate: 12_000,                    // 12 WIZ / hour, in milli-WIZ
  rigBoost: 0.25,                      // each rig level adds +25% of base
  maxRigLevel: 20,
  rigBaseCost: 50_000,                 // 50 WIZ for level 1
  rigCostGrowth: 1.6,
  referralRate: 3_000,                 // +3 WIZ / hour per friend referred
  signupBonus: 100_000,                // 100 WIZ welcome bonus
  referredBonus: 50_000,               // extra 50 WIZ when joining with a code
};

const rateFor = (u) =>
  Math.round(RULES.baseRate * (1 + RULES.rigBoost * u.rig_level)) + RULES.referralRate * u.referrals;
const upgradeCost = (level) => Math.round(RULES.rigBaseCost * Math.pow(RULES.rigCostGrowth, level) / 1000) * 1000;

/* ---------------------------------------------------------------
   Database
   --------------------------------------------------------------- */
function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass_hash     TEXT NOT NULL,
      ref_code      TEXT NOT NULL UNIQUE,
      referred_by   INTEGER REFERENCES users(id),
      referrals     INTEGER NOT NULL DEFAULT 0,
      balance       INTEGER NOT NULL DEFAULT 0,   -- milli-WIZ
      rig_level     INTEGER NOT NULL DEFAULT 0,
      mine_started  INTEGER,                      -- ms epoch, null when idle
      mine_ends     INTEGER,
      settled_at    INTEGER,                      -- accrued up to this time
      created_at    INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_balance ON users(balance DESC);
  `);
  return db;
}

/* ---------------------------------------------------------------
   Auth helpers
   --------------------------------------------------------------- */
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, keyHex] = String(stored).split("$");
  if (alg !== "scrypt") return false;
  const key = crypto.scryptSync(pw, Buffer.from(saltHex, "hex"), 64, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(key, Buffer.from(keyHex, "hex"));
}
function newRefCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (const b of crypto.randomBytes(6)) s += alphabet[b % alphabet.length];
  return s;
}

/* Simple fixed-window limiter, keyed by ip+bucket */
function makeLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || now > h.reset) { hits.set(key, { n: 1, reset: now + windowMs }); return true; }
    h.n += 1;
    if (hits.size > 10_000) for (const [k, v] of hits) if (now > v.reset) hits.delete(k);
    return h.n <= max;
  };
}

/* ---------------------------------------------------------------
   App
   --------------------------------------------------------------- */
function createApp({ dbFile = path.join(__dirname, "data", "wizcoin.db"), now = () => Date.now(), secureCookies = false } = {}) {
  if (dbFile !== ":memory:") fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = openDb(dbFile);
  const authLimit = makeLimiter(20, 10 * 60 * 1000);

  const q = {
    userById: db.prepare("SELECT * FROM users WHERE id = ?"),
    userByName: db.prepare("SELECT * FROM users WHERE username = ?"),
    userByRef: db.prepare("SELECT * FROM users WHERE ref_code = ?"),
    insertUser: db.prepare(`INSERT INTO users (username, pass_hash, ref_code, referred_by, balance, created_at)
                            VALUES (?, ?, ?, ?, ?, ?)`),
    saveMining: db.prepare("UPDATE users SET balance = ?, mine_started = ?, mine_ends = ?, settled_at = ? WHERE id = ?"),
    setRig: db.prepare("UPDATE users SET rig_level = ? WHERE id = ?"),
    addReferral: db.prepare("UPDATE users SET referrals = referrals + 1 WHERE id = ?"),
    insertSession: db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"),
    session: db.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?"),
    deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
    purgeSessions: db.prepare("DELETE FROM sessions WHERE expires_at < ?"),
    leaderboard: db.prepare(`SELECT username, balance, rig_level, referrals,
                               (mine_ends IS NOT NULL AND mine_ends > ?) AS mining
                             FROM users ORDER BY balance DESC, id ASC LIMIT ?`),
    stats: db.prepare(`SELECT COUNT(*) AS miners, COALESCE(SUM(balance), 0) AS mined,
                              COALESCE(SUM(mine_ends IS NOT NULL AND mine_ends > ?), 0) AS active
                       FROM users`),
    rank: db.prepare("SELECT COUNT(*) + 1 AS rank FROM users WHERE balance > ?"),
  };

  const tx = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); db.exec("COMMIT"); return r; }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  };

  /* Credit everything mined since settled_at, up to the session end. */
  function settle(u, t = now()) {
    if (u.mine_ends == null) return u;
    const upTo = Math.min(t, u.mine_ends);
    const earned = Math.floor((rateFor(u) * Math.max(0, upTo - u.settled_at)) / 3_600_000);
    u.balance += earned;
    u.settled_at = upTo;
    if (t >= u.mine_ends) { u.mine_started = null; u.mine_ends = null; u.settled_at = null; }
    q.saveMining.run(u.balance, u.mine_started, u.mine_ends, u.settled_at, u.id);
    return u;
  }

  function view(u) {
    const t = now();
    const cost = u.rig_level >= RULES.maxRigLevel ? null : upgradeCost(u.rig_level);
    return {
      username: u.username,
      balance: u.balance / 1000,
      rate: rateFor(u) / 1000,
      rigLevel: u.rig_level,
      maxRigLevel: RULES.maxRigLevel,
      upgradeCost: cost == null ? null : cost / 1000,
      nextRate: cost == null ? null : rateFor({ ...u, rig_level: u.rig_level + 1 }) / 1000,
      referrals: u.referrals,
      refCode: u.ref_code,
      rank: q.rank.get(u.balance).rank,
      mining: u.mine_ends != null && u.mine_ends > t
        ? { startedAt: u.mine_started, endsAt: u.mine_ends, settledAt: u.settled_at }
        : null,
      sessionMs: RULES.sessionMs,
      serverTime: t,
    };
  }

  /* ---------- HTTP plumbing ---------- */
  const send = (res, status, body, headers = {}) => {
    const data = JSON.stringify(body);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
    res.end(data);
  };
  const fail = (res, status, error) => send(res, status, { error });

  const readJson = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > 16 * 1024) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(new Error("bad json")); } });
    req.on("error", reject);
  });

  const parseCookies = (h = "") => Object.fromEntries(h.split(";").map((p) => p.trim().split("=")).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]));
  const cookie = (token, maxAgeSec) =>
    `wiz_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secureCookies ? "; Secure" : ""}`;

  function currentUser(req) {
    const token = parseCookies(req.headers.cookie).wiz_session;
    if (!token) return null;
    const s = q.session.get(sha256(token));
    if (!s || s.expires_at < now()) return null;
    return q.userById.get(s.user_id) || null;
  }

  function startSession(res, userId, status, body) {
    const token = crypto.randomBytes(32).toString("base64url");
    q.purgeSessions.run(now());
    q.insertSession.run(sha256(token), userId, now() + SESSION_TTL);
    send(res, status, body, { "Set-Cookie": cookie(token, SESSION_TTL / 1000) });
  }

  /* ---------- API routes ---------- */
  const routes = {
    "POST /api/signup": async (req, res, body) => {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const ref = String(body.ref || "").trim().toUpperCase();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return fail(res, 400, "Username must be 3–20 letters, numbers or _.");
      if (password.length < 8 || password.length > 200) return fail(res, 400, "Password must be at least 8 characters.");
      if (q.userByName.get(username)) return fail(res, 409, "That username is taken.");
      const referrer = ref ? q.userByRef.get(ref) : null;
      if (ref && !referrer) return fail(res, 400, "That referral code doesn't exist.");

      const passHash = hashPassword(password);
      const id = tx(() => {
        let code; do { code = newRefCode(); } while (q.userByRef.get(code));
        const bonus = RULES.signupBonus + (referrer ? RULES.referredBonus : 0);
        const r = q.insertUser.run(username, passHash, code, referrer ? referrer.id : null, bonus, now());
        if (referrer) {
          settle(q.userById.get(referrer.id));   // lock in earnings at the old rate first
          q.addReferral.run(referrer.id);
        }
        return Number(r.lastInsertRowid);
      });
      startSession(res, id, 201, view(q.userById.get(id)));
    },

    "POST /api/login": async (req, res, body) => {
      const u = q.userByName.get(String(body.username || "").trim());
      if (!u || !verifyPassword(String(body.password || ""), u.pass_hash)) return fail(res, 401, "Wrong username or password.");
      startSession(res, u.id, 200, view(settle(u)));
    },

    "POST /api/logout": async (req, res) => {
      const token = parseCookies(req.headers.cookie).wiz_session;
      if (token) q.deleteSession.run(sha256(token));
      send(res, 200, { ok: true }, { "Set-Cookie": cookie("", 0) });
    },

    "GET /api/me": async (req, res, _b, u) => send(res, 200, view(tx(() => settle(u)))),

    "POST /api/mine/start": async (req, res, _b, u) => {
      const out = tx(() => {
        settle(u);
        if (u.mine_ends != null) return null;
        const t = now();
        u.mine_started = t; u.mine_ends = t + RULES.sessionMs; u.settled_at = t;
        q.saveMining.run(u.balance, u.mine_started, u.mine_ends, u.settled_at, u.id);
        return u;
      });
      if (!out) return fail(res, 409, "You're already mining.");
      send(res, 200, view(out));
    },

    "POST /api/mine/claim": async (req, res, _b, u) => {
      const before = u.balance;
      tx(() => settle(u));
      send(res, 200, { ...view(u), claimed: (u.balance - before) / 1000 });
    },

    "POST /api/upgrade": async (req, res, _b, u) => {
      const err = tx(() => {
        settle(u);
        if (u.rig_level >= RULES.maxRigLevel) return "Your rig is maxed out.";
        const cost = upgradeCost(u.rig_level);
        if (u.balance < cost) return `You need ${cost / 1000} WIZ for this upgrade.`;
        u.balance -= cost;
        u.rig_level += 1;
        q.saveMining.run(u.balance, u.mine_started, u.mine_ends, u.settled_at, u.id);
        q.setRig.run(u.rig_level, u.id);
        return null;
      });
      if (err) return fail(res, 400, err);
      send(res, 200, view(u));
    },

    "GET /api/leaderboard": async (req, res, _b, _u, url) => {
      const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit"), 10) || 20));
      const rows = q.leaderboard.all(now(), limit).map((r, i) => ({
        rank: i + 1, username: r.username, balance: r.balance / 1000, rigLevel: r.rig_level, referrals: r.referrals, mining: !!r.mining,
      }));
      send(res, 200, { leaders: rows });
    },

    "GET /api/stats": async (req, res) => {
      const s = q.stats.get(now());
      send(res, 200, { miners: s.miners, mined: s.mined / 1000, active: s.active, baseRate: RULES.baseRate / 1000, sessionHours: RULES.sessionMs / 3_600_000 });
    },
  };
  const publicRoutes = new Set(["POST /api/signup", "POST /api/login", "POST /api/logout", "GET /api/leaderboard", "GET /api/stats"]);

  /* ---------- Static files ---------- */
  const PUBLIC = path.join(__dirname, "public");
  const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".json": "application/json" };
  const PAGES = { "/": "index.html", "/login": "login.html", "/app": "app.html" };

  function serveStatic(req, res, pathname) {
    let rel = PAGES[pathname] || decodeURIComponent(pathname).replace(/^\/+/, "");
    const file = path.join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Not found"); }
      const ext = path.extname(file);
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
      });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  const SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  };

  return http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const url = new URL(req.url, "http://localhost");
    const key = `${req.method} ${url.pathname}`;

    if (!url.pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, url.pathname);
    }

    const handler = routes[key];
    if (!handler) return fail(res, 404, "Not found.");

    try {
      let body = {};
      if (req.method === "POST") {
        // CSRF guard: JSON only, and the Origin (when sent) must match this host.
        if (!String(req.headers["content-type"] || "").startsWith("application/json")) return fail(res, 415, "Send JSON.");
        const origin = req.headers.origin;
        if (origin) {
          let host = null;
          try { host = new URL(origin).host; } catch { /* "null" or malformed */ }
          if (host !== req.headers.host) return fail(res, 403, "Cross-site request blocked.");
        }
        if (key === "POST /api/login" || key === "POST /api/signup") {
          const ip = req.socket.remoteAddress || "?";
          if (!authLimit(ip)) return fail(res, 429, "Too many attempts. Try again in a few minutes.");
        }
        body = await readJson(req);
      }
      const user = currentUser(req);
      if (!publicRoutes.has(key) && !user) return fail(res, 401, "Please log in.");
      await handler(req, res, body, user, url);
    } catch (e) {
      if (e.message === "bad json" || e.message === "too large") return fail(res, 400, "Bad request.");
      console.error(e);
      if (!res.headersSent) fail(res, 500, "Something went wrong.");
    }
  });
}

module.exports = { createApp, RULES, rateFor, upgradeCost };

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createApp({ dbFile: process.env.DB_FILE || undefined, secureCookies: process.env.SECURE_COOKIES === "1" })
    .listen(port, () => console.log(`$WIZ running on http://localhost:${port}`));
}
