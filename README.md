# lemme-grab-dat

Manifest V3 browser extension for **Chrome**, **Edge**, and **Firefox (140+)** to download restricted and unrestricted media on **Telegram WebK (`web.telegram.org/k/`)**.

Grab the latest `.zip` / `.xpi` from **[Releases](https://github.com/poVvisal/lemme-grab-dat/releases/latest)** — no userscript manager required.

- **Media Viewer** — download photos, videos, stories, and pinned audio straight from the viewer.
- **Context Menu** — right-click restricted media bubbles (including album items) and click **Download**.
- **Batch `D/L`** — select multiple messages and queue all media into one floating progress card.

> Works on **`web.telegram.org/k/`** only (use the popup button to switch from `/a/`). Disable any old Telegram downloader userscript first.

<details>
<summary><strong>Install</strong></summary>

**Chrome / Edge (v111+)**
1. Download and extract the Chrome `.zip` from [Releases](https://github.com/poVvisal/lemme-grab-dat/releases/latest) (or run `npm run build` → `dist/chrome`).
2. Open `chrome://extensions` or `edge://extensions`, enable **Developer mode**, and click **Load unpacked**.

**Firefox (140+) / Zen / LibreWolf / Floorp**
- *Temporary*: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `manifest.json`.
- *Permanent unsigned* (Dev Edition / Nightly / Zen / LibreWolf): set `xpinstall.signatures.required` to `false` in `about:config`, then `about:addons` → gear icon → **Install Add-on From File…** → select the `.xpi`.
- If the download button doesn't appear, right-click the toolbar icon → **Always Allow on `web.telegram.org`** and reload.

</details>

<details>
<summary><strong>Build from Source</strong></summary>

Requires **Node.js 18+** (zero dependencies, no `npm install`).

```bash
npm run build   # unpacked dist/chrome/ and dist/firefox/
npm run pack    # unpacked + .zip and .xpi archives in dist/
npm run clean   # remove dist/
```

</details>

---

GPLv3 — [LICENSE](LICENSE). 