/* $WIZ — miner dashboard */
(() => {
  const { $, api, fmt, toast, leaderboardRows, reduceMotion } = WIZ;
  const RING = 2 * Math.PI * 58;
  let me = null, skew = 0, busy = false;

  const serverNow = () => Date.now() + skew;

  function load(u) {
    me = u;
    skew = u.serverTime - Date.now();
    render();
  }

  function liveBalance() {
    if (!me) return 0;
    if (!me.mining) return me.balance;
    const upTo = Math.min(serverNow(), me.mining.endsAt);
    return me.balance + (me.rate * Math.max(0, upTo - me.mining.settledAt)) / 3.6e6;
  }

  function hms(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
  }

  function render() {
    const u = me;
    $("#nav-name").textContent = "@" + u.username;
    $("#hello-name").textContent = u.username;
    $("#rate").textContent = fmt(u.rate, 2);
    $("#rank").textContent = "#" + u.rank;
    $("#k-min").textContent = fmt(u.rate / 60, 3);
    $("#k-day").textContent = fmt(u.rate * 24, 0);
    $("#epoch").textContent = u.epoch == null ? "end" : u.epoch;
    $("#mult").textContent = "×" + (u.multiplier >= 1 ? 1 : u.multiplier);

    const mining = !!u.mining;
    $("#nav-pulse").classList.toggle("off", !mining);
    $("#status-pulse").classList.toggle("off", !mining);
    $("#status-text").textContent = mining ? "Rig is mining" : "Rig idle";
    $("#coin").classList.toggle("spinning", mining && !reduceMotion);

    const mineBtn = $("#mine-btn");
    mineBtn.disabled = mining;
    mineBtn.classList.toggle("mining", mining);
    mineBtn.querySelector("span").textContent = mining ? "Mining…" : "Start mining";
    $("#claim-btn").classList.toggle("hidden", !mining);
    $("#hint").textContent = mining
      ? "Your rig keeps mining when you close this tab. Come back when the timer ends to start a new session."
      : "Each session runs for 6 hours. Mining keeps going when you close this tab.";

    // Rig
    $("#rig-lv").textContent = u.rigLevel;
    $("#rig-max").textContent = u.maxRigLevel;
    const bars = $("#rig-bars");
    if (bars.children.length !== u.maxRigLevel) bars.innerHTML = "<i></i>".repeat(u.maxRigLevel);
    [...bars.children].forEach((b, i) => b.classList.toggle("on", i < u.rigLevel));
    const up = $("#upgrade-btn");
    if (u.upgradeCost == null) {
      $("#rig-next").innerHTML = "Rig maxed out. Legendary.";
      up.disabled = true; up.querySelector("span").textContent = "Maxed";
    } else {
      $("#rig-next").innerHTML = `Next level: <b>${fmt(u.nextRate, 2)} WIZ/hr</b> (now ${fmt(u.rate, 2)})`;
      up.querySelector("span").textContent = `Upgrade for ${fmt(u.upgradeCost)} WIZ`;
      up.disabled = false;
    }

    // Referrals
    $("#ref-code").textContent = u.refCode;
    $("#ref-count").textContent = u.referrals;
    $("#ref-link").value = `${location.origin}/login?ref=${u.refCode}`;
    tick();
  }

  function tick() {
    if (!me) return;
    const bal = liveBalance();
    const [i, d] = bal.toFixed(4).split(".");
    $("#bal-int").textContent = Number(i).toLocaleString("en-US");
    $("#bal-dec").textContent = "." + d;

    const up = $("#upgrade-btn");
    if (me.upgradeCost != null) up.disabled = busy || bal < me.upgradeCost;

    const bar = $("#ring-bar");
    if (me.mining) {
      const t = serverNow(), { startedAt, endsAt } = me.mining;
      const left = endsAt - t;
      $("#timer").textContent = hms(left);
      bar.style.strokeDashoffset = RING * (1 - Math.min(1, (t - startedAt) / (endsAt - startedAt)));
      const sessionMined = (me.rate * (Math.min(t, endsAt) - startedAt)) / 3.6e6;
      $("#k-session").textContent = fmt(sessionMined, 2);
      $("#k-projected").textContent = fmt((me.rate * (endsAt - startedAt)) / 3.6e6, 0);
      if (left <= 0) refresh();
    } else {
      $("#timer").textContent = "--:--:--";
      bar.style.strokeDashoffset = RING;
      $("#k-session").textContent = "0";
      $("#k-projected").textContent = fmt((me.rate * me.sessionMs) / 3.6e6, 0);
    }
  }

  function popAt(el, text) {
    const r = el.getBoundingClientRect();
    const p = document.createElement("div");
    p.className = "pop";
    p.textContent = text;
    p.style.left = r.left + r.width / 2 + "px";
    p.style.top = r.top - 10 + "px";
    document.body.append(p);
    setTimeout(() => p.remove(), 1500);
  }

  async function act(btn, path, onOk) {
    if (busy) return;
    busy = true; btn.disabled = true;
    try { const u = await api(path, {}); load(u); onOk?.(u); refreshBoard(); }
    catch (e) { if (e.status === 401) return location.replace("/login"); toast(e.message, true); }
    finally { busy = false; render(); }
  }

  $("#mine-btn").addEventListener("click", (e) => act(e.currentTarget, "/api/mine/start", () => {
    toast("Rig started. Mining for 6 hours.");
    popAt($("#coin"), "⛏ Mining");
  }));
  $("#claim-btn").addEventListener("click", (e) => act(e.currentTarget, "/api/mine/claim", (u) => {
    popAt($("#coin"), `+${fmt(u.claimed, 2)} WIZ`);
  }));
  $("#upgrade-btn").addEventListener("click", (e) => act(e.currentTarget, "/api/upgrade", (u) => {
    toast(`Rig upgraded to level ${u.rigLevel}.`);
    popAt($("#rig-lv"), `Lv ${u.rigLevel}`);
  }));
  $("#copy-btn").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("#ref-link").value); toast("Referral link copied."); }
    catch { $("#ref-link").select(); toast("Press Ctrl+C to copy."); }
  });
  $("#logout").addEventListener("click", async () => {
    try { await api("/api/logout", {}); } finally { location.replace("/"); }
  });

  const refreshBoard = () => api("/api/leaderboard?limit=20")
    .then((b) => { $("#board-body").innerHTML = leaderboardRows(b.leaders, me && me.username); })
    .catch(() => {});

  let refreshing = false;
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const [u, b, t] = await Promise.all([api("/api/me"), api("/api/leaderboard?limit=20"), api("/api/tokenomics")]);
      load(u);
      const h = t.mining.halving, pct = h ? Math.round(h.progress * 100) : 100;
      $("#halving-pct").textContent = pct + "%";
      $("#halving-bar").style.setProperty("--w", pct + "%");
      $("#halving-note").textContent = h
        ? `Rates halve when ${WIZ.compact(h.nextAtRemaining)} WIZ are left in the pool. ${WIZ.compact(t.mining.remaining)} left now.`
        : "The mining pool is empty. All $WIZ has been mined.";
      $("#board-body").innerHTML = leaderboardRows(b.leaders, u.username);
    } catch (e) {
      if (e.status === 401) return location.replace("/login");
    } finally { refreshing = false; }
  }

  refresh();
  setInterval(tick, reduceMotion ? 1000 : 100);
  setInterval(refresh, 30000);
})();
