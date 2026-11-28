/**
 * Telegram Media Downloader — WebK Bubble Context Menu & Batch Selection Module
 *
 * Adds a "Download" item to Telegram WebK's bubble context menu (when native
 * Download is absent or hidden) and a batch "D/L" button to the message
 * selection toolbar, routing downloads through content.js's shared queue and
 * floating progress UI.
 */
(function () {
  "use strict";

  const INIT_GUARD = Symbol.for("tel-downloader:webk-batch-initialized");
  if (window[INIT_GUARD]) return;
  window[INIT_GUARD] = true;

  const bridge = window[Symbol.for("tel-downloader:bridge")];
  if (!bridge || !bridge.isWebK) return;

  const logger = bridge.logger || {
    info: (message, fileName = null) => {
      console.log(`[Tel Download] ${fileName ? `${fileName}: ` : ""}${message}`);
    },
    error: (message, fileName = null) => {
      console.error(`[Tel Download] ${fileName ? `${fileName}: ` : ""}${message}`);
    },
  };

  const t = (key, params) =>
    typeof bridge.t === "function" ? bridge.t(key, params) : key;

  const MIME_EXTENSIONS = {
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "video/x-msvideo": "avi",
    "video/mpeg": "mpeg",
    "video/3gpp": "3gp",
    "audio/ogg": "ogg",
    "audio/opus": "opus",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
    "audio/flac": "flac",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/heic": "heic",
    "image/bmp": "bmp",
    "image/svg+xml": "svg",
    "image/tiff": "tiff",
    "application/pdf": "pdf",
    "application/zip": "zip",
    "application/x-rar-compressed": "rar",
    "application/vnd.rar": "rar",
    "application/x-7z-compressed": "7z",
    "application/gzip": "gz",
    "application/x-tgsticker": "tgs",
    "application/json": "json",
    "text/plain": "txt",
    "text/csv": "csv",
    "text/html": "html",
    "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.ms-excel": "xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.android.package-archive": "apk",
  };

  const NATIVE_DOWNLOAD_LABELS = new Set([
    "download",
    "save",
    "save as",
    "save as...",
    "save to downloads",
    "下载",
    "下載",
    "保存",
    "另存为",
    "另存為",
    "скачать",
    "сохранить",
    "сохранить как",
    "сохранить как...",
    "ဒေါင်းလုဒ်လုပ်ရန်",
  ]);

  const createAbortError = (reason) => {
    if (reason && reason.name === "AbortError") return reason;
    return new DOMException("Download cancelled", "AbortError");
  };

  const normalizePeerId = (value) => {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const trimmed = String(value).trim();
    if (!trimmed) return null;
    if (/^-?\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      return Number.isSafeInteger(num) ? num : trimmed;
    }
    return trimmed;
  };

  const normalizeMid = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : null;
  };

  const sanitizeFileName = (rawName, fallbackExt = "") => {
    let name = String(rawName || "")
      .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "");
    if (!name) name = "telegram_media";
    if (fallbackExt) {
      const ext = fallbackExt.replace(/^\.+/, "").toLowerCase();
      const dot = name.lastIndexOf(".");
      const hasExt = dot > 0 && dot < name.length - 1 && /^[a-z0-9]{1,8}$/i.test(name.slice(dot + 1));
      if (!hasExt && ext) {
        name = `${name}.${ext}`;
      }
    }
    return name;
  };

  const extensionFromMime = (mimeType, fallback = "bin") => {
    if (!mimeType || typeof mimeType !== "string") return fallback;
    const normalized = mimeType.split(";")[0].trim().toLowerCase();
    if (Object.hasOwn(MIME_EXTENSIONS, normalized)) {
      return MIME_EXTENSIONS[normalized];
    }
    const parts = normalized.split("/");
    if (parts.length === 2) {
      const sub = parts[1].replace(/^x-/, "").split("+")[0].trim();
      if (/^[a-z0-9]{2,6}$/.test(sub)) return sub;
    }
    return fallback;
  };

  const formatPeerTag = (peerId) => String(peerId ?? "chat").replace(/[^a-zA-Z0-9_-]/g, "_");
  const formatMidTag = (mid) => String(mid ?? "0").replace(/[^a-zA-Z0-9_-]/g, "_");

  const resolvePeerId = (element) => {
    const imManager = window.appImManager;
    const activePeer = normalizePeerId(imManager?.chat?.peerId);
    if (activePeer !== null) return activePeer;
    const fallbackChatPeer = normalizePeerId(imManager?.chats?.[0]?.peerId);
    if (fallbackChatPeer !== null) return fallbackChatPeer;
    if (element instanceof Element) {
      const chatHolder = element.closest(".chat[data-peer-id], .bubbles[data-peer-id]");
      const chatPeer = normalizePeerId(chatHolder?.getAttribute("data-peer-id"));
      if (chatPeer !== null) return chatPeer;
      const holder = element.closest("[data-peer-id]");
      const attrPeer = normalizePeerId(holder?.getAttribute("data-peer-id"));
      if (attrPeer !== null) return attrPeer;
    }
    return null;
  };

  const getMessageByPeer = async (peerId, mid) => {
    const normalizedPeerId = normalizePeerId(peerId);
    const normalizedMid = normalizeMid(mid);
    if (normalizedPeerId === null || normalizedMid === null) return null;

    const imManager = window.appImManager;
    const directManagers = [
      imManager?.chat?.managers?.appMessagesManager,
      imManager?.managers?.appMessagesManager,
    ];
    for (const manager of directManagers) {
      if (typeof manager?.getMessageByPeer === "function") {
        try {
          const message = await manager.getMessageByPeer(normalizedPeerId, normalizedMid);
          if (message && message._ !== "messageEmpty") return message;
        } catch (error) {
          logger.error(`appMessagesManager.getMessageByPeer failed: ${error?.message || error}`);
        }
      }
    }

    const port = window.mtprotoMessagePort;
    if (typeof port?.invoke === "function") {
      try {
        const message = await port.invoke("manager", {
          name: "appMessagesManager",
          method: "getMessageByPeer",
          args: [normalizedPeerId, normalizedMid],
        });
        if (message && message._ !== "messageEmpty") return message;
      } catch (error) {
        logger.error(`mtprotoMessagePort manager invoke failed: ${error?.message || error}`);
      }

      try {
        const message = await port.invoke("getMessageByPeer", [normalizedPeerId, normalizedMid]);
        if (message && message._ !== "messageEmpty") return message;
      } catch {
        // Direct invocation shape is only a fallback for older WebK builds.
      }
    }

    return null;
  };

  const pickLargestPhotoSize = (photo) => {
    const sizes = Array.isArray(photo?.sizes) ? photo.sizes : [];
    const downloadable = sizes.filter(
      (size) =>
        size &&
        size._ !== "photoStrippedSize" &&
        size._ !== "photoPathSize" &&
        size._ !== "photoCachedSize" &&
        (size._ === "photoSize" || size._ === "photoSizeProgressive" || typeof size.type === "string")
    );
    if (!downloadable.length) return undefined;
    const score = (size) => {
      const pixels = (Number(size.w) || 0) * (Number(size.h) || 0);
      if (pixels > 0) return pixels;
      if (Array.isArray(size.sizes) && size.sizes.length) {
        return Number(size.sizes[size.sizes.length - 1]) || 0;
      }
      return Number(size.size) || 0;
    };
    return downloadable.reduce((best, current) => (score(current) >= score(best) ? current : best));
  };

  const getPhotoSizeBytes = (thumb) => {
    if (!thumb) return null;
    if (Array.isArray(thumb.sizes) && thumb.sizes.length) {
      const last = Number(thumb.sizes[thumb.sizes.length - 1]);
      return Number.isFinite(last) && last > 0 ? last : null;
    }
    const size = Number(thumb.size);
    return Number.isFinite(size) && size > 0 ? size : null;
  };

  const buildPhotoMediaInfo = (photo, peerId, mid) => {
    if (!photo || photo._ === "photoEmpty") return null;
    const thumb = pickLargestPhotoSize(photo);
    const fileName = sanitizeFileName(`photo_${formatPeerTag(peerId)}_${formatMidTag(mid)}.jpg`, "jpg");
    return {
      media: photo,
      kind: "photo",
      fileName,
      mimeType: "image/jpeg",
      size: getPhotoSizeBytes(thumb),
      thumb,
    };
  };

  const buildDocumentMediaInfo = (doc, peerId, mid) => {
    if (!doc || doc._ === "documentEmpty") return null;
    const attributes = Array.isArray(doc.attributes) ? doc.attributes : [];
    const mimeType = typeof doc.mime_type === "string" ? doc.mime_type.trim() : "";

    let originalName = "";
    let isVoice = false;
    let isRoundVideo = false;
    let isAnimated = false;
    let isSticker = false;
    let isVideo = false;
    let isAudio = false;
    let audioTitle = "";
    let audioPerformer = "";

    for (const attr of attributes) {
      if (!attr || typeof attr !== "object") continue;
      if (attr._ === "documentAttributeFilename" && typeof attr.file_name === "string" && attr.file_name.trim()) {
        originalName = attr.file_name.trim();
      } else if (attr._ === "documentAttributeAudio") {
        isAudio = true;
        if (attr.voice) isVoice = true;
        if (typeof attr.title === "string" && attr.title.trim()) audioTitle = attr.title.trim();
        if (typeof attr.performer === "string" && attr.performer.trim()) audioPerformer = attr.performer.trim();
      } else if (attr._ === "documentAttributeVideo") {
        isVideo = true;
        if (attr.round_message) isRoundVideo = true;
      } else if (attr._ === "documentAttributeAnimated") {
        isAnimated = true;
      } else if (attr._ === "documentAttributeSticker") {
        isSticker = true;
      }
    }

    if (!originalName && typeof doc.file_name === "string" && doc.file_name.trim()) {
      originalName = doc.file_name.trim();
    }

    const defaultExt = isVoice
      ? "ogg"
      : isRoundVideo || isAnimated || isVideo
        ? "mp4"
        : isAudio
          ? "mp3"
          : isSticker
            ? "webp"
            : "bin";
    const ext = extensionFromMime(mimeType, defaultExt);

    let derivedName = originalName;
    if (!derivedName) {
      const tag = `${formatPeerTag(peerId)}_${formatMidTag(mid)}`;
      if (isVoice) {
        derivedName = `voice_${tag}.${ext}`;
      } else if (isRoundVideo) {
        derivedName = `video_note_${tag}.${ext}`;
      } else if (isAnimated) {
        derivedName = `gif_${tag}.${ext}`;
      } else if (isSticker) {
        derivedName = `sticker_${tag}.${ext}`;
      } else if (isAudio && (audioPerformer || audioTitle)) {
        const label = [audioPerformer, audioTitle].filter(Boolean).join(" - ");
        derivedName = `${label}.${ext}`;
      } else if (isVideo || mimeType.startsWith("video/")) {
        derivedName = `video_${tag}.${ext}`;
      } else if (isAudio || mimeType.startsWith("audio/")) {
        derivedName = `audio_${tag}.${ext}`;
      } else if (mimeType.startsWith("image/")) {
        derivedName = `image_${tag}.${ext}`;
      } else {
        derivedName = `document_${tag}.${ext}`;
      }
    }

    const fileName = sanitizeFileName(derivedName, ext);
    const size = Number(doc.size);
    return {
      media: doc,
      kind: "document",
      fileName,
      mimeType,
      size: Number.isFinite(size) && size > 0 ? size : null,
      thumb: undefined,
    };
  };

  const extractDownloadableMedia = (message, peerId, mid) => {
    const media = message?.media;
    if (!media || typeof media !== "object") return null;

    if (media._ === "messageMediaPhoto") {
      return buildPhotoMediaInfo(media.photo, peerId, mid);
    }
    if (media._ === "messageMediaDocument") {
      return buildDocumentMediaInfo(media.document, peerId, mid);
    }
    if (media._ === "messageMediaWebPage") {
      const webpage = media.webpage;
      if (!webpage || webpage._ === "webPageEmpty") return null;
      if (webpage.document && webpage.document._ !== "documentEmpty") {
        return buildDocumentMediaInfo(webpage.document, peerId, mid);
      }
      if (webpage.photo && webpage.photo._ !== "photoEmpty") {
        return buildPhotoMediaInfo(webpage.photo, peerId, mid);
      }
      return null;
    }

    // Defensive fallback if WebK attaches photo/document without matching _ tag.
    if (media.document && media.document._ !== "documentEmpty") {
      return buildDocumentMediaInfo(media.document, peerId, mid);
    }
    if (media.photo && media.photo._ !== "photoEmpty") {
      return buildPhotoMediaInfo(media.photo, peerId, mid);
    }

    return null;
  };

  const normalizeDownloadResult = async (result, { signal, mimeType, onProgress, expectedSize }) => {
    if (signal?.aborted) throw createAbortError(signal.reason);

    if (result instanceof Blob) {
      if (result.size === 0) throw new Error("Downloaded media is empty");
      onProgress?.(result.size, result.size);
      return result;
    }

    if (result instanceof ArrayBuffer || ArrayBuffer.isView(result)) {
      const blob = new Blob([result], { type: mimeType || "application/octet-stream" });
      if (blob.size === 0) throw new Error("Downloaded media is empty");
      onProgress?.(blob.size, blob.size);
      return blob;
    }

    if (typeof result === "string" && result.trim()) {
      const response = await fetch(result, { signal });
      if (!response.ok) {
        throw new Error(`Failed to fetch downloaded media (HTTP ${response.status})`);
      }
      const headerLen = Number(response.headers.get("Content-Length"));
      const knownTotal =
        Number.isFinite(headerLen) && headerLen > 0
          ? headerLen
          : typeof expectedSize === "number" && Number.isFinite(expectedSize) && expectedSize > 0
            ? expectedSize
            : null;
      let blob;
      if (response.body && typeof response.body.getReader === "function") {
        const reader = response.body.getReader();
        const chunks = [];
        let received = 0;
        onProgress?.(0, knownTotal);
        try {
          while (true) {
            if (signal?.aborted) throw createAbortError(signal.reason);
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const liveTotal = knownTotal !== null ? Math.max(knownTotal, received) : null;
              onProgress?.(received, liveTotal);
            }
          }
        } finally {
          reader.releaseLock();
        }
        const resolvedType =
          response.headers.get("Content-Type")?.split(";")[0].trim() ||
          mimeType ||
          "application/octet-stream";
        blob = new Blob(chunks, { type: resolvedType });
      } else {
        blob = await response.blob();
      }
      if (signal?.aborted) throw createAbortError(signal.reason);
      if (blob.size === 0) throw new Error("Downloaded media is empty");
      onProgress?.(blob.size, blob.size);
      return blob;
    }

    if (result && typeof result === "object") {
      if (result.blob instanceof Blob) {
        return normalizeDownloadResult(result.blob, { signal, mimeType, onProgress, expectedSize });
      }
      if (typeof result.url === "string" && result.url.trim()) {
        return normalizeDownloadResult(result.url, { signal, mimeType, onProgress, expectedSize });
      }
    }

    throw new Error("Telegram WebK returned an unexpected download result");
  };

  const runSingleDownloadCall = async (downloadManager, invokeFn, fileName, options = {}) => {
    const { signal, onProgress, mimeType, expectedSize } = options;
    if (signal?.aborted) throw createAbortError(signal.reason);

    const validExpected =
      typeof expectedSize === "number" && Number.isFinite(expectedSize) && expectedSize > 0
        ? expectedSize
        : null;

    if (validExpected !== null) {
      onProgress?.(0, validExpected);
    }

    const downloadPromise = invokeFn();
    if (!downloadPromise || typeof downloadPromise.then !== "function") {
      return normalizeDownloadResult(downloadPromise, {
        signal,
        mimeType,
        onProgress,
        expectedSize: validExpected,
      });
    }

    let active = true;
    let maxDone = 0;

    const handleProgress = (details, maybeTotal) => {
      if (!active || typeof onProgress !== "function") return;
      let done;
      let total;
      if (details && typeof details === "object") {
        done = Number(details.done ?? details.offset ?? details.loaded ?? 0);
        total =
          details.total !== undefined && details.total !== null
            ? Number(details.total)
            : details.max !== undefined && details.max !== null
              ? Number(details.max)
              : validExpected;
      } else {
        done = Number(details ?? 0);
        total =
          maybeTotal !== undefined && maybeTotal !== null
            ? Number(maybeTotal)
            : validExpected;
      }
      if (!Number.isFinite(done) || done < 0) done = 0;
      if (total !== null && (!Number.isFinite(total) || total <= 0)) total = validExpected;
      if (done < maxDone) done = maxDone;
      else maxDone = done;
      onProgress(done, total);
    };

    const targetPromiseFileName =
      typeof downloadPromise.fileName === "string" && downloadPromise.fileName
        ? downloadPromise.fileName
        : null;

    const handleScopedProgress = (details) => {
      if (!active || !details || typeof details !== "object") return;
      const evtName = typeof details.fileName === "string" ? details.fileName : null;
      if (!evtName) return;
      const currentName =
        (typeof downloadPromise.fileName === "string" && downloadPromise.fileName) ||
        targetPromiseFileName;
      if (currentName && evtName === currentName) {
        handleProgress(details);
      }
    };

    const detachProgress = () => {
      active = false;
      try {
        if (typeof downloadPromise.removeNotifyListener === "function") {
          downloadPromise.removeNotifyListener(handleProgress);
        }
        if (typeof downloadPromise.removeEventListener === "function") {
          downloadPromise.removeEventListener("progress", handleProgress);
        } else if (typeof downloadPromise.off === "function") {
          downloadPromise.off("progress", handleProgress);
        }
        if (typeof window.rootScope?.removeEventListener === "function") {
          window.rootScope.removeEventListener("download_progress", handleScopedProgress);
        }
        if (typeof downloadManager?.removeEventListener === "function") {
          downloadManager.removeEventListener("progress", handleScopedProgress);
        }
      } catch {
        // Ignore cleanup errors.
      }
    };

    // Telegram WebK (tweb) CancellablePromise uses addNotifyListener for live { done, total } progress.
    if (typeof downloadPromise.addNotifyListener === "function") {
      downloadPromise.addNotifyListener(handleProgress);
    }
    if (typeof downloadPromise.addEventListener === "function") {
      downloadPromise.addEventListener("progress", handleProgress);
    } else if (typeof downloadPromise.on === "function") {
      downloadPromise.on("progress", handleProgress);
    }
    if (typeof window.rootScope?.addEventListener === "function") {
      window.rootScope.addEventListener("download_progress", handleScopedProgress);
    }
    if (typeof downloadManager?.addEventListener === "function") {
      downloadManager.addEventListener("progress", handleScopedProgress);
    }

    const cancelDownload = () => {
      try {
        if (typeof downloadPromise.cancel === "function") {
          downloadPromise.cancel();
        }
      } catch {
        // Ignore cancellation errors if already settled.
      }
      const cancelKey =
        typeof downloadPromise.fileName === "string" && downloadPromise.fileName
          ? downloadPromise.fileName
          : fileName;
      try {
        if (cancelKey && typeof downloadManager.cancelDownload === "function") {
          downloadManager.cancelDownload(cancelKey);
        }
      } catch {
        // Ignore cancellation errors.
      }
    };

    if (signal) {
      if (signal.aborted) {
        cancelDownload();
        detachProgress();
        throw createAbortError(signal.reason);
      }
      signal.addEventListener("abort", cancelDownload, { once: true });
    }

    try {
      const result = await downloadPromise;
      return await normalizeDownloadResult(result, {
        signal,
        mimeType,
        onProgress,
        expectedSize: validExpected,
      });
    } catch (error) {
      if (signal?.aborted) {
        throw createAbortError(signal.reason);
      }
      throw error instanceof Error ? error : new Error(String(error?.message || error || "Download failed"));
    } finally {
      detachProgress();
      signal?.removeEventListener("abort", cancelDownload);
    }
  };

  const downloadWebKMedia = async (media, fileName, options = {}) => {
    const { signal, onProgress, thumb, mimeType, expectedSize } = options;
    if (signal?.aborted) throw createAbortError(signal.reason);

    const downloadManager = window.appDownloadManager;
    if (!downloadManager) {
      throw new Error("Telegram WebK appDownloadManager is unavailable");
    }

    const hasDownloadMedia = typeof downloadManager.downloadMedia === "function";
    const hasDownload = typeof downloadManager.download === "function";
    if (!hasDownloadMedia && !hasDownload) {
      throw new Error("Telegram WebK appDownloadManager has no supported download method");
    }

    const queueId = window.appImManager?.chat?.bubbles?.lazyLoadQueue?.queueId ?? 0;

    if (hasDownloadMedia) {
      if (thumb) {
        try {
          return await runSingleDownloadCall(
            downloadManager,
            () => downloadManager.downloadMedia({ media, thumb, queueId }),
            fileName,
            { signal, onProgress, mimeType, expectedSize }
          );
        } catch (error) {
          if (signal?.aborted || error?.name === "AbortError") throw createAbortError(signal?.reason);
          // Fall back to calling downloadMedia without thumb in case WebK selects full size internally.
        }
      }

      return await runSingleDownloadCall(
        downloadManager,
        () => downloadManager.downloadMedia({ media, queueId }),
        fileName,
        { signal, onProgress, mimeType, expectedSize }
      );
    }

    const downloadArgs = thumb ? { media, thumb, queueId } : { media, queueId };
    return await runSingleDownloadCall(
      downloadManager,
      () => downloadManager.download(downloadArgs),
      fileName,
      { signal, onProgress, mimeType, expectedSize }
    );
  };

  const enqueueWebKMediaTask = (peerId, mid, initialMediaInfo) => {
    if (typeof bridge.enqueueCustomTask !== "function") {
      logger.error("Shared download queue bridge is unavailable");
      return Promise.resolve();
    }

    const key = `webk-msg:${peerId}:${mid}`;
    return bridge.enqueueCustomTask({
      key,
      fileName: initialMediaInfo.fileName,
      initialTotal: initialMediaInfo.size ?? null,
      executor: async ({ signal, onProgress, setFileName }) => {
        if (signal?.aborted) throw createAbortError(signal.reason);

        let mediaInfo = initialMediaInfo;
        if (!mediaInfo?.media) {
          const message = await getMessageByPeer(peerId, mid);
          mediaInfo = extractDownloadableMedia(message, peerId, mid);
          if (!mediaInfo) {
            throw new Error("Message does not contain downloadable media");
          }
        }

        let targetFileName = mediaInfo.fileName;
        if (typeof setFileName === "function" && targetFileName) {
          setFileName(targetFileName);
        }

        const blob = await downloadWebKMedia(mediaInfo.media, targetFileName, {
          signal,
          onProgress,
          thumb: mediaInfo.thumb,
          mimeType: mediaInfo.mimeType,
          expectedSize: mediaInfo.size,
        });

        // Refine extension if original metadata lacked a MIME type and Blob provides one.
        if (blob.type && /\.bin$/i.test(targetFileName)) {
          const refinedExt = extensionFromMime(blob.type, "");
          if (refinedExt && refinedExt !== "bin") {
            targetFileName = targetFileName.replace(/\.bin$/i, `.${refinedExt}`);
            if (typeof setFileName === "function") setFileName(targetFileName);
          }
        }

        return { blob, fileName: targetFileName };
      },
    });
  };

  // ---------------------------------------------------------------------------
  // 2. Bubble Context Menu "Download" Item
  // ---------------------------------------------------------------------------

  let contextSeq = 0;
  let lastContextTarget = null;
  let menuRequestToken = 0;
  let processedContextSeq = 0;

  const extractLearnedWebKGlyph = () => {
    if (typeof bridge.createWebKDownloadIcon !== "function") return "";
    const html = bridge.createWebKDownloadIcon(true);
    const match = typeof html === "string" ? html.match(/([\uE000-\uF8FF])/) : null;
    return match ? match[1] : "";
  };

  const isContextMenuOpen = (menu) => {
    if (!menu || !menu.isConnected) return false;
    if (menu.hidden || menu.classList.contains("hide")) return false;
    return menu.classList.contains("active");
  };

  const isVisibleMenuItem = (item) => {
    if (!item || !item.isConnected) return false;
    if (
      item.hidden ||
      item.disabled ||
      item.classList.contains("hide") ||
      item.classList.contains("disabled") ||
      item.getAttribute("aria-disabled") === "true" ||
      item.closest("[inert]")
    ) {
      return false;
    }
    const style = getComputedStyle(item);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") {
      return false;
    }
    return true;
  };

  const hasNativeDownloadItem = (menu) => {
    const localizedDownload = String(t("download") || "").trim().toLowerCase();
    const learnedGlyph = extractLearnedWebKGlyph();
    const items = menu.querySelectorAll(".btn-menu-item");

    for (const item of items) {
      if (item.classList.contains("tel-webk-bubble-download")) continue;
      if (!isVisibleMenuItem(item)) continue;

      if (item.classList.contains("tgico-download") || item.querySelector(".tgico-download")) {
        return true;
      }

      if (learnedGlyph) {
        const iconText = item.querySelector(".tgico")?.textContent?.trim();
        if (iconText === learnedGlyph) return true;
      }

      const labelCandidates = [
        item.querySelector(".btn-menu-item-text")?.textContent,
        item.getAttribute("aria-label"),
        item.getAttribute("title"),
        item.textContent,
      ];
      for (const rawLabel of labelCandidates) {
        const label = String(rawLabel || "").trim().toLowerCase();
        if (!label) continue;
        if (label === localizedDownload || NATIVE_DOWNLOAD_LABELS.has(label)) {
          return true;
        }
      }
    }

    return false;
  };

  const closeContextMenu = (menu) => {
    const overlay = document.querySelector(".btn-menu-overlay");
    if (overlay) {
      overlay.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      overlay.click();
    }
    if (menu && menu.classList.contains("active")) {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })
      );
    }
    queueMicrotask(() => {
      if (menu && menu.classList.contains("active")) {
        menu.classList.remove("active", "was-open");
      }
    });
  };

  const removeStaleContextItems = (menu) => {
    menu?.querySelectorAll(".tel-webk-bubble-download").forEach((el) => el.remove());
  };

  const updateBubbleContextMenu = (menu) => {
    if (!menu || !menu.isConnected) {
      menuRequestToken++;
      processedContextSeq = 0;
      return;
    }

    const isActive = isContextMenuOpen(menu);
    const isWasOpen = menu.classList.contains("was-open");

    if (!isActive) {
      menuRequestToken++;
      processedContextSeq = 0;
      if (!isWasOpen) {
        removeStaleContextItems(menu);
      }
      return;
    }

    const target = lastContextTarget;
    if (!target || Date.now() - target.timestamp > 5000) {
      removeStaleContextItems(menu);
      return;
    }

    if (processedContextSeq === target.seq) {
      if (hasNativeDownloadItem(menu)) {
        removeStaleContextItems(menu);
      }
      return;
    }

    processedContextSeq = target.seq;
    const token = ++menuRequestToken;
    removeStaleContextItems(menu);

    if (typeof bridge.refreshWebKDownloadIcon === "function") {
      bridge.refreshWebKDownloadIcon();
    }

    if (hasNativeDownloadItem(menu)) return;

    (async () => {
      const message = await getMessageByPeer(target.peerId, target.mid);
      if (token !== menuRequestToken) return;
      if (!menu.isConnected || !isContextMenuOpen(menu)) return;
      if (hasNativeDownloadItem(menu)) return;

      const mediaInfo = extractDownloadableMedia(message, target.peerId, target.mid);
      if (!mediaInfo) return;

      removeStaleContextItems(menu);

      const item = document.createElement("div");
      item.className = "btn-menu-item rp-overflow tel-webk-bubble-download";
      item.setAttribute("role", "menuitem");
      item.tabIndex = 0;

      const iconHTML =
        typeof bridge.createWebKDownloadIcon === "function"
          ? bridge.createWebKDownloadIcon(true)
          : '<span class="tgico tel-download-icon button-icon" aria-hidden="true"></span>';
      item.innerHTML = `${iconHTML}<span class="i18n btn-menu-item-text"></span>`;
      item.querySelector(".btn-menu-item-text").textContent = t("download");

      const handleActivate = (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeContextMenu(menu);
        enqueueWebKMediaTask(target.peerId, target.mid, mediaInfo);
      };

      item.addEventListener("click", handleActivate);
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          handleActivate(event);
        }
      });

      menu.appendChild(item);
    })().catch((error) => {
      logger.error(`Context menu resolution failed: ${error?.message || error}`);
    });
  };

  const handleContextMenuCapture = (event) => {
    const rawTarget = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (!rawTarget || rawTarget.closest("#tel-downloader-progress-bar-container")) {
      lastContextTarget = null;
      return;
    }

    // Prioritize individual album/grouped items before the enclosing bubble.
    const itemEl =
      rawTarget.closest(".album-item[data-mid], .grouped-item[data-mid]") ||
      rawTarget.closest(".bubble[data-mid]");
    if (!itemEl) {
      lastContextTarget = null;
      return;
    }

    const mid = normalizeMid(itemEl.getAttribute("data-mid"));
    const peerId = resolvePeerId(itemEl);
    if (mid === null || peerId === null) {
      lastContextTarget = null;
      return;
    }

    lastContextTarget = {
      seq: ++contextSeq,
      peerId,
      mid,
      timestamp: Date.now(),
    };
    menuRequestToken++;
    processedContextSeq = 0;

    const existingMenu = document.getElementById("bubble-contextmenu");
    if (existingMenu) {
      removeStaleContextItems(existingMenu);
    }
  };

  document.addEventListener("contextmenu", handleContextMenuCapture, true);

  // ---------------------------------------------------------------------------
  // 3. Selection Bar Batch "D/L" Button
  // ---------------------------------------------------------------------------

  const collectSelectedTargets = (triggerEl) => {
    const deduped = new Map();
    const addTarget = (rawPeerId, rawMid) => {
      const peerId = normalizePeerId(rawPeerId);
      const mid = normalizeMid(rawMid);
      if (peerId === null || mid === null) return;
      const key = `${peerId}:${mid}`;
      if (!deduped.has(key)) {
        deduped.set(key, { peerId, mid });
      }
    };

    const selectedMids = window.appImManager?.chat?.selection?.selectedMids;
    if (selectedMids && typeof selectedMids.forEach === "function" && selectedMids.size > 0) {
      selectedMids.forEach((mids, peerId) => {
        if (!mids) return;
        const list = Array.isArray(mids) ? mids : Array.from(mids);
        for (const mid of list) {
          addTarget(peerId, mid);
        }
      });
    }

    if (deduped.size === 0) {
      const scope = triggerEl?.closest?.(".chat, .chats-container") || document;
      const selectedNodes = scope.querySelectorAll(
        ".bubble.is-selected[data-mid], .album-item.is-selected[data-mid], .grouped-item.is-selected[data-mid]"
      );
      for (const node of selectedNodes) {
        if (
          node.classList.contains("bubble") &&
          node.querySelector(".album-item.is-selected[data-mid], .grouped-item.is-selected[data-mid]")
        ) {
          continue;
        }
        addTarget(resolvePeerId(node), node.getAttribute("data-mid"));
      }
    }

    return Array.from(deduped.values()).sort((a, b) => {
      if (a.peerId !== b.peerId) {
        return String(a.peerId).localeCompare(String(b.peerId));
      }
      return a.mid - b.mid;
    });
  };

  const handleBatchDownloadClick = async (event) => {
    event.preventDefault();
    event.stopPropagation();

    const button = event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;

    try {
      const targets = collectSelectedTargets(button);
      if (!targets.length) {
        logger.info("No selected messages found for batch download.");
        return;
      }

      const resolved = await Promise.all(
        targets.map(async ({ peerId, mid }) => {
          const message = await getMessageByPeer(peerId, mid);
          const mediaInfo = extractDownloadableMedia(message, peerId, mid);
          return mediaInfo ? { peerId, mid, mediaInfo } : null;
        })
      );

      let queuedCount = 0;
      for (const entry of resolved) {
        if (!entry) continue;
        enqueueWebKMediaTask(entry.peerId, entry.mid, entry.mediaInfo);
        queuedCount++;
      }

      logger.info(`Batch selection queued ${queuedCount} media item(s) out of ${targets.length} selected.`);
    } catch (error) {
      logger.error(`Batch download failed: ${error?.message || error}`);
    } finally {
      button.disabled = false;
    }
  };

  const ensureSelectionBatchButton = () => {
    const wrappers = document.querySelectorAll(".selection-wrapper");
    const label = t("download");

    for (const wrapper of wrappers) {
      let button = wrapper.querySelector(".tel-webk-batch-dl");
      if (button) {
        if (button.title !== label) button.title = label;
        if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
        continue;
      }

      const rightContainer = wrapper.querySelector(".selection-container-right");
      const targetContainer =
        rightContainer ||
        wrapper.querySelector(".selection-container") ||
        wrapper;

      button = document.createElement("button");
      button.type = "button";
      button.className = "btn-primary btn-transparent tel-webk-batch-dl";
      button.textContent = "D/L";
      button.title = label;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", handleBatchDownloadClick);

      if (rightContainer) {
        rightContainer.prepend(button);
      } else {
        targetContainer.appendChild(button);
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Observers
  // ---------------------------------------------------------------------------

  const isOwnNode = (node) =>
    node instanceof Element &&
    (node.matches("#tel-downloader-progress-bar-container, .tel-webk-bubble-download, .tel-webk-batch-dl") ||
      Boolean(node.closest("#tel-downloader-progress-bar-container")));

  let observedContextMenu = null;
  const contextMenuObserver = new MutationObserver((records) => {
    const relevant = records.some((record) => {
      if (record.type === "attributes") return true;
      return (
        Array.from(record.addedNodes).some((node) => !isOwnNode(node)) ||
        Array.from(record.removedNodes).some((node) => !isOwnNode(node))
      );
    });
    if (relevant && observedContextMenu) {
      updateBubbleContextMenu(observedContextMenu);
    }
  });

  const syncContextMenuObserver = () => {
    const menu = document.getElementById("bubble-contextmenu");
    if (menu !== observedContextMenu) {
      contextMenuObserver.disconnect();
      observedContextMenu = menu;
      if (observedContextMenu) {
        contextMenuObserver.observe(observedContextMenu, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "hidden", "style"],
        });
      }
    }
    if (observedContextMenu) {
      updateBubbleContextMenu(observedContextMenu);
    }
  };

  let pendingCheckMenu = false;
  let pendingCheckSelection = false;
  let syncScheduled = false;
  const scheduleSync = (checkMenu, checkSelection) => {
    if (checkMenu) pendingCheckMenu = true;
    if (checkSelection) pendingCheckSelection = true;
    if (syncScheduled) return;
    syncScheduled = true;
    queueMicrotask(() => {
      const doMenu = pendingCheckMenu;
      const doSelection = pendingCheckSelection;
      pendingCheckMenu = false;
      pendingCheckSelection = false;
      syncScheduled = false;
      if (doMenu) syncContextMenuObserver();
      if (doSelection) ensureSelectionBatchButton();
    });
  };

  const bodyObserver = new MutationObserver((records) => {
    let checkMenu = false;
    let checkSelection = false;

    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target?.parentElement;
      if (target && isOwnNode(target)) continue;

      if (record.type === "attributes") {
        if (target?.id === "bubble-contextmenu") {
          checkMenu = true;
        }
        continue;
      }

      const nodes = [...record.addedNodes, ...record.removedNodes];
      for (const node of nodes) {
        if (!(node instanceof Element) || isOwnNode(node)) continue;
        if (node.id === "bubble-contextmenu" || node.querySelector?.("#bubble-contextmenu")) {
          checkMenu = true;
        }
        if (
          node.classList.contains("selection-wrapper") ||
          node.classList.contains("selection-container-right") ||
          node.querySelector?.(".selection-wrapper")
        ) {
          checkSelection = true;
        }
      }
      if (target?.closest?.(".selection-wrapper")) {
        checkSelection = true;
      }
      if (target?.closest?.("#bubble-contextmenu")) {
        checkMenu = true;
      }
    }

    if (checkMenu || checkSelection) {
      scheduleSync(checkMenu, checkSelection);
    }
  });

  if (document.body) {
    bodyObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "hidden"],
    });
    syncContextMenuObserver();
    ensureSelectionBatchButton();
  }

  const resolveActiveMediaViewerTarget = () => {
    const viewer = window.appMediaViewer;
    const candidates = [
      viewer?.target,
      viewer?.listLoader?.current,
      viewer?.currentTarget,
    ];
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== "object") continue;
      const mid = normalizeMid(candidate.mid ?? candidate.message?.id);
      const peerId = normalizePeerId(
        candidate.peerId ??
        candidate.message?.peerId ??
        viewer?.searchContext?.peerId ??
        resolvePeerId(candidate.element)
      );
      if (mid !== null && peerId !== null) {
        return { peerId, mid, message: candidate.message || null };
      }
    }
    const viewerEl = document.querySelector(".media-viewer-whole");
    const attrNode = viewerEl?.querySelector("[data-mid]");
    if (attrNode) {
      const mid = normalizeMid(attrNode.getAttribute("data-mid"));
      const peerId = resolvePeerId(attrNode);
      if (mid !== null && peerId !== null) {
        return { peerId, mid, message: null };
      }
    }
    return null;
  };

  const downloadActiveMediaViewer = () => {
    const target = resolveActiveMediaViewerTarget();
    if (!target) return false;

    const initialMediaInfo = target.message
      ? extractDownloadableMedia(target.message, target.peerId, target.mid)
      : null;

    if (initialMediaInfo) {
      enqueueWebKMediaTask(target.peerId, target.mid, initialMediaInfo);
      return true;
    }

    // Queue immediately so the Downloads card opens on click, then resolve metadata inside executor.
    enqueueWebKMediaTask(target.peerId, target.mid, {
      media: null,
      kind: "document",
      fileName: sanitizeFileName(`media_${formatPeerTag(target.peerId)}_${formatMidTag(target.mid)}`),
      mimeType: "",
      size: null,
      thumb: undefined,
    });
    return true;
  };

  Object.defineProperty(window, Symbol.for("tel-downloader:webk-fallback"), {
    configurable: true,
    enumerable: false,
    value: Object.freeze({ downloadActiveMediaViewer }),
  });

  logger.info("WebK bubble & batch module initialized.");
})();
