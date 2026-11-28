# lemme-grab-dat

Zero-dependency Manifest V3 browser extension (**Telegram Media Downloader**) for **Chrome**, **Edge**, and **Firefox (140+)** that downloads restricted and unrestricted media on **Telegram WebK (`https://web.telegram.org/k/`)** without Violentmonkey, Tampermonkey, or any userscript manager.

## Supported Site

- **Supported**: **`https://web.telegram.org/k/`** (Telegram WebK)
- **Not supported**: `https://web.telegram.org/` (root) or `https://web.telegram.org/a/` (Telegram WebA)

If Telegram opens on `/a/` or root `/`, click the extension icon in your toolbar and use **Switch to WebK (/k/)** to redirect while preserving your active chat `#hash`.

## Features

- **Media Viewer Downloads**: Open photos, videos, stories, or pinned audio and click either the top-right viewer download button or the bottom video player download button.
- **Bubble Context Menu ("Download")**: Right-click any photo, video, voice note, audio, or document bubble in restricted chats (including individual items inside multi-media albums) and click **Download**. Automatically stays hidden when Telegram's native Download option is already available.
- **Batch Selection ("D/L")**: Select multiple messages in WebK and click **D/L** in the selection toolbar to queue all selected media items directly into your downloads folder (text-only messages are skipped cleanly).
- **Unified Progress Panel**: Tracks viewer, context menu, and batch downloads in one draggable floating Downloads card with up to 2 concurrent downloads, live speed/progress readouts, and per-task Cancel / Retry controls (remembers position across reloads; double-click header to reset).
- **Extension Popup Card**: Click the toolbar icon anytime for quick instructions, light/dark theme toggle, live WebK tab status, and a 1-click **`/a/` → `/k/`** switch button.
- **Minimal Permissions & Footprint**: Requests only `activeTab` (solely to read the active tab URL when clicked and redirect `/a/` → `/k/`), with **zero `host_permissions`**, **zero background service worker**, `data_collection_permissions: ["none"]` on Firefox, and native CSP-safe injection.

## Build from Source

Requires **Node.js 18+**. There are **no external dependencies** (`npm install` is not needed).

```bash
# Build unpacked extensions into dist/chrome/ and dist/firefox/
npm run build

# Build a single browser target
npm run build:chrome
npm run build:firefox

# Build unpacked extensions + package .zip (Chrome/Edge) and .xpi (Firefox) into dist/
npm run pack

# Remove dist/
npm run clean
```

## Installation

> **Important:** If you previously ran a Telegram downloader userscript through Violentmonkey or Tampermonkey, disable or remove it first so the two do not overlap on Telegram Web.

You can either download prebuilt `.zip` / `.xpi` files from **GitHub Releases** or build locally with `npm run build` / `npm run pack`.

### Google Chrome & Microsoft Edge (v111+)

1. Run `npm run build` (or extract the Chrome `.zip` from Releases).
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the `dist/chrome` folder (or extracted folder).
5. Open or reload **`https://web.telegram.org/k/`**.

### Firefox (140+) & Gecko Browsers (Zen, LibreWolf, Floorp, Developer Edition)

#### Temporary Load (Any Firefox)
1. Run `npm run build`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `dist/firefox/manifest.json`.
4. Open or reload **`https://web.telegram.org/k/`**.

#### Permanent Unsigned Install (Firefox Developer Edition / Nightly / LibreWolf / Zen)
1. Open `about:config` and set `xpinstall.signatures.required` to `false`.
2. Run `npm run pack` (or download the `.xpi` from Releases).
3. Open `about:addons`, click the gear icon → **Install Add-on From File…**, and select `dist/lemme-grab-dat-v2.01.0-firefox.xpi`.

#### Firefox Notes
- **Site Access (MV3)**: Firefox MV3 may require granting host access once. If the download button doesn't appear, right-click the extension toolbar icon and select **Always Allow on web.telegram.org** (or enable permissions under `about:addons` → **Telegram Media Downloader** → **Permissions**), then reload the tab.
- **File Saving**: Firefox saves downloaded media via its native download manager (honoring Firefox's *Always ask you where to save files* setting).

## Project Structure

```text
lemme-grab-dat/
├── src/                         # Shared cross-browser extension source
│   ├── content.js               # Core downloader, media viewer buttons & progress UI
│   ├── webk-batch.js            # WebK bubble context menu & batch selection ("D/L")
│   ├── popup.html               # Toolbar popup UI
│   ├── popup.js                 # Cross-browser popup logic (browser ?? chrome)
│   ├── styles.css               # Unified floating panel & button styles
│   └── icons/                   # Extension icons (16, 48, 128px)
├── manifests/
│   ├── base.json                # Shared Manifest V3 configuration
│   ├── chrome.json              # Chromium overrides (minimum_chrome_version)
│   └── firefox.json             # Firefox/Gecko overrides (browser_specific_settings)
├── scripts/
│   └── build.mjs                # Zero-dependency builder & .zip/.xpi packager
├── .github/workflows/
│   └── release.yml              # CI build verification & tag-triggered releases
├── dist/                        # Generated builds & archives (gitignored)
├── package.json
├── LICENSE
└── README.md
```

## Releases

Pushing a version tag (e.g., `git tag v2.01.0 && git push origin v2.01.0`) triggers the GitHub Actions workflow in `.github/workflows/release.yml`, which builds, verifies, and attaches both the Chrome `.zip` and Firefox `.xpi` packages to a GitHub Release automatically.

## License & Credits

Licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE).

Core downloader ported from [`Neet-Nestor/Telegram-Media-Downloader`](https://github.com/Neet-Nestor/Telegram-Media-Downloader) (GPLv3).
