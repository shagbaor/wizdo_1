"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createApp, RULES, upgradeCost } = require("../server.js");

let server, base, clock = 1_700_000_000_000;
const HOUR = 3_600_000;

before(async () => {
  server = createApp({ dbFile: ":memory:", now: () => clock });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = "";
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  return { get: (p) => call("GET", p), post: (p, b = {}) => call("POST", p, b) };
}

test("signup validates input and rejects duplicates", async () => {
  const c = client();
  assert.equal((await c.post("/api/signup", { username: "a", password: "longenough" })).status, 400);
  assert.equal((await c.post("/api/signup", { username: "alice", password: "short" })).status, 400);
  const ok = await c.post("/api/signup", { username: "alice", password: "password123" });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.balance, RULES.signupBonus / 1000);
  assert.match(ok.headers.get("set-cookie"), /HttpOnly/);
  assert.equal((await client().post("/api/signup", { username: "ALICE", password: "password123" })).status, 409);
});

test("login, me and logout", async () => {
  const c = client();
  assert.equal((await c.get("/api/me")).status, 401);
  assert.equal((await c.post("/api/login", { username: "alice", password: "wrongpass" })).status, 401);
  assert.equal((await c.post("/api/login", { username: "alice", password: "password123" })).status, 200);
  assert.equal((await c.get("/api/me")).body.username, "alice");
  await c.post("/api/logout");
  assert.equal((await c.get("/api/me")).status, 401);
});

test("mining accrues server-side and stops at the session end", async () => {
  const c = client();
  const u = (await c.post("/api/signup", { username: "miner1", password: "password123" })).body;
  const start = (await c.post("/api/mine/start")).body;
  assert.ok(start.mining);
  assert.equal((await c.post("/api/mine/start")).status, 409);

  clock += HOUR;
  const mid = (await c.post("/api/mine/claim")).body;
  assert.equal(mid.claimed, u.rate);
  assert.ok(mid.mining, "still mining after a claim");

  clock += 10 * HOUR; // way past the 6h session
  const end = (await c.get("/api/me")).body;
  assert.equal(end.mining, null);
  assert.equal(end.balance, u.balance + u.rate * 6);
});

test("rig upgrades cost WIZ and raise the rate", async () => {
  const c = client();
  const u = (await c.post("/api/signup", { username: "rigger", password: "password123" })).body;
  const up = await c.post("/api/upgrade");
  assert.equal(up.status, 200);
  assert.equal(up.body.rigLevel, 1);
  assert.equal(up.body.balance, u.balance - upgradeCost(0) / 1000);
  assert.ok(up.body.rate > u.rate);
  assert.equal((await c.post("/api/upgrade")).status, 400, "can't afford level 2");
});

test("referrals boost the referrer and give the new user a bonus", async () => {
  const a = client();
  const ref = (await a.post("/api/signup", { username: "inviter", password: "password123" })).body;
  assert.equal((await client().post("/api/signup", { username: "bad_ref", password: "password123", ref: "ZZZZZZ" })).status, 400);
  const b = (await client().post("/api/signup", { username: "invitee", password: "password123", ref: ref.refCode.toLowerCase() })).body;
  assert.equal(b.balance, (RULES.signupBonus + RULES.referredBonus) / 1000);
  const after = (await a.get("/api/me")).body;
  assert.equal(after.referrals, 1);
  assert.equal(after.rate, ref.rate + RULES.referralRate / 1000);
});

test("leaderboard and stats are public; CSRF and JSON guards hold", async () => {
  const lb = (await client().get("/api/leaderboard")).body.leaders;
  assert.ok(lb.length >= 5);
  assert.ok(lb[0].balance >= lb[1].balance);
  assert.equal(lb[0].pass_hash, undefined);
  const s = (await client().get("/api/stats")).body;
  assert.ok(s.miners >= 5);

  const cross = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}" });
  assert.equal(cross.status, 403);
  const form = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "a=b" });
  assert.equal(form.status, 415);
});

test("static files are served and traversal is blocked", async () => {
  const home = await fetch(base + "/");
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Mine the/);
  assert.equal((await fetch(base + "/app")).status, 200);
  assert.notEqual((await fetch(base + "/..%2fserver.js")).status, 200);
});
