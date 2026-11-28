(() => {
  "use strict";

  const WEBK = "https://web.telegram.org/k/";
  const KEY = "tmd_popup_theme";
  const api = globalThis.browser ?? globalThis.chrome;
  const root = document.documentElement;

  const setTheme = (t) => {
    root.dataset.theme = t;
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      const next = t === "dark" ? "light" : "dark";
      btn.textContent = next;
      btn.setAttribute("aria-label", `Switch to ${next} mode`);
    }
  };

  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch {}
  const initial = saved === "light" || saved === "dark"
    ? saved
    : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  root.dataset.theme = initial;

  const getMode = (raw) => {
    try {
      const { protocol, hostname: h, pathname: p } = new URL(raw);
      if (protocol !== "https:" && protocol !== "http:") return "other";
      if (h === "webk.telegram.org" || (h === "web.telegram.org" && (p === "/k" || p.startsWith("/k/")))) return "webk";
      if (h === "web.telegram.org" || h === "webz.telegram.org") return "switch";
    } catch {}
    return "other";
  };

  document.addEventListener("DOMContentLoaded", async () => {
    setTheme(root.dataset.theme);
    document.getElementById("theme-toggle").addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem(KEY, next); } catch {}
      setTheme(next);
    });

    const tab = (await api?.tabs?.query({ active: true, currentWindow: true }).catch(() => []))?.[0];
    const url = tab?.url || "";
    const mode = getMode(url);

    const status = document.getElementById("status");
    const btn = document.getElementById("action-btn");
    const ui = {
      webk:   ["active",  "Active \u00b7 WebK", "New WebK tab \u2197",    "secondary"],
      switch: ["warn",    "Not WebK",           "Switch to WebK (/k/)",   "primary"],
      other:  ["neutral", "WebK only",          "Open WebK (/k/)",        "primary"],
    }[mode];

    [status.dataset.state, status.textContent, btn.textContent, btn.dataset.variant] = ui;

    btn.addEventListener("click", async () => {
      if (!api?.tabs) return;
      try {
        if (mode === "switch" && typeof tab?.id === "number") {
          const hash = new URL(url).hash;
          await api.tabs.update(tab.id, { url: WEBK + (hash.startsWith("#") ? hash : "") });
        } else {
          await api.tabs.create({ url: WEBK });
        }
      } finally {
        window.close();
      }
    });
  });
})();
