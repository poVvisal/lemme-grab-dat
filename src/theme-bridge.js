(() => {
  "use strict";

  const THEME_KEY = "tmd_theme";
  const api = globalThis.browser ?? globalThis.chrome;
  const root = document.documentElement;

  const isValidTheme = (value) => value === "light" || value === "dark";
  const getSystemTheme = () =>
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";

  const applyTheme = (theme) => {
    const resolved = isValidTheme(theme) ? theme : getSystemTheme();
    if (root.dataset.tmdTheme !== resolved) {
      root.dataset.tmdTheme = resolved;
    }
    window.dispatchEvent(new CustomEvent("tmd:theme-changed", { detail: { theme: resolved } }));
  };

  // Apply system preference immediately before async storage resolves.
  if (!isValidTheme(root.dataset.tmdTheme)) {
    applyTheme(getSystemTheme());
  }

  const readStoredTheme = async () => {
    try {
      const data = await api?.storage?.local?.get(THEME_KEY);
      if (isValidTheme(data?.[THEME_KEY])) {
        applyTheme(data[THEME_KEY]);
      }
    } catch {
      // Ignore storage access errors.
    }
  };

  readStoredTheme();

  api?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes?.[THEME_KEY]) return;
    const next = changes[THEME_KEY].newValue;
    applyTheme(isValidTheme(next) ? next : getSystemTheme());
  });

  window.addEventListener("tmd:set-theme", (event) => {
    const next = event?.detail?.theme;
    if (!isValidTheme(next)) return;
    applyTheme(next);
    try {
      api?.storage?.local?.set({ [THEME_KEY]: next })?.catch?.(() => {});
    } catch {
      // Ignore storage errors.
    }
  });

  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", async () => {
    try {
      const data = await api?.storage?.local?.get(THEME_KEY);
      if (!isValidTheme(data?.[THEME_KEY])) {
        applyTheme(getSystemTheme());
      }
    } catch {
      // Ignore storage errors.
    }
  });
})();
