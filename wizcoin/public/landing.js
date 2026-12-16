/* $WIZ — landing page */
(() => {
  const { $, $$, api, compact, countUp, leaderboardRows } = WIZ;

  const COLORS = { mining: "#d4ff3a", liquidity: "#f2f2ee", community: "#8c8c87", team: "#4a4a46" };
  let drawn = false;
  function drawAllocations(t) {
    if (drawn) return;
    drawn = true;
    const segs = $("#donut-segs"), list = $("#alloc");
    const C = 2 * Math.PI * 46;
    let offset = 0;
    t.allocations.forEach((a) => {
      const c = COLORS[a.key] || "#666";
      const len = (a.pct / 100) * C;
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      Object.entries({ cx: 60, cy: 60, r: 46, stroke: c, "stroke-dasharray": `${Math.max(len - 1.5, 0)} ${C}`, "stroke-dashoffset": -offset }).forEach(([k, v]) => circle.setAttribute(k, v));
      segs.append(circle);
      offset += len;
      const li = document.createElement("li");
      li.style.setProperty("--c", c);
      li.innerHTML = `<i></i><div><span></span><small></small></div><b>${a.pct}%</b>`;
      li.querySelector("span").textContent = `${a.label} · ${compact(a.amount)}`;
      li.querySelector("small").textContent = a.note;
      list.append(li);
    });
  }

  function renderTokenomics(t) {
    drawAllocations(t);
    const m = t.mining;
    $("#donut-total").textContent = compact(t.maxSupply);
    $("#tk-mined").textContent = compact(m.mined);
    $("#tk-pool").textContent = compact(m.pool);
    $("#tk-mined-bar").style.setProperty("--w", Math.min(100, (m.mined / (m.pool + m.recycled)) * 100) + "%");
    $("#tk-epoch").textContent = m.epoch == null ? "END" : m.epoch;
    $("#tk-rate").textContent = m.baseRate;
    $("#tk-halving-bar").style.setProperty("--w", (m.halving ? m.halving.progress * 100 : 100) + "%");
    $("#tk-halving-note").textContent = m.halving
      ? `Next halving when ${compact(m.halving.nextAtRemaining)} WIZ are left in the pool (${compact(m.remaining)} now). Early miners earn the most.`
      : "The mining pool is empty. Every $WIZ that will ever exist has been mined.";
    $("#tk-burned").textContent = compact(t.burned);
    $("#tk-burn-bar").style.setProperty("--w", Math.min(100, t.circulating + t.burned > 0 ? (t.burned / (t.circulating + t.burned)) * 100 : 0) + "%");
  }

  let me = null;
  api("/api/me").then((u) => {
    me = u.username;
    $$("[data-guest]").forEach((el) => el.classList.add("hidden"));
    $$("[data-member]").forEach((el) => el.classList.remove("hidden"));
  }).catch(() => {});

  async function refresh() {
    try {
      const [s, b, t] = await Promise.all([api("/api/stats"), api("/api/leaderboard?limit=10"), api("/api/tokenomics")]);
      renderTokenomics(t);
      countUp($("#st-miners"), s.miners);
      $("#st-mined").textContent = compact(t.circulating);
      $("#st-rate").textContent = s.baseRate;
      $("#hero-active").textContent = s.active;
      $("#board-body").innerHTML = leaderboardRows(b.leaders, me);
    } catch { /* keep last values */ }
  }
  refresh();
  setInterval(refresh, 15000);
})();
