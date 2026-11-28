/**
 * Telegram Media Downloader v2.01 (Standalone MV3 Extension)
 * Based on Neet-Nestor/Telegram-Media-Downloader v2.01 by Nestor Qin
 * https://github.com/Neet-Nestor/Telegram-Media-Downloader
 * License: GNU GPLv3
 */

(function () {
  "use strict";

  const INIT_GUARD = Symbol.for("tel-downloader:initialized");
  if (window[INIT_GUARD]) return;
  window[INIT_GUARD] = true;

  const MESSAGES = {
    downloads: "Downloads", downloadsCount: "Downloads ({count})", mediaDownloads: "Media downloads",
    download: "Download", loadingMedia: "Media is loading", hide: "Hide", show: "Show", clear: "Clear",
    statusActive: "Active \u00b7 {count}", statusIdle: "Done \u00b7 {count}", statusFailed: "Failed \u00b7 {count}",
    dismiss: "Dismiss download", progress: "Download progress", cancel: "Cancel", retry: "Retry",
    preparing: "Preparing", queued: "Queued", downloading: "Downloading", saving: "Saving",
    completed: "Completed", handedOff: "Saved", failed: "Failed", cancelled: "Cancelled",
    rate: "{speed}/s", video: "video", audio: "audio", image: "image", unknownType: "an unknown file type",
    errorHttp: "Download request failed (HTTP {status})",
    errorMime: "Expected {kind}, received {mime}",
    errorRangeMissing: "Missing or invalid Content-Range",
    errorRangeInconsistent: "Inconsistent media range; download stopped to avoid a corrupt file",
    errorRangeUnsupported: "Server stopped supporting partial downloads",
    errorLength: "Invalid Content-Length", errorEmpty: "Empty media response",
    errorTooLarge: "Media response exceeds the expected size",
    errorIncomplete: "Incomplete media response; received byte count does not match",
    errorTimeout: "No data received for 30 seconds. Please retry.",
    errorUnexpected: "Download failed: {message}",
  };
  const t = (key, params = {}) =>
    (MESSAGES[key] ?? key).replace(
      /\{(\w+)\}/g, (placeholder, name) => Object.hasOwn(params, name) ? String(params[name]) : placeholder
    );
  const integerFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
  const decimalFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const downloadError = (key, params = {}, name = "Error") => {
    const diagnostic = { ...params };
    if (key === "errorMime") {
      diagnostic.kind = t(params.kind);
      diagnostic.mime ||= t("unknownType");
    }
    return Object.assign(new Error(t(key, diagnostic)), { name, translationKey: key, params });
  };
  const formatDownloadError = (error) => {
    if (!error) return "";
    if (!error.translationKey) return t("errorUnexpected", { message: error.message || String(error) });
    const params = { ...error.params };
    if (error.translationKey === "errorMime") {
      params.kind = t(params.kind);
      params.mime ||= t("unknownType");
    }
    return t(error.translationKey, params);
  };
  const localizeDownloadButton = (button, loading = false) => {
    const label = t(loading ? "loadingMedia" : "download");
    if (button.title !== label) button.title = label;
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
  };
  const logger = {
    info: (message, fileName = null) => {
      console.log(
        `[Tel Download] ${fileName ? `${fileName}: ` : ""}${message}`
      );
    },
    error: (message, fileName = null) => {
      console.error(
        `[Tel Download] ${fileName ? `${fileName}: ` : ""}${message}`
      );
    },
  };
  // WebK's icon font code points change between releases. Only learn the
  // download glyph from native buttons in this page, never from our own buttons.
  const WEB_K_DOWNLOAD_BUTTON_SELECTOR = [
    "button.quality-download-options-button-menu",
    "button.tgico-download",
    'button[aria-label="Download"]',
    'button[title="Download"]',
  ].join(", ");
  const getWebKDownloadButtons = (container) =>
    Array.from(container.querySelectorAll(WEB_K_DOWNLOAD_BUTTON_SELECTOR)).filter(
      (button) =>
        !button.matches(".tel-download, ._tel_download_button_pinned_container, .tel-webk-batch-dl, .tel-webk-bubble-download")
    );
  const isUsableDownloadButton = (button) => {
    if (button.disabled || button.getAttribute("aria-disabled") === "true" ||
        button.hidden || button.classList.contains("hide") || button.closest("[inert]")) {
      return false;
    }
    const style = getComputedStyle(button);
    return style.visibility !== "hidden" && style.visibility !== "collapse" &&
      button.getClientRects().length > 0;
  };
  let webKDownloadGlyph = "";
  const createWebKDownloadIcon = (buttonIcon = false) =>
    `<span class="tgico tel-download-icon${buttonIcon ? " button-icon" : ""}" aria-hidden="true">${
      webKDownloadGlyph ||
      '<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: middle" aria-hidden="true" focusable="false"><path d="M12 3v12m-5-5 5 5 5-5M5 16v4h14v-4"/></svg>'
    }</span>`;
  const refreshWebKDownloadIcon = () => {
    for (const button of getWebKDownloadButtons(document)) {
      const glyph = button.querySelector(":scope > .tgico")?.textContent.trim();
      // Ignore labels or menu contents; the icon must be one private-use glyph.
      if (!glyph || !/^[\uE000-\uF8FF]$/.test(glyph)) continue;
      if (glyph !== webKDownloadGlyph) {
        // Keep this in memory only: a new page load may use a different font.
        webKDownloadGlyph = glyph;
        document.querySelectorAll(".tel-download-icon").forEach((icon) => {
          icon.textContent = glyph;
        });
      }
      return;
    }
  };
  const contentRangeRegex = /^bytes (\d+)-(\d+)\/(\d+)$/;
  const REFRESH_DELAY = 2000;
  const DOWNLOAD_CHUNK_SIZE = 4 * 1024 * 1024;
  const fetchMediaPart = async (url, offset, total, kind, options = {}) => {
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal.reason);
    let timer;
    let reader;
    const resetTimeout = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(
        downloadError("errorTimeout", {}, "TimeoutError")
      ), 30000);
    };
    const checkAborted = () => {
      if (controller.signal.aborted) throw controller.signal.reason;
    };
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    resetTimeout();
    try {
      checkAborted();
      const res = await fetch(url, {
        headers: { Range: `bytes=${offset}-${offset + DOWNLOAD_CHUNK_SIZE - 1}` },
        signal: controller.signal,
      });
      if (res.status !== 200 && res.status !== 206) {
        throw downloadError("errorHttp", { status: res.status });
      }
      const mime = res.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
      if (!mime?.startsWith(`${kind}/`)) {
        throw downloadError("errorMime", { kind, mime });
      }
      let expectedSize;
      let totalSize;
      const hintTotal =
        typeof options.expectedTotal === "number" && Number.isFinite(options.expectedTotal) && options.expectedTotal > 0
          ? options.expectedTotal
          : null;
      if (res.status === 206) {
        const match = res.headers.get("Content-Range")?.match(contentRangeRegex);
        if (!match) throw downloadError("errorRangeMissing");
        const [start, end, size] = match.slice(1).map(Number);
        if (![start, end, size].every(Number.isSafeInteger) ||
            start !== offset || end < start || size <= end ||
            (total !== null && total !== size)) {
          throw downloadError("errorRangeInconsistent");
        }
        expectedSize = end - start + 1;
        totalSize = size;
      } else {
        if (offset !== 0) throw downloadError("errorRangeUnsupported");
        const length = res.headers.get("Content-Length");
        if (length !== null && !res.headers.has("Content-Encoding")) {
          if (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length))) {
            throw downloadError("errorLength");
          }
          expectedSize = Number(length);
          totalSize = expectedSize;
        }
      }
      if (!res.body) throw downloadError("errorEmpty");
      reader = res.body.getReader();
      controller.signal.addEventListener("abort", () => {
        reader.cancel().catch(() => {});
      }, { once: true });
      const chunks = [];
      let received = 0;
      const progressTotal = totalSize ?? hintTotal;
      options.onProgress?.(offset, progressTotal);
      while (true) {
        checkAborted();
        const { value, done } = await reader.read();
        checkAborted();
        if (done) break;
        received += value.byteLength;
        if (expectedSize !== undefined && received > expectedSize) {
          throw downloadError("errorTooLarge");
        }
        // Wait for disk writes before reading more data, so slow disks do not
        // cause an unbounded queue of writes or large in-memory responses.
        clearTimeout(timer);
        if (options.write) await options.write(value);
        else chunks.push(value);
        checkAborted();
        resetTimeout();
        const liveTotal = progressTotal !== null ? Math.max(progressTotal, offset + received) : null;
        options.onProgress?.(offset + received, liveTotal);
      }
      if (!received || (expectedSize !== undefined && received !== expectedSize)) {
        throw downloadError("errorIncomplete");
      }
      return {
        blob: options.write ? null : new Blob(chunks, { type: mime }),
        mime, totalSize: totalSize ?? received, nextOffset: offset + received,
      };
    } catch (error) {
      controller.abort(error);
      throw controller.signal.reason || error;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      if (reader) {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
  };
  const hashCode = (s) => {
    let h = 0;
    const l = s.length;
    let i = 0;
    if (l > 0) {
      while (i < l) {
        h = ((h << 5) - h + s.charCodeAt(i++)) | 0;
      }
    }
    return h >>> 0;
  };
  const sanitizeFileName = (name) =>
    String(name || "").trim().replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "_");

  const getMediaMetadata = (url) => {
    try {
      return JSON.parse(decodeURIComponent(url.split("/").pop()));
    } catch {
      return {};
    }
  };
  const getDownloadFileName = (url, mime, kind) => {
    const extensions = {
      "video/mp4": ["mp4", "m4v"], "video/webm": ["webm"],
      "video/quicktime": ["mov"], "video/x-matroska": ["mkv"],
      "audio/ogg": ["ogg", "oga", "opus"], "audio/mpeg": ["mp3"],
      "audio/mp4": ["m4a"], "audio/webm": ["webm"], "audio/aac": ["aac"],
      "audio/wav": ["wav"], "audio/x-wav": ["wav"],
      "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"],
      "image/webp": ["webp"], "image/gif": ["gif"], "image/avif": ["avif"],
      "image/heic": ["heic"], "image/bmp": ["bmp"], "image/svg+xml": ["svg"],
    };
    const metadata = getMediaMetadata(url);
    let name = typeof metadata?.fileName === "string" ? metadata.fileName : "";
    if (!name) {
      try {
        const basename = decodeURIComponent(new URL(url, location.href).pathname.split("/").pop());
        if (/\.[a-z0-9]{2,5}$/i.test(basename)) name = basename;
      } catch {
        // Some blob URLs do not carry a filename.
      }
    }
    name = (name || hashCode(url).toString(36)).replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "_");
    const allowed = extensions[mime?.toLowerCase()] || (mime ? null :
      (kind === "video" ? ["mp4"] : kind === "audio" ? ["ogg"] : ["jpg"]));
    const dot = name.lastIndexOf(".");
    if (!allowed) return dot > 0 ? name : name + ".bin";
    if (dot > 0 && allowed.includes(name.slice(dot + 1).toLowerCase())) return name;
    return (dot > 0 ? name.slice(0, dot) : name) + "." + allowed[0];
  };

  // Stagger rapid anchor downloads (~250ms apart) so Chromium does not suppress
  // back-to-back multi-file saves during batch mode.
  const SAVE_CLICK_INTERVAL_MS = 250;
  const saveBlobQueue = [];
  let saveBlobTimer = null;
  let lastSaveClickAt = 0;

  const flushSaveBlobQueue = () => {
    if (!saveBlobQueue.length) {
      saveBlobTimer = null;
      return;
    }
    const now = Date.now();
    const wait = Math.max(0, SAVE_CLICK_INTERVAL_MS - (now - lastSaveClickAt));
    if (wait > 0) {
      saveBlobTimer = setTimeout(flushSaveBlobQueue, wait);
      return;
    }
    saveBlobTimer = null;
    const { blob, fileName, resolve, reject } = saveBlobQueue.shift();
    lastSaveClickAt = Date.now();
    try {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // Let the browser consume the URL before releasing it.
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      resolve();
    } catch (error) {
      reject(error);
    }
    if (saveBlobQueue.length) {
      saveBlobTimer = setTimeout(flushSaveBlobQueue, SAVE_CLICK_INTERVAL_MS);
    }
  };

  const saveMediaBlob = (blob, fileName) => new Promise((resolve, reject) => {
    saveBlobQueue.push({ blob, fileName, resolve, reject });
    if (saveBlobTimer === null) {
      flushSaveBlobQueue();
    }
  });

  const downloadTasks = new Map();
  const activeDownloads = new Map();
  const downloadQueue = [];
  const MAX_CONCURRENT_DOWNLOADS = 2;
  let runningDownloads = 0;

  const formatBytes = (bytes) => {
    const units = ["B", "KB", "MB", "GB", "TB"];
    const index = Math.min(Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)), units.length - 1);
    return `${(index ? decimalFormat : integerFormat).format(bytes / (1024 ** index))} ${units[index]}`;
  };
  const PANEL_POS_STORAGE_KEY = "tel-media-downloader-panel-pos";
  const PANEL_DRAG_MARGIN = 8;

  const loadSavedPanelPosition = () => {
    try {
      const raw = localStorage.getItem(PANEL_POS_STORAGE_KEY);
      if (!raw) return null;
      const pos = JSON.parse(raw);
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        return { x: pos.x, y: pos.y };
      }
    } catch {
      // Ignore storage access or malformed value errors.
    }
    return null;
  };
  let savedPanelPos = loadSavedPanelPosition();
  let panelPositionRaf = null;
  let panelDragState = null;

  const clearPanelPositionStyles = (targetPanel) => {
    if (!targetPanel) return;
    targetPanel.style.left = "";
    targetPanel.style.top = "";
    targetPanel.style.right = "";
    targetPanel.style.bottom = "";
  };
  const clampPanelPosition = (targetPanel, x, y) => {
    const maxX = Math.max(PANEL_DRAG_MARGIN, window.innerWidth - targetPanel.offsetWidth - PANEL_DRAG_MARGIN);
    const maxY = Math.max(PANEL_DRAG_MARGIN, window.innerHeight - targetPanel.offsetHeight - PANEL_DRAG_MARGIN);
    return {
      x: Math.min(Math.max(PANEL_DRAG_MARGIN, x), maxX),
      y: Math.min(Math.max(PANEL_DRAG_MARGIN, y), maxY),
    };
  };
  const setPanelPosition = (targetPanel, x, y) => {
    const clamped = clampPanelPosition(targetPanel, x, y);
    targetPanel.style.left = `${clamped.x}px`;
    targetPanel.style.top = `${clamped.y}px`;
    targetPanel.style.right = "auto";
    targetPanel.style.bottom = "auto";
    return clamped;
  };
  const savePanelPosition = (x, y) => {
    const pos = { x: Math.round(x), y: Math.round(y) };
    savedPanelPos = pos;
    try {
      localStorage.setItem(PANEL_POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {
      // Ignore storage quota or security errors.
    }
  };
  const resetPanelPosition = () => {
    savedPanelPos = null;
    if (panelPositionRaf !== null) {
      cancelAnimationFrame(panelPositionRaf);
      panelPositionRaf = null;
    }
    clearPanelPositionStyles(document.getElementById("tel-downloader-progress-bar-container"));
    try {
      localStorage.removeItem(PANEL_POS_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  };
  const applySavedPanelPosition = () => {
    if (panelDragState) return;
    const targetPanel = document.getElementById("tel-downloader-progress-bar-container");
    if (!targetPanel) return;
    if (!savedPanelPos) {
      if (panelPositionRaf !== null) {
        cancelAnimationFrame(panelPositionRaf);
        panelPositionRaf = null;
      }
      clearPanelPositionStyles(targetPanel);
      return;
    }
    if (targetPanel.hidden) return;
    const applyNow = () => {
      if (panelDragState || targetPanel.hidden || !savedPanelPos) return;
      setPanelPosition(targetPanel, savedPanelPos.x, savedPanelPos.y);
    };
    if (targetPanel.offsetWidth > 0 && targetPanel.offsetHeight > 0) {
      applyNow();
    }
    if (panelPositionRaf !== null) {
      cancelAnimationFrame(panelPositionRaf);
    }
    panelPositionRaf = requestAnimationFrame(() => {
      panelPositionRaf = null;
      applyNow();
    });
  };

  const updateTaskPanel = () => {
    const panel = document.getElementById("tel-downloader-progress-bar-container");
    if (!panel) return;
    const taskCards = panel.querySelectorAll(".tel-task");
    panel.hidden = taskCards.length === 0;
    const statusEl = panel.querySelector(".tel-panel-status");
    const clearBtn = panel.querySelector(".tel-panel-clear");
    let finishedCount = 0;
    let failedCount = 0;
    for (const task of downloadTasks.values()) {
      if (!document.getElementById("tel-downloader-progress-" + task.id)) continue;
      if (task.finished) finishedCount++;
      if (task.state === "failed") failedCount++;
    }
    if (statusEl) {
      if (activeDownloads.size > 0) {
        statusEl.dataset.state = "active";
        statusEl.textContent = t("statusActive", { count: integerFormat.format(activeDownloads.size) });
      } else if (failedCount > 0) {
        statusEl.dataset.state = "error";
        statusEl.textContent = t("statusFailed", { count: integerFormat.format(failedCount) });
      } else {
        statusEl.dataset.state = "neutral";
        statusEl.textContent = t("statusIdle", { count: integerFormat.format(taskCards.length) });
      }
    }
    if (clearBtn) {
      clearBtn.hidden = finishedCount === 0;
    }
    const titleEl = panel.querySelector(".tel-panel-title");
    if (titleEl) {
      titleEl.textContent = t("downloads");
    }
    if (!panel.hidden) {
      applySavedPanelPosition();
    }
  };
  const clearFinishedTasks = () => {
    for (const task of Array.from(downloadTasks.values())) {
      if (task.finished) {
        document.getElementById("tel-downloader-progress-" + task.id)?.remove();
        downloadTasks.delete(task.id);
      }
    }
    updateTaskPanel();
  };
  const dismissTask = (task) => {
    document.getElementById("tel-downloader-progress-" + task.id)?.remove();
    if (task.finished) downloadTasks.delete(task.id);
    updateTaskPanel();
  };
  const trimFinishedTasks = () => {
    // Retain a small history without retaining media buffers.
    for (const previous of downloadTasks.values()) {
      if (downloadTasks.size < 20) break;
      if (previous.finished) dismissTask(previous);
    }
  };
  const showTask = (task) => {
    const panel = document.getElementById("tel-downloader-progress-bar-container");
    const list = panel.querySelector(".tel-task-list");
    list.hidden = false;
    const toggle = panel.querySelector(".tel-panel-toggle");
    toggle.textContent = t("hide");
    toggle.setAttribute("aria-expanded", "true");
    let card = document.getElementById("tel-downloader-progress-" + task.id);
    if (!card) {
      card = document.createElement("div");
      card.id = "tel-downloader-progress-" + task.id;
      card.className = "tel-task";
      card.tabIndex = -1;
      card.innerHTML = `
        <div class="tel-task-heading"><p class="filename" dir="auto"></p><button type="button" data-action="dismiss">&times;</button></div>
        <span class="tel-task-state" role="status" aria-live="polite"></span>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div></div></div>
        <div class="tel-task-meta"><span class="tel-task-progress-label"></span><span class="tel-task-details"></span></div>
        <p class="tel-task-error"></p>
        <div class="tel-task-actions"><button type="button" data-action="cancel"></button><button type="button" data-action="retry" hidden></button></div>`;
      card.querySelector('[data-action="dismiss"]').onclick = () => dismissTask(task);
      card.querySelector('[data-action="cancel"]').onclick = () => {
        if (task.finished || task.state === "saving") return;
        task.controller.abort(new DOMException("Download cancelled", "AbortError"));
        if (!task.running) finishTask(task, "cancelled");
      };
      card.querySelector('[data-action="retry"]').onclick = () => {
        dismissTask(task);
        if (typeof task.retry === "function") {
          task.retry();
        } else {
          downloadMedia(task.url, task.kind);
        }
      };
      list.prepend(card);
    }
    renderTask(task);
    return card;
  };
  const renderTask = (task) => {
    const card = document.getElementById("tel-downloader-progress-" + task.id);
    if (!card) return;
    const label = t(task.state);
    card.dataset.state = task.state;
    const title = card.querySelector(".filename");
    title.textContent = task.fileName;
    title.title = task.fileName;
    const state = card.querySelector(".tel-task-state");
    if (state.textContent !== label) state.textContent = label;
    const progress = card.querySelector(".progress");
    progress.setAttribute("aria-label", t("progress"));
    card.querySelector('[data-action="dismiss"]').setAttribute("aria-label", t("dismiss"));
    const isDone = task.state === "completed" || task.state === "handedOff";
    const percent = isDone
      ? 100
      : task.total && task.total > 0
        ? Math.min(100, Math.floor((task.received * 100) / task.total))
        : null;
    progress.classList.toggle("tel-indeterminate", task.state === "downloading" && percent === null);
    if (percent === null) progress.removeAttribute("aria-valuenow");
    else progress.setAttribute("aria-valuenow", percent);
    progress.setAttribute("aria-valuetext", percent !== null ? `${label} ${percent}%` : label);
    progress.querySelector("div").style.width = (percent ?? 0) + "%";
    const progressLabel = card.querySelector(".tel-task-progress-label");
    if (percent !== null && (task.state === "downloading" || task.state === "saving" || isDone)) {
      progressLabel.textContent = `${label} \u00b7 ${integerFormat.format(percent)}%`;
    } else {
      progressLabel.textContent = label;
    }
    const speed = task.received / Math.max((performance.now() - task.startedAt) / 1000, 0.1);
    const sizeText = task.received || task.total !== null
      ? formatBytes(task.received) + (task.total !== null ? ` / ${formatBytes(task.total)}` : "")
      : "";
    card.querySelector(".tel-task-details").textContent =
      sizeText + (task.state === "downloading" && task.received ? ` \u00b7 ${t("rate", { speed: formatBytes(speed) })}` : "");
    const error = card.querySelector(".tel-task-error");
    error.textContent = formatDownloadError(task.error);
    error.hidden = !task.error;
    const cancel = card.querySelector('[data-action="cancel"]');
    cancel.textContent = t("cancel");
    cancel.hidden = task.finished;
    cancel.disabled = task.state === "saving";
    const retry = card.querySelector('[data-action="retry"]');
    retry.textContent = t("retry");
    retry.hidden = !["failed", "cancelled"].includes(task.state);
    const actions = card.querySelector(".tel-task-actions");
    actions.hidden = cancel.hidden && retry.hidden;
    task.renderedAt = performance.now();
    task.renderedBytes = task.received;
    updateTaskPanel();
  };
  const finishTask = (task, state, error) => {
    if (task.finished) return;
    task.finished = true;
    clearTimeout(task.progressTimer);
    task.state = state;
    task.error = error;
    if (activeDownloads.get(task.key) === task) activeDownloads.delete(task.key);
    if (error) logger.error(error, task.fileName);
    renderTask(task);
    if (!document.getElementById("tel-downloader-progress-" + task.id)) downloadTasks.delete(task.id);
    updateTaskPanel();
    task.resolve({ state, fileName: task.fileName, received: task.received });
  };
  const runTask = async (task) => {
    const parts = [];
    let writable;
    const checkCancelled = () => {
      if (task.controller.signal.aborted) throw task.controller.signal.reason;
    };
    const reportProgress = (received, size) => {
      if (task.finished || task.controller.signal.aborted) return;
      if (typeof received === "number" && Number.isFinite(received) && received >= 0) {
        task.received = received;
      }
      if (typeof size === "number" && Number.isFinite(size) && size > 0) {
        task.total = size;
      } else if (size === null && task.total === null) {
        task.total = null;
      }
      if (task.total !== null && task.received > task.total) {
        task.total = task.received;
      }
      if ((!task.renderedBytes && task.received) || performance.now() - task.renderedAt >= 100 ||
          (task.total !== null && task.received >= task.total)) {
        renderTask(task);
      } else if (!task.progressTimer) {
        task.progressTimer = setTimeout(() => {
          task.progressTimer = null;
          if (!task.finished) renderTask(task);
        }, 100);
      }
    };
    const setFileName = (name) => {
      if (task.finished || typeof name !== "string") return;
      const safeName = sanitizeFileName(name);
      if (!safeName || safeName === task.fileName) return;
      task.fileName = safeName;
      renderTask(task);
    };
    try {
      checkCancelled();
      task.state = "preparing";
      renderTask(task);
      if (typeof task.executor === "function") {
        checkCancelled();
        task.state = "downloading";
        task.startedAt = performance.now();
        renderTask(task);
        const result = await task.executor({
          signal: task.controller.signal,
          onProgress: reportProgress,
          setFileName,
        });
        checkCancelled();
        const blob = result instanceof Blob ? result : result?.blob;
        if (!(blob instanceof Blob)) {
          throw downloadError("errorEmpty");
        }
        if (result && !(result instanceof Blob) && typeof result.fileName === "string") {
          setFileName(result.fileName);
        }
        if (blob.size > 0) {
          if (task.received < blob.size) task.received = blob.size;
          if (task.total === null || task.total < blob.size) task.total = blob.size;
        }
        task.state = "saving";
        renderTask(task);
        await saveMediaBlob(blob, task.fileName);
        finishTask(task, "handedOff");
        return;
      }
      if (task.handle) writable = await task.handle.createWritable();
      checkCancelled();
      task.state = "downloading";
      task.startedAt = performance.now();
      renderTask(task);
      let offset = 0;
      let total = null;
      let mime;
      do {
        const part = await fetchMediaPart(task.url, offset, total, task.kind, {
          signal: task.controller.signal,
          write: writable ? (chunk) => writable.write(chunk) : undefined,
          onProgress: reportProgress,
          expectedTotal: task.total,
        });
        checkCancelled();
        if (!writable) parts.push(part.blob);
        offset = part.nextOffset;
        total = part.totalSize;
        mime = part.mime;
        task.fileName = getDownloadFileName(task.url, mime, task.kind);
        task.received = offset;
        task.total = total;
        renderTask(task);
      } while (offset < total);
      checkCancelled();
      task.state = "saving";
      renderTask(task);
      if (writable) await writable.close();
      else await saveMediaBlob(new Blob(parts, { type: mime }), task.fileName);
      finishTask(task, writable ? "completed" : "handedOff");
    } catch (error) {
      if (writable) {
        try { await writable.abort(); } catch { /* Already closed or errored. */ }
      }
      if (task.controller.signal.aborted || error?.name === "AbortError") finishTask(task, "cancelled");
      else finishTask(task, "failed", error);
    } finally {
      parts.length = 0;
      task.handle = null;
    }
  };
  const pumpDownloads = () => {
    while (runningDownloads < MAX_CONCURRENT_DOWNLOADS && downloadQueue.length) {
      const task = downloadQueue.shift();
      if (task.finished) continue;
      runningDownloads++;
      task.running = true;
      runTask(task).finally(() => {
        task.running = false;
        runningDownloads--;
        pumpDownloads();
      });
    }
  };
  const downloadMedia = (url, kind) => {
    if (typeof url !== "string" || !url) return Promise.resolve();
    const key = `${kind}:${url}`;
    const existing = activeDownloads.get(key);
    if (existing) {
      const card = showTask(existing);
      card.scrollIntoView({ block: "nearest" });
      card.focus({ preventScroll: true });
      return existing.promise;
    }
    trimFinishedTasks();
    const metadata = getMediaMetadata(url);
    const metaSize = Number(metadata?.size);
    const initialTotal = Number.isFinite(metaSize) && metaSize > 0 ? metaSize : null;
    const task = {
      id: Math.random().toString(36).slice(2) + Date.now().toString(36),
      key, url, kind, fileName: getDownloadFileName(url, metadata?.mimeType, kind),
      state: "preparing", received: 0, total: initialTotal, controller: new AbortController(),
      startedAt: performance.now(), renderedAt: 0, renderedBytes: 0, running: false, finished: false,
    };
    task.promise = new Promise((resolve) => { task.resolve = resolve; });
    downloadTasks.set(task.id, task);
    activeDownloads.set(key, task);
    showTask(task);
    const enqueue = (handle) => {
      if (task.finished) return;
      task.handle = handle;
      task.state = "queued";
      renderTask(task);
      downloadQueue.push(task);
      pumpDownloads();
    };
    try {
      if (kind !== "image" && typeof window.showSaveFilePicker === "function" &&
          window.self === window.top) {
        // Keep the picker inside the original click, before queueing or fetching.
        Promise.resolve(window.showSaveFilePicker({ suggestedName: task.fileName }))
          .then(enqueue, (error) => {
            if (error?.name === "AbortError") finishTask(task, "cancelled");
            else finishTask(task, "failed", error);
          });
      } else enqueue(null);
    } catch (error) {
      finishTask(task, "failed", error);
    }
    return task.promise;
  };
  const enqueueCustomTask = ({ key, fileName, initialTotal = null, executor } = {}) => {
    if (typeof executor !== "function") {
      return Promise.resolve({ state: "failed", fileName: sanitizeFileName(fileName), received: 0 });
    }
    const taskKey = typeof key === "string" && key
      ? key
      : `custom:${Math.random().toString(36).slice(2)}:${Date.now().toString(36)}`;
    const existing = activeDownloads.get(taskKey);
    if (existing) {
      const card = showTask(existing);
      card.scrollIntoView({ block: "nearest" });
      card.focus({ preventScroll: true });
      return existing.promise;
    }
    trimFinishedTasks();
    const safeFileName = sanitizeFileName(fileName) || `telegram_${Date.now()}.bin`;
    const validInitialTotal =
      typeof initialTotal === "number" && Number.isFinite(initialTotal) && initialTotal > 0
        ? initialTotal
        : null;
    const task = {
      id: Math.random().toString(36).slice(2) + Date.now().toString(36),
      key: taskKey,
      fileName: safeFileName,
      executor,
      retry: null,
      state: "queued",
      received: 0,
      total: validInitialTotal,
      controller: new AbortController(),
      startedAt: performance.now(),
      renderedAt: 0,
      renderedBytes: 0,
      running: false,
      finished: false,
    };
    task.retry = () =>
      enqueueCustomTask({
        key: taskKey,
        fileName: task.fileName || safeFileName,
        initialTotal: task.total ?? validInitialTotal,
        executor,
      });
    task.promise = new Promise((resolve) => { task.resolve = resolve; });
    downloadTasks.set(task.id, task);
    activeDownloads.set(taskKey, task);
    showTask(task);
    downloadQueue.push(task);
    pumpDownloads();
    return task.promise;
  };
  const tel_download_video = (url) => downloadMedia(url, "video");
  const tel_download_audio = (url) => downloadMedia(url, "audio");
  const tel_download_image = (url) => downloadMedia(url, "image");

  const getMediaSource = (media) =>
    media?.getAttribute("src") ? media.src :
      media?.currentSrc || media?.querySelector("source")?.src;

  const getPinnedMedia = () => {
    const pinned = document.querySelector(".pinned-audio");
    const mid = pinned?.getAttribute("data-mid");
    if (!mid) return null;
    const peer = pinned.getAttribute("data-peer-id");
    const candidates = Array.from(document.querySelectorAll("audio-element")).filter(
      (element) => element.closest(".bubble") && element.getAttribute("data-mid") === mid &&
        (!peer || element.closest("[data-peer-id]")?.getAttribute("data-peer-id") === peer)
    );
    const element = candidates.length === 1 ? candidates[0] :
      candidates.find((candidate) => candidate.audio && !candidate.audio.paused);
    const url = getMediaSource(element?.audio);
    return url ? { url, kind: element.audio.tagName === "AUDIO" ? "audio" : "video" } : null;
  };

  const getActiveWebKMediaAspecter = (viewer) => {
    if (!viewer) return null;
    const direct =
      viewer.querySelector(".media-viewer-mover.active .media-viewer-aspecter") ||
      viewer.querySelector(".media-viewer-mover.is-visible .media-viewer-aspecter") ||
      viewer.querySelector(".media-viewer-aspecter.active");
    if (direct && direct.isConnected) return direct;

    const candidates = Array.from(
      viewer.querySelectorAll(".media-viewer-movers .media-viewer-aspecter, .media-viewer-aspecter")
    );
    if (candidates.length <= 1) return candidates[0] || null;

    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    let best = null;
    let bestScore = Infinity;

    for (const candidate of candidates) {
      const rect = candidate.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const style = getComputedStyle(candidate);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
      const mover = candidate.closest(".media-viewer-mover");
      if (mover) {
        const moverStyle = getComputedStyle(mover);
        if (moverStyle.display === "none" || moverStyle.visibility === "hidden" || moverStyle.opacity === "0") continue;
      }
      const dx = (rect.left + rect.width / 2) - cx;
      const dy = (rect.top + rect.height / 2) - cy;
      const hasMedia = Boolean(candidate.querySelector("video, .ckin__player, img"));
      const score = Math.hypot(dx, dy) - (hasMedia ? 10 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    return best || candidates[0] || null;
  };

  const getWebKImageSource = (mediaAspecter) => {
    if (!mediaAspecter) return "";
    const thumbnailUrl = getMediaSource(mediaAspecter.querySelector("img.thumbnail"));
    if (thumbnailUrl && !thumbnailUrl.startsWith("data:")) return thumbnailUrl;
    let fallbackUrl = thumbnailUrl || "";
    for (const img of mediaAspecter.querySelectorAll("img")) {
      const url = getMediaSource(img);
      if (!url) continue;
      if (!url.startsWith("data:")) return url;
      if (!fallbackUrl) fallbackUrl = url;
    }
    return fallbackUrl;
  };

  const tryWebKMediaViewerFallback = () => {
    const fallback = window[Symbol.for("tel-downloader:webk-fallback")];
    if (typeof fallback?.downloadActiveMediaViewer === "function") {
      return Boolean(fallback.downloadActiveMediaViewer());
    }
    return false;
  };

  const downloadCurrentWebKMedia = () => {
    // The toolbar can outlive its media node. Resolve active media at click time.
    const viewer = document.querySelector(".media-viewer-whole");
    if (!viewer) return;
    const media = getActiveWebKMediaAspecter(viewer);
    const videoEl = media?.querySelector("video");
    const videoUrl = getMediaSource(videoEl);
    if (videoUrl) {
      tel_download_video(videoUrl);
      return;
    }
    const isVideoSlide = Boolean(videoEl || media?.querySelector(".ckin__player"));
    if (isVideoSlide) {
      // Video hasn't populated a direct src yet — fall back to WebK's appDownloadManager
      // instead of mistakenly saving the blurred poster image.
      if (tryWebKMediaViewerFallback()) return;
    }
    const imageUrl = getWebKImageSource(media);
    if (imageUrl && !imageUrl.startsWith("data:")) {
      tel_download_image(imageUrl);
      return;
    }
    if (tryWebKMediaViewerFallback()) return;
    if (imageUrl) tel_download_image(imageUrl);
  };

  logger.info("Initialized");

  const createDownloadButton = (className, iconHTML, onClick) => {
    const button = document.createElement("button");
    button.className = className;
    button.innerHTML = iconHTML;
    button.type = "button";
    localizeDownloadButton(button);
    button.onclick = onClick;
    return button;
  };
  const getWebADownloadButtons = (container) =>
    Array.from(container.querySelectorAll("button")).filter((button) =>
      !button.classList.contains("tel-download") &&
      (button.querySelector(".icon-download") || button.title === "Download" ||
        button.getAttribute("aria-label") === "Download") && isUsableDownloadButton(button)
    );
  const downloadCurrentWebAMedia = () => {
    const media = document.querySelector("#MediaViewer .MediaViewerSlide--active");
    const videoUrl = getMediaSource(media?.querySelector(".VideoPlayer video"));
    const imageUrl = getMediaSource(media?.querySelector(".MediaViewerContent > div > img"));
    if (videoUrl) tel_download_video(videoUrl);
    else if (imageUrl) tel_download_image(imageUrl);
  };

  // WebA owns only media discovery and button placement.
  const refreshWebA = () => {
    const story = document.getElementById("StoryViewer");
    if (story) {
      const header = story.querySelector(".GrsJNw3y") || story.querySelector(".DropdownMenu")?.parentNode;
      if (header && !header.querySelector(".tel-download") && !getWebADownloadButtons(header).length) {
        header.prepend(createDownloadButton(
          "Button TkphaPyQ tiny translucent-white round tel-download",
          '<i class="icon icon-download" aria-hidden="true"></i>',
          () => {
            const current = document.getElementById("StoryViewer");
            const videoUrl = getMediaSource(current?.querySelector("video"));
            const images = current?.querySelectorAll("img.PVZ8TOWS");
            const imageUrl = getMediaSource(images?.[images.length - 1]);
            if (videoUrl) tel_download_video(videoUrl);
            else if (imageUrl) tel_download_image(imageUrl);
          }
        ));
      }
    }
    const media = document.querySelector("#MediaViewer .MediaViewerSlide--active");
    const actions = document.querySelector("#MediaViewer .MediaViewerActions");
    if (!media || !actions) return;
    const video = media.querySelector(".VideoPlayer video");
    const image = media.querySelector(".MediaViewerContent > div > img");
    if (!getMediaSource(video) && !getMediaSource(image)) return;
    const makeButton = () => createDownloadButton(
      "Button smaller translucent-white round tel-download",
      '<i class="icon icon-download" aria-hidden="true"></i>',
      downloadCurrentWebAMedia
    );
    if (getWebADownloadButtons(actions).length) {
      actions.querySelectorAll("button.tel-download").forEach((button) => button.remove());
    } else if (!actions.querySelector("button.tel-download")) {
      actions.prepend(makeButton());
    }
    const controls = media.querySelector(".VideoPlayerControls .buttons");
    if (video && controls && !controls.querySelector("button.tel-download")) {
      const spacer = controls.querySelector(".spacer");
      if (spacer) spacer.after(makeButton());
      else controls.appendChild(makeButton());
    }
  };

  // WebK owns only media discovery and button placement.
  const refreshWebK = () => {
    refreshWebKDownloadIcon();

    // Resolve the pinned media again on every click: its source may load after
    // the pinned message changes, and message IDs can repeat across chats.
    const pinnedAudio = document.querySelector(".pinned-audio");
    const pinnedUtils = pinnedAudio?.querySelector(".pinned-container-wrapper-utils");
    if (pinnedUtils) {
      let button = pinnedUtils.querySelector("._tel_download_button_pinned_container");
      if (!button) {
        button = document.createElement("button");
        button.className = "btn-icon tgico-download _tel_download_button_pinned_container";
        button.innerHTML = createWebKDownloadIcon(true);
        button.type = "button";
        button.onclick = (event) => {
          event.stopPropagation();
          const media = getPinnedMedia();
          if (!media) return;
          if (media.kind === "audio") tel_download_audio(media.url);
          else tel_download_video(media.url);
        };
        pinnedUtils.appendChild(button);
      }
      const disabled = !getPinnedMedia();
      if (button.disabled !== disabled) button.disabled = disabled;
      localizeDownloadButton(button, disabled);
    }

    // Stories
    const storiesContainer = document.getElementById("stories-viewer");
    if (storiesContainer) {
      const createStoryDownloadButton = () => {
        const downloadButton = document.createElement("button");
        downloadButton.className = "btn-icon rp tel-download";
        downloadButton.innerHTML = `${createWebKDownloadIcon()}<div class="c-ripple"></div>`;
        downloadButton.setAttribute("type", "button");
        localizeDownloadButton(downloadButton);
        downloadButton.onclick = () => {
          // 1. Story with video
          const video = storiesContainer.querySelector("video.media-video");
          const videoSrc =
            video?.src ||
            video?.currentSrc ||
            video?.querySelector("source")?.src;
          if (videoSrc) {
            tel_download_video(videoSrc);
          } else {
            // 2. Story with image
            const imageSrc =
              storiesContainer.querySelector("img.media-photo")?.src;
            if (imageSrc) tel_download_image(imageSrc);
          }
        };
        return downloadButton;
      };

      const storyHeader = storiesContainer.querySelector(
        "[class*='_ViewerStoryHeaderRight']"
      );
      if (storyHeader && !storyHeader.querySelector(".tel-download")) {
        storyHeader.prepend(createStoryDownloadButton());
      }

      const storyFooter = storiesContainer.querySelector(
        "[class*='_ViewerStoryFooterRight']"
      );
      if (storyFooter && !storyFooter.querySelector(".tel-download")) {
        storyFooter.prepend(createStoryDownloadButton());
      }
    }

    // All media opened are located in .media-viewer-movers > .media-viewer-aspecter
    const mediaContainer = document.querySelector(".media-viewer-whole");
    if (!mediaContainer) return;
    const mediaAspecter = getActiveWebKMediaAspecter(mediaContainer);
    const mediaButtons = mediaContainer.querySelector(
      ".media-viewer-topbar .media-viewer-buttons"
    );
    if (!mediaAspecter || !mediaButtons) return;

    // Hide Telegram's native topbar download buttons via CSS while keeping the
    // DOM nodes intact so WebK scripts stay healthy and our single button routes
    // all media viewer downloads through the unified progress panel.
    for (const button of getWebKDownloadButtons(mediaButtons)) {
      if (!button.classList.contains("tel-native-download-hidden")) {
        button.classList.add("tel-native-download-hidden");
      }
    }

    const ckinPlayer = mediaAspecter.querySelector(".ckin__player");
    const hasVideo = Boolean(ckinPlayer || mediaAspecter.querySelector("video"));
    const hasImage = Boolean(getWebKImageSource(mediaAspecter));
    const hasPendingMedia = Boolean(
      mediaAspecter.querySelector("img, video, canvas") ||
      window.appMediaViewer?.target?.mid
    );

    if (hasVideo || hasImage || hasPendingMedia) {
      if (!mediaButtons.querySelector("button.tel-download")) {
        const downloadButton = document.createElement("button");
        downloadButton.className = "btn-icon tgico-download tel-download";
        downloadButton.innerHTML = createWebKDownloadIcon(true);
        downloadButton.setAttribute("type", "button");
        localizeDownloadButton(downloadButton);
        downloadButton.onclick = downloadCurrentWebKMedia;
        mediaButtons.prepend(downloadButton);
      }
    }

    if (ckinPlayer) {
      // Video player detected - also add download button to bottom player controls.
      const controls = mediaAspecter.querySelector(
        ".default__controls.ckin__controls"
      );
      if (controls && !controls.querySelector(".tel-download")) {
        const brControls = controls.querySelector(
          ".bottom-controls .right-controls"
        );
        const downloadButton = document.createElement("button");
        downloadButton.className =
          "btn-icon default__button tgico-download tel-download";
        downloadButton.innerHTML = createWebKDownloadIcon();
        downloadButton.setAttribute("type", "button");
        localizeDownloadButton(downloadButton);
        downloadButton.onclick = downloadCurrentWebKMedia;
        brControls?.prepend(downloadButton);
      }
    }
  };

  // The task panel is independent of Telegram's viewer and survives media changes.
  const panel = document.createElement("section");
  panel.id = "tel-downloader-progress-bar-container";
  panel.dir = "ltr";
  panel.lang = "en";
  panel.setAttribute("aria-label", t("mediaDownloads"));
  panel.hidden = true;
  panel.innerHTML = `
    <div class="tel-panel-heading">
      <div class="tel-panel-meta">
        <span class="tel-panel-status" data-state="neutral"></span>
        <div class="tel-panel-tools">
          <button class="tel-panel-theme" type="button"></button>
          <button class="tel-panel-clear" type="button" hidden></button>
          <button class="tel-panel-toggle" type="button" aria-expanded="true" aria-controls="tel-task-list"></button>
        </div>
      </div>
      <h2 class="tel-panel-title"></h2>
    </div>
    <div id="tel-task-list" class="tel-task-list"></div>`;
  const panelHeading = panel.querySelector(".tel-panel-heading");
  const isInteractiveDragTarget = (target) => {
    const element = target instanceof Element ? target : target?.parentElement;
    return Boolean(element?.closest("button, a, input, select, textarea"));
  };
  const onPanelPointerMove = (event) => {
    if (!panelDragState || event.pointerId !== panelDragState.pointerId) return;
    if (!panelDragState.moved &&
        event.clientX === panelDragState.startX &&
        event.clientY === panelDragState.startY) {
      return;
    }
    const clamped = setPanelPosition(
      panel,
      event.clientX - panelDragState.offsetX,
      event.clientY - panelDragState.offsetY
    );
    panelDragState.x = clamped.x;
    panelDragState.y = clamped.y;
    panelDragState.moved = true;
  };
  const finishPanelDrag = (event) => {
    if (!panelDragState || event.pointerId !== panelDragState.pointerId) return;
    const state = panelDragState;
    panelDragState = null;
    if (!state.captured) {
      window.removeEventListener("pointermove", onPanelPointerMove);
      window.removeEventListener("pointerup", finishPanelDrag);
      window.removeEventListener("pointercancel", finishPanelDrag);
    }
    try {
      if (typeof panelHeading.releasePointerCapture === "function" &&
          (typeof panelHeading.hasPointerCapture !== "function" || panelHeading.hasPointerCapture(state.pointerId))) {
        panelHeading.releasePointerCapture(state.pointerId);
      }
    } catch {
      // Ignore if pointer capture is already released.
    }
    panel.classList.remove("tel-dragging");
    if (state.moved) {
      savePanelPosition(state.x, state.y);
    }
  };
  panelHeading.addEventListener("pointerdown", (event) => {
    if (panelDragState || event.isPrimary === false) return;
    if (event.button !== 0 || isInteractiveDragTarget(event.target)) return;
    if (panelPositionRaf !== null) {
      cancelAnimationFrame(panelPositionRaf);
      panelPositionRaf = null;
    }
    const rect = panel.getBoundingClientRect();
    let captured = false;
    try {
      if (typeof panelHeading.setPointerCapture === "function") {
        panelHeading.setPointerCapture(event.pointerId);
        captured = true;
      }
    } catch {
      captured = false;
    }
    panelDragState = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      startX: event.clientX,
      startY: event.clientY,
      x: rect.left,
      y: rect.top,
      moved: false,
      captured,
    };
    if (!captured) {
      window.addEventListener("pointermove", onPanelPointerMove);
      window.addEventListener("pointerup", finishPanelDrag);
      window.addEventListener("pointercancel", finishPanelDrag);
    }
    panel.classList.add("tel-dragging");
  });
  panelHeading.addEventListener("pointermove", onPanelPointerMove);
  panelHeading.addEventListener("pointerup", finishPanelDrag);
  panelHeading.addEventListener("pointercancel", finishPanelDrag);
  panelHeading.addEventListener("lostpointercapture", finishPanelDrag);
  panelHeading.addEventListener("dblclick", (event) => {
    if (isInteractiveDragTarget(event.target)) return;
    resetPanelPosition();
  });

  const getCurrentTheme = () => {
    const attr = document.documentElement.dataset.tmdTheme;
    if (attr === "light" || attr === "dark") return attr;
    if (document.documentElement.classList.contains("night") ||
        document.documentElement.classList.contains("theme-dark")) {
      return "dark";
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  };

  const panelThemeBtn = panel.querySelector(".tel-panel-theme");
  const syncPanelThemeLabel = (theme = getCurrentTheme()) => {
    if (!panelThemeBtn) return;
    const next = theme === "dark" ? "light" : "dark";
    panelThemeBtn.textContent = next;
    panelThemeBtn.setAttribute("aria-label", `Switch to ${next} mode`);
  };
  syncPanelThemeLabel();
  panelThemeBtn.onclick = () => {
    const next = getCurrentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.tmdTheme = next;
    syncPanelThemeLabel(next);
    window.dispatchEvent(new CustomEvent("tmd:set-theme", { detail: { theme: next } }));
  };
  window.addEventListener("tmd:theme-changed", (event) => {
    const next = event?.detail?.theme;
    syncPanelThemeLabel(next === "light" || next === "dark" ? next : getCurrentTheme());
  });

  const panelClearBtn = panel.querySelector(".tel-panel-clear");
  panelClearBtn.textContent = t("clear");
  panelClearBtn.onclick = () => clearFinishedTasks();

  const panelToggle = panel.querySelector(".tel-panel-toggle");
  panelToggle.textContent = t("hide");
  panelToggle.onclick = () => {
    const list = panel.querySelector(".tel-task-list");
    list.hidden = !list.hidden;
    panelToggle.textContent = t(list.hidden ? "show" : "hide");
    panelToggle.setAttribute("aria-expanded", String(!list.hidden));
    applySavedPanelPosition();
  };
  window.addEventListener("resize", () => applySavedPanelPosition());
  window.addEventListener("storage", (event) => {
    if (event.key !== PANEL_POS_STORAGE_KEY && event.key !== null) return;
    savedPanelPos = loadSavedPanelPosition();
    applySavedPanelPosition();
  });
  document.body.appendChild(panel);
  updateTaskPanel();

  const isWebK = location.hostname === "webk.telegram.org" ||
    location.pathname === "/k" || location.pathname.startsWith("/k/");
  const isWebA = location.hostname === "webz.telegram.org" ||
    location.pathname === "/a" || location.pathname.startsWith("/a/");

  // Expose a non-enumerable private bridge for sibling content scripts (webk-batch.js).
  Object.defineProperty(window, Symbol.for("tel-downloader:bridge"), {
    configurable: true,
    enumerable: false,
    value: Object.freeze({
      isWebK,
      t,
      logger,
      createWebKDownloadIcon,
      refreshWebKDownloadIcon,
      getDownloadFileName,
      saveMediaBlob,
      enqueueCustomTask,
    }),
  });

  const refreshApp = isWebK ? refreshWebK : isWebA ? refreshWebA : null;
  if (refreshApp) {
    const roots = isWebK
      ? ".media-viewer-whole, #stories-viewer, .pinned-audio, audio-element"
      : "#MediaViewer, #StoryViewer";
    let pending;
    const scheduleRefresh = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        refreshApp();
      }, 100);
    };
    const observer = new MutationObserver((records) => {
      if (records.some((record) => {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        if (target?.closest("#tel-downloader-progress-bar-container, .tel-download, .tel-native-download-hidden, ._tel_download_button_pinned_container, .tel-webk-batch-dl, .tel-webk-bubble-download")) return false;
        return target?.closest(roots) || Array.from(record.addedNodes).some((node) =>
          node instanceof Element && (node.matches(roots) || node.querySelector(roots))
        );
      })) scheduleRefresh();
    });
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["class", "src", "data-mid", "data-peer-id", "disabled", "aria-disabled", "hidden"],
    });
    // A fallback handles media source properties changed outside the DOM.
    setInterval(() => { if (!document.hidden) refreshApp(); }, REFRESH_DELAY);
    document.addEventListener("visibilitychange", scheduleRefresh);
    refreshApp();
  }

  logger.info("Completed script setup.");
})();
