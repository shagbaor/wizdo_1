/* $WIZ — landing page */
(() => {
  const { $, $$, api, compact, countUp, leaderboardRows } = WIZ;

  // Planned allocation (edit to match the real token plan)
  const ALLOC = [
    { label: "Miners", note: "Distributed to mined balances", pct: 60, c: "#d4ff3a" },
    { label: "Liquidity", note: "Locked at launch", pct: 20, c: "#f2f2ee" },
    { label: "Community & airdrops", note: "Campaigns, creators, quests", pct: 15, c: "#8c8c87" },
    { label: "Team", note: "Vested over 12 months", pct: 5, c: "#4a4a46" },
  ];
  const segs = $("#donut-segs"), list = $("#alloc");
  const C = 2 * Math.PI * 46;
  let offset = 0;
  ALLOC.forEach((a) => {
    const len = (a.pct / 100) * C;
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    Object.entries({ cx: 60, cy: 60, r: 46, stroke: a.c, "stroke-dasharray": `${Math.max(len - 1.5, 0)} ${C}`, "stroke-dashoffset": -offset }).forEach(([k, v]) => circle.setAttribute(k, v));
    segs.append(circle);
    offset += len;
    const li = document.createElement("li");
    li.style.setProperty("--c", a.c);
    li.innerHTML = `<i></i><div><span></span><small></small></div><b>${a.pct}%</b>`;
    li.querySelector("span").textContent = a.label;
    li.querySelector("small").textContent = a.note;
    list.append(li);
  });

  let me = null;
  api("/api/me").then((u) => {
    me = u.username;
    $$("[data-guest]").forEach((el) => el.classList.add("hidden"));
    $$("[data-member]").forEach((el) => el.classList.remove("hidden"));
  }).catch(() => {});

  async function refresh() {
    try {
      const [s, b] = await Promise.all([api("/api/stats"), api("/api/leaderboard?limit=10")]);
      countUp($("#st-miners"), s.miners);
      $("#st-mined").textContent = compact(s.mined);
      $("#st-rate").textContent = s.baseRate;
      $("#hero-active").textContent = s.active;
      $("#board-body").innerHTML = leaderboardRows(b.leaders, me);
    } catch { /* keep last values */ }
  }
  refresh();
  setInterval(refresh, 15000);
})();
