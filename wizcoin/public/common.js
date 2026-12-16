/* $WIZ — shared helpers and the portfolio's motion layer */
window.WIZ = (() => {
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => [...c.querySelectorAll(s)];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;

  async function api(path, body) {
    const opts = body === undefined
      ? { credentials: "same-origin" }
      : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    const res = await fetch(path, opts);
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) { const e = new Error(data.error || "Something went wrong."); e.status = res.status; throw e; }
    return data;
  }

  const fmt = (n, d = 0) => Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const compact = (n) => Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let toastTimer;
  function toast(msg, isErr = false) {
    let t = $(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast glass"; t.setAttribute("role", "status"); document.body.append(t); }
    t.textContent = msg;
    t.classList.toggle("err", isErr);
    requestAnimationFrame(() => t.classList.add("show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
  }

  function countUp(el, to, dur = 1400, d = 0) {
    if (reduceMotion) { el.textContent = fmt(to, d); return; }
    const from = parseFloat(String(el.textContent).replace(/,/g, "")) || 0;
    const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min((t - t0) / dur, 1);
      el.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - p, 4)), d);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ---------- Motion layer (from the portfolio) ---------- */
  function motion() {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }), { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });
    $$(".reveal").forEach((el) => io.observe(el));

    const navWrap = $(".nav-wrap"), progress = $(".progress");
    let lastY = scrollY;
    addEventListener("scroll", () => requestAnimationFrame(() => {
      const y = scrollY, max = document.documentElement.scrollHeight - innerHeight;
      if (progress) progress.style.setProperty("--p", max > 0 ? y / max : 0);
      if (navWrap) { navWrap.classList.toggle("scrolled", y > 20); navWrap.classList.toggle("hide", y > lastY && y > 400); }
      lastY = y;
    }), { passive: true });

    if (reduceMotion) return;
    if (finePointer) {
      const spot = $(".spotlight");
      if (spot) addEventListener("pointermove", (e) => {
        spot.style.setProperty("--sx", e.clientX + "px");
        spot.style.setProperty("--sy", e.clientY + "px");
      }, { passive: true });
    }
    document.addEventListener("pointermove", (e) => {
      const el = e.target.closest?.(".feature, .panel, .board, .donut-card, .alloc");
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", e.clientX - r.left + "px");
      el.style.setProperty("--my", e.clientY - r.top + "px");
    }, { passive: true });

    if (!finePointer) return;
    $$(".tilt").forEach((el) => {
      el.addEventListener("pointerenter", () => el.classList.add("tilting"));
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--ry", ((e.clientX - r.left) / r.width - 0.5) * 6 + "deg");
        el.style.setProperty("--rx", (0.5 - (e.clientY - r.top) / r.height) * 6 + "deg");
      });
      el.addEventListener("pointerleave", () => { el.classList.remove("tilting"); el.style.setProperty("--rx", "0deg"); el.style.setProperty("--ry", "0deg"); });
    });
    $$(".magnetic").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--tx", (e.clientX - r.left - r.width / 2) * 0.25 + "px");
        el.style.setProperty("--ty", (e.clientY - r.top - r.height / 2) * 0.25 + "px");
      });
      el.addEventListener("pointerleave", () => { el.style.setProperty("--tx", "0px"); el.style.setProperty("--ty", "0px"); });
    });
    const blobs = $$(".blob");
    addEventListener("pointermove", (e) => {
      const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
      blobs.forEach((b, i) => (b.style.translate = `${x * (i + 1) * 18}px ${y * (i + 1) * 18}px`));
    }, { passive: true });
  }

  function leaderboardRows(leaders, me) {
    if (!leaders.length) return `<tr><td colspan="5" class="empty">No miners yet. Be the first.</td></tr>`;
    return leaders.map((l) => `
      <tr class="${l.rank <= 3 ? "top" : ""} ${me && l.username === me ? "me" : ""}">
        <td class="rank">#${String(l.rank).padStart(2, "0")}</td>
        <td><span class="who"><span class="pulse ${l.mining ? "" : "off"}"></span>${esc(l.username)}</span></td>
        <td class="num hide-sm">Lv ${l.rigLevel}</td>
        <td class="num hide-sm">${l.referrals}</td>
        <td class="num"><b>${fmt(l.balance, 0)}</b> <span class="accent">WIZ</span></td>
      </tr>`).join("");
  }

  const yr = $("#year"); if (yr) yr.textContent = new Date().getFullYear();
  document.addEventListener("DOMContentLoaded", motion);

  return { $, $$, api, fmt, compact, esc, toast, countUp, leaderboardRows, reduceMotion };
})();
