/* $WIZ — log in / create account */
(() => {
  const { $, $$, api } = WIZ;
  const tabs = $(".tabs"), form = $("#auth-form"), err = $("#form-error"), submit = $("#submit");
  const params = new URLSearchParams(location.search);
  const ref = (params.get("ref") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);

  api("/api/me").then(() => location.replace("/app")).catch(() => {});

  const COPY = {
    login: { title: "Welcome back, miner.", sub: "Log in to check on your rig.", btn: "Log in", ac: "current-password" },
    signup: { title: "Claim your rig.", sub: "Free account, 100 $WIZ to start.", btn: "Create account", ac: "new-password" },
  };
  let mode = "login";
  function setMode(m) {
    mode = m;
    tabs.dataset.mode = m;
    $$("[data-tab]").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === m));
    $("#ref-field").classList.toggle("hidden", m !== "signup");
    $("#auth-title").textContent = COPY[m].title;
    $("#auth-sub").textContent = COPY[m].sub;
    submit.firstChild.textContent = COPY[m].btn + " ";
    $("#password").setAttribute("autocomplete", COPY[m].ac);
    err.textContent = "";
  }
  $$("[data-tab]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.tab)));
  if (ref) $("#ref").value = ref;
  if (location.hash === "#signup" || ref) setMode("signup");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    const username = $("#username").value.trim(), password = $("#password").value;
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) { err.textContent = "Username must be 3–20 letters, numbers or _."; return; }
    if (password.length < 8) { err.textContent = "Password must be at least 8 characters."; return; }
    submit.disabled = true;
    try {
      const body = { username, password };
      if (mode === "signup") body.ref = $("#ref").value.trim();
      await api(mode === "signup" ? "/api/signup" : "/api/login", body);
      location.replace("/app");
    } catch (ex) {
      err.textContent = ex.message;
      submit.disabled = false;
    }
  });
})();
