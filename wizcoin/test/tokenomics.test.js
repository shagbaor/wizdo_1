"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { createApp, emission, TOKENOMICS } = require("../server.js");

const HOUR = 3_600_000;
let server, base, clock = 1_700_000_000_000;

// A tiny economy so caps and halvings are reached quickly: 400 WIZ to mine, 150 WIZ of bonuses.
before(async () => {
  server = createApp({ dbFile: ":memory:", now: () => clock, tokenomics: { miningPool: 400_000, bonusPool: 150_000 } });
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
    return { status: res.status, body: await res.json() };
  };
  return { get: (p) => call("GET", p), post: (p, b = {}) => call("POST", p, b) };
}
const tok = async () => (await client().get("/api/tokenomics")).body;

/* The ledger must always explain every coin held by users. */
async function assertBalanced() {
  const t = await tok();
  const lb = (await client().get("/api/leaderboard?limit=100")).body.leaders;
  const held = lb.reduce((s, l) => s + l.balance, 0);
  assert.ok(Math.abs(held - t.circulating) < 1e-9, "circulating = sum of balances");
  assert.ok(Math.abs(t.circulating - (t.mining.mined + t.bonuses.paid - t.burned - t.mining.recycled)) < 1e-9, "ledger balances");
  assert.ok(t.circulating + t.burned <= t.totalSupply, "never above supply");
  assert.ok(t.mining.mined <= t.mining.pool + t.mining.recycled, "mining never exceeds its pool");
  return t;
}

test("emission halves every time the remaining pool halves", () => {
  const P = TOKENOMICS.miningPool;
  assert.deepEqual(emission(P), { epoch: 0, multiplier: 1 });
  assert.deepEqual(emission(P * 0.51), { epoch: 0, multiplier: 1 });
  assert.deepEqual(emission(P * 0.5), { epoch: 1, multiplier: 0.5 });
  assert.deepEqual(emission(P * 0.2), { epoch: 2, multiplier: 0.25 });
  assert.deepEqual(emission(P * 2), { epoch: 0, multiplier: 1 }, "recycled coins never boost above epoch 0");
  assert.equal(emission(0).multiplier, 0);
});

test("allocations add up to the total supply", async () => {
  const t = await tok();
  assert.equal(t.allocations.reduce((s, a) => s + a.pct, 0), 100);
  assert.equal(t.allocations.reduce((s, a) => s + a.amount, 0), t.totalSupply);
  assert.equal(t.totalSupply, 1_000_000_000);
});

test("bonuses stop when the bonus pool is empty", async () => {
  const a = (await client().post("/api/signup", { username: "first", password: "password123" })).body;
  assert.equal(a.balance, 100);
  const b = (await client().post("/api/signup", { username: "second", password: "password123", ref: a.refCode })).body;
  assert.equal(b.balance, 50, "only 50 of the 150 requested were left");
  const c = (await client().post("/api/signup", { username: "third", password: "password123" })).body;
  assert.equal(c.balance, 0);
  assert.equal((await tok()).bonuses.remaining, 0);
  await assertBalanced();
});

test("upgrades burn half and recycle half into the mining pool", async () => {
  const c = client();
  await c.post("/api/login", { username: "first", password: "password123" });
  const before = await tok();
  assert.equal((await c.post("/api/upgrade")).status, 200); // costs 50
  const t = await assertBalanced();
  assert.equal(t.burned - before.burned, 25);
  assert.equal(t.mining.recycled - before.mining.recycled, 25);
  assert.equal(t.maxSupply, t.totalSupply - t.burned);
});

test("mining halves the rate and stops exactly at the cap", async () => {
  const miners = [];
  for (const name of ["first", "second", "third"]) {
    const c = client();
    await c.post("/api/login", { username: name, password: "password123" });
    miners.push(c);
  }
  const startRate = (await miners[0].get("/api/me")).body.rate;
  let sawHalving = false;
  for (let round = 0; round < 40; round++) {
    for (const c of miners) await c.post("/api/mine/start");
    clock += 7 * HOUR;
    for (const c of miners) {
      const me = (await c.get("/api/me")).body;
      if (me.epoch >= 1) { sawHalving = true; assert.ok(me.rate < startRate); }
    }
    await assertBalanced();
  }
  assert.ok(sawHalving, "at least one halving happened");
  const t = await assertBalanced();
  assert.ok(t.mining.remaining < 0.01 * t.mining.pool, "pool nearly drained");
});
