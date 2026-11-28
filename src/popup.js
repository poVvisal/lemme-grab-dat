(() => {
  "use strict";

  const WEBK = "https://web.telegram.org/k/";
  const LOCAL_KEY = "tmd_popup_theme";
  const STORAGE_KEY = "tmd_theme";
  const api = globalThis.browser ?? globalThis.chrome;
  const root = document.documentElement;

  const isValidTheme = (t) => t === "light" || t === "dark";

  const setTheme = (t) => {
    const resolved = isValidTheme(t) ? t : "light";
    root.dataset.theme = resolved;
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      const next = resolved === "dark" ? "light" : "dark";
      btn.textContent = next;
      btn.setAttribute("aria-label", `Switch to ${next} mode`);
    }
  };

  let saved = null;
  try { saved = localStorage.getItem(LOCAL_KEY); } catch {}
  const initial = isValidTheme(saved)
    ? saved
    : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  root.dataset.theme = initial;

  const persistTheme = (theme) => {
    try { localStorage.setItem(LOCAL_KEY, theme); } catch {}
    try { api?.storage?.local?.set({ [STORAGE_KEY]: theme })?.catch?.(() => {}); } catch {}
  };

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

    // Sync with shared extension storage (keeps popup & Telegram tab identical).
    try {
      const stored = await api?.storage?.local?.get(STORAGE_KEY);
      if (isValidTheme(stored?.[STORAGE_KEY])) {
        if (stored[STORAGE_KEY] !== root.dataset.theme) {
          try { localStorage.setItem(LOCAL_KEY, stored[STORAGE_KEY]); } catch {}
          setTheme(stored[STORAGE_KEY]);
        }
      } else if (isValidTheme(saved)) {
        // Migrate existing popup preference into shared extension storage.
        api?.storage?.local?.set({ [STORAGE_KEY]: saved })?.catch?.(() => {});
      }
    } catch {}

    api?.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes?.[STORAGE_KEY]) return;
      const next = changes[STORAGE_KEY].newValue;
      if (isValidTheme(next)) {
        try { localStorage.setItem(LOCAL_KEY, next); } catch {}
        setTheme(next);
      }
    });

    document.getElementById("theme-toggle").addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      setTheme(next);
      persistTheme(next);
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
