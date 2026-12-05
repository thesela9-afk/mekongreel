import { LocalVaultEntry, UserProfile, VideoPost } from '../types';
import { downloadHlsStreamToBlob } from './hlsDownloader';

export function is18mhUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === '18mh.net' ||
      host.endsWith('.18mh.net') ||
      host === 'dzuxta.cn' ||
      host.endsWith('.dzuxta.cn')
    );
  } catch {
    return /18mh\.net|dzuxta\.cn/i.test(rawUrl);
  }
}

const CREATOR_TOKEN_KEY = 'cloudvideo2026_creator_token';
const VOTER_ID_KEY = 'cloudvideo2026_voter_id';
const SAVED_IDS_KEY = 'cloudvideo2026_saved_ids';
const AUTHOR_NAME_KEY = 'cloudvideo2026_author_name';
const USER_PROFILE_KEY = 'cloudvideo2026_user_profile';
const FEED_CACHE_KEY = 'cloudvideo2026_feed_cache';
const USER_DELETED_IDS_KEY = 'cloudvideo2026_user_deleted_ids';

const DB_NAME = 'CloudVideo2026Vault';
const DB_VERSION = 1;
const STORE_NAME = 'videos';

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getCreatorToken(): string {
  let token = localStorage.getItem(CREATOR_TOKEN_KEY);
  if (!token) {
    token = generateId();
    localStorage.setItem(CREATOR_TOKEN_KEY, token);
  }
  return token;
}

export function getVoterId(): string {
  let id = localStorage.getItem(VOTER_ID_KEY);
  if (!id) {
    id = generateId();
    localStorage.setItem(VOTER_ID_KEY, id);
  }
  return id;
}

export function getSavedAuthorName(): string {
  return getUserProfile().displayName || localStorage.getItem(AUTHOR_NAME_KEY) || '';
}

export function setSavedAuthorName(name: string): void {
  const clean = name.trim().slice(0, 60);
  localStorage.setItem(AUTHOR_NAME_KEY, clean);
  const current = getUserProfile();
  if (current.displayName !== clean) {
    saveUserProfile({
      ...current,
      displayName: clean,
    });
  }
}

export function getUserProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(USER_PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      return {
        displayName:
          typeof parsed.displayName === 'string' ? parsed.displayName.slice(0, 60) : '',
        avatarUrl:
          typeof parsed.avatarUrl === 'string' ? parsed.avatarUrl : '',
        updatedAt:
          typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      };
    }
  } catch {
    // Ignore storage errors
  }
  return {
    displayName: localStorage.getItem(AUTHOR_NAME_KEY) || '',
    avatarUrl: '',
  };
}

export function saveUserProfile(profile: UserProfile): UserProfile {
  const normalized: UserProfile = {
    displayName: profile.displayName.trim().slice(0, 60),
    avatarUrl: profile.avatarUrl.trim(),
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(USER_PROFILE_KEY, JSON.stringify(normalized));
    localStorage.setItem(AUTHOR_NAME_KEY, normalized.displayName);
  } catch {
    // Ignore storage quota errors
  }
  return normalized;
}

export function getSavedVideoIds(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function toggleSavedVideoId(videoId: string): string[] {
  const current = getSavedVideoIds();
  const next = current.includes(videoId)
    ? current.filter((id) => id !== videoId)
    : [videoId, ...current];
  localStorage.setItem(SAVED_IDS_KEY, JSON.stringify(next));
  return next;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function saveToLocalVault(entry: LocalVaultEntry): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal if browser blocks IndexedDB (e.g. private mode)
  }
}

export async function getAllLocalVaultEntries(): Promise<LocalVaultEntry[]> {
  try {
    const db = await openVaultDb();
    const entries = await new Promise<LocalVaultEntry[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as LocalVaultEntry[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return entries;
  } catch {
    return [];
  }
}

export async function getAllLocalVaultKeys(): Promise<string[]> {
  try {
    const db = await openVaultDb();
    const keys = await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () =>
        resolve(
          Array.isArray(req.result)
            ? req.result.map((k) => String(k))
            : []
        );
      req.onerror = () => reject(req.error);
    });
    db.close();
    return keys;
  } catch {
    return [];
  }
}

export async function getLocalVaultEntriesByIds(
  ids: string[]
): Promise<LocalVaultEntry[]> {
  if (ids.length === 0) return [];
  try {
    const db = await openVaultDb();
    const results = await Promise.all(
      ids.map(
        (id) =>
          new Promise<LocalVaultEntry | null>((resolve) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(id);
            req.onsuccess = () =>
              resolve((req.result as LocalVaultEntry) || null);
            req.onerror = () => resolve(null);
          })
      )
    );
    db.close();
    return results.filter((item): item is LocalVaultEntry => Boolean(item));
  } catch {
    return [];
  }
}

export async function getLocalVaultEntry(
  id: string
): Promise<LocalVaultEntry | null> {
  try {
    const db = await openVaultDb();
    const entry = await new Promise<LocalVaultEntry | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as LocalVaultEntry) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return entry;
  } catch {
    return null;
  }
}

export async function removeFromLocalVault(id: string): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    if (anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    URL.revokeObjectURL(blobUrl);
  }, 60_000);
}

const MIME_TO_EXT_MAP: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
  'video/x-matroska': '.mkv',
  'video/x-m4v': '.m4v',
  'video/x-msvideo': '.avi',
  'video/3gpp': '.3gp',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/x-rar-compressed': '.rar',
  'application/x-7z-compressed': '.7z',
  'application/vnd.android.package-archive': '.apk',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-powerpoint': '.ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'text/plain': '.txt',
  'text/csv': '.csv',
};

function getExtFromMimeOrUrl(mime?: string, url?: string): string {
  const cleanMime = (mime || '').split(';')[0].trim().toLowerCase();
  if (MIME_TO_EXT_MAP[cleanMime]) return MIME_TO_EXT_MAP[cleanMime];
  if (url) {
    const match = url
      .toLowerCase()
      .match(
        /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|mp3|m4a|wav|ogg|aac|flac|jpg|jpeg|png|webp|gif|svg|pdf|zip|rar|7z|apk|doc|docx|xls|xlsx|ppt|pptx|txt|csv)(?:[?#]|$)/
      );
    if (match?.[1]) return `.${match[1]}`;
    if (/\.m3u8(?:[?#]|$)/i.test(url) || /\/media\/m3u8(?:[/?#]|$)/i.test(url)) {
      return '.mp4';
    }
  }
  if (cleanMime.startsWith('video/') || cleanMime.includes('mpegurl')) return '.mp4';
  if (cleanMime.startsWith('audio/')) return '.mp3';
  if (cleanMime.startsWith('image/')) return '.jpg';
  return '';
}

function parseFilenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // Ignore
    }
  }
  const basicMatch = header.match(/filename="([^"]+)"/i);
  return basicMatch?.[1]?.trim() || null;
}

async function readResponseAsBlobWithProgress(
  res: Response,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const totalBytes = Number(res.headers.get('content-length') || 0);
  if (!res.body) {
    const blob = await res.blob();
    if (blob.size === 0) {
      throw new Error('ឯកសារទទេ ឬមិនអាចទាញយកបានទេ។');
    }
    if (totalBytes > 0 && blob.size < totalBytes) {
      throw new Error('ការទាញយកឯកសារមិនទាន់ពេញលេញ (ទំហំមិនគ្រប់)។');
    }
    if (onProgress) onProgress(100);
    return blob;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      if (onProgress && totalBytes > 0) {
        onProgress(Math.min(99, Math.round((loaded / totalBytes) * 100)));
      }
    }
  }
  if (loaded === 0) {
    throw new Error('ឯកសារទទេ ឬមិនអាចទាញយកបានទេ។');
  }
  if (totalBytes > 0 && loaded < totalBytes) {
    throw new Error('ការទាញយកឯកសារមិនទាន់ពេញលេញ (ទំហំមិនគ្រប់)។');
  }
  if (onProgress) onProgress(100);
  const mime = res.headers.get('content-type') || 'video/mp4';
  return new Blob(chunks as BlobPart[], { type: mime });
}

export class VideoDownloadError extends Error {
  fallbackUrl?: string;
  constructor(message: string, fallbackUrl?: string) {
    super(message);
    this.fallbackUrl = fallbackUrl;
  }
}

export async function downloadVideoWithProgress(options: {
  videoId?: string;
  sourceType?: 'upload' | 'record' | 'link';
  externalUrl?: string;
  sourcePageUrl?: string;
  refererUrl?: string;
  preferredIndex?: number;
  title?: string;
  mimeType?: string;
  onProgress?: (percent: number) => void;
}): Promise<void> {
  const {
    videoId,
    sourceType,
    externalUrl,
    sourcePageUrl,
    refererUrl,
    preferredIndex = 0,
    title,
    mimeType,
    onProgress,
  } = options;
  const cleanBase =
    (title || 'cloud-video-2026-video')
      .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
      .trim()
      .slice(0, 60) || 'cloud-video-2026-video';

  // 1. Uploaded or Recorded video stored on server (with IndexedDB backup fallback)
  if (videoId && sourceType !== 'link') {
    try {
      const res = await fetch(
        `/api/videos/${encodeURIComponent(videoId)}/download`
      );
      if (res.ok) {
        const blob = await readResponseAsBlobWithProgress(res, onProgress);
        const dispName = parseFilenameFromDisposition(
          res.headers.get('content-disposition')
        );
        const ext = getExtFromMimeOrUrl(
          res.headers.get('content-type') || mimeType,
          externalUrl
        );
        triggerBlobDownload(blob, dispName || `${cleanBase}${ext}`);
        return;
      }
    } catch {
      // Try IndexedDB fallback below
    }

    const vaultEntry = await getLocalVaultEntry(videoId);
    if (vaultEntry?.videoBlob) {
      const ext = getExtFromMimeOrUrl(vaultEntry.mimeType);
      if (onProgress) onProgress(100);
      triggerBlobDownload(vaultEntry.videoBlob, `${cleanBase}${ext}`);
      return;
    }

    throw new VideoDownloadError(
      'រកមិនឃើញឯកសារវីដេអូសម្រាប់ទាញយកទេ។'
    );
  }

  // 2. External Link (18mh.net, SpankBang, MP4, M3U8, TikTok, X, Google Drive, Vimeo, etc.)
  const primaryInputUrl = sourcePageUrl || externalUrl;
  if (!primaryInputUrl) {
    throw new VideoDownloadError('មិនមានតំណភ្ជាប់វីដេអូសម្រាប់ទាញយកទេ។');
  }

  const effectiveTargetUrl = externalUrl || primaryInputUrl;
  const is18mhLink =
    is18mhUrl(primaryInputUrl) || is18mhUrl(effectiveTargetUrl);
  const effectiveReferer =
    refererUrl || (is18mhLink ? 'https://18mh.net/' : undefined);
  const isM3u8Url =
    /\.m3u8(?:[?#]|$)/i.test(effectiveTargetUrl) ||
    /\/media\/m3u8(?:[/?#]|$)/i.test(effectiveTargetUrl);

  let serverErrorMessage = '';
  let fallbackUrl: string | undefined;

  // 2a. On Web (with Express server), prefer async HLS job prepare/poll for 18mh.net or M3U8 streams
  //     to avoid reverse-proxy request timeouts and get real remux progress (up to 1GB).
  if (!isRunningInAndroidApk() && (is18mhLink || isM3u8Url)) {
    try {
      if (onProgress) onProgress(4);
      const prepRes = await fetch('/api/download/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: sourcePageUrl || effectiveTargetUrl,
          name: cleanBase,
          referer: effectiveReferer,
          index: preferredIndex,
        }),
      });
      if (prepRes.ok) {
        const prepData = (await prepRes.json()) as {
          ok?: boolean;
          mode?: 'job' | 'direct';
          jobId?: string;
          downloadUrl?: string;
          filename?: string;
          error?: string;
        };

        if (prepData.mode === 'direct' && prepData.downloadUrl) {
          const fileRes = await fetch(prepData.downloadUrl);
          if (fileRes.ok) {
            const blob = await readResponseAsBlobWithProgress(fileRes, onProgress);
            const dispName = parseFilenameFromDisposition(
              fileRes.headers.get('content-disposition')
            );
            const ext = getExtFromMimeOrUrl(
              fileRes.headers.get('content-type') || mimeType,
              effectiveTargetUrl
            );
            triggerBlobDownload(blob, dispName || `${cleanBase}${ext}`);
            return;
          }
        } else if (prepData.mode === 'job' && prepData.jobId) {
          let readyDownloadUrl: string | undefined;
          let readyFilename = prepData.filename || `${cleanBase}.mp4`;
          for (let poll = 0; poll < 600; poll++) {
            await new Promise((r) => window.setTimeout(r, 700));
            const stRes = await fetch(
              `/api/download/status/${encodeURIComponent(prepData.jobId)}`
            );
            if (!stRes.ok) break;
            const stData = (await stRes.json()) as {
              status?: 'processing' | 'ready' | 'error';
              progress?: number;
              filename?: string;
              error?: string;
              downloadUrl?: string;
            };
            if (typeof stData.progress === 'number' && onProgress) {
              const mapped = Math.min(88, Math.max(5, Math.round(stData.progress * 0.85)));
              onProgress(mapped);
            }
            if (stData.status === 'ready' && stData.downloadUrl) {
              readyDownloadUrl = stData.downloadUrl;
              if (stData.filename) readyFilename = stData.filename;
              break;
            }
            if (stData.status === 'error') {
              serverErrorMessage = stData.error || '';
              break;
            }
          }

          if (readyDownloadUrl) {
            const fileRes = await fetch(readyDownloadUrl);
            if (fileRes.ok) {
              const blob = await readResponseAsBlobWithProgress(fileRes, (pct) => {
                if (onProgress) onProgress(Math.min(100, 88 + Math.round(pct * 0.12)));
              });
              triggerBlobDownload(blob, readyFilename);
              return;
            }
          }
        }
      } else {
        try {
          const errJson = (await prepRes.json()) as { error?: string };
          if (errJson.error) serverErrorMessage = errJson.error;
        } catch {
          // Ignore
        }
      }
    } catch {
      // Fall through to client-side HLS / proxy fallback
    }
  }

  // 2b. Client-side HLS Segment Downloader & MP4 Remuxer (works in Standalone Android APK AND as Web fallback!)
  if (is18mhLink || isM3u8Url) {
    try {
      let targetStreamUrl = effectiveTargetUrl;
      let streamIsHls = isM3u8Url;
      let streamReferer = effectiveReferer;
      let inspectedTitle = cleanBase;

      if (!streamIsHls || (sourcePageUrl && !isRunningInAndroidApk())) {
        const inspectUrl = sourcePageUrl || effectiveTargetUrl;
        const inspectRes = await fetch(
          `/api/links/inspect?url=${encodeURIComponent(inspectUrl)}`
        );
        if (inspectRes.ok) {
          const inspected = (await inspectRes.json()) as UniversalLinkInspectResponse;
          const chosen =
            inspected.videos?.[preferredIndex] || inspected.videos?.[0];
          if (chosen?.url) {
            targetStreamUrl = chosen.url;
            streamIsHls =
              Boolean(chosen.isHls) ||
              /\.m3u8(?:[?#]|$)/i.test(chosen.url) ||
              /\/media\/m3u8(?:[/?#]|$)/i.test(chosen.url);
            streamReferer = chosen.refererUrl || inspected.refererUrl || streamReferer;
          } else if (inspected.directDownloadUrl) {
            targetStreamUrl = inspected.directDownloadUrl;
            streamIsHls =
              /\.m3u8(?:[?#]|$)/i.test(inspected.directDownloadUrl) ||
              /\/media\/m3u8(?:[/?#]|$)/i.test(inspected.directDownloadUrl);
            streamReferer = inspected.refererUrl || streamReferer;
          }
          if (inspected.title && !title) {
            inspectedTitle =
              inspected.title
                .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
                .trim()
                .slice(0, 60) || cleanBase;
          }
        }
      }

      if (streamIsHls) {
        const hlsResult = await downloadHlsStreamToBlob({
          m3u8Url: targetStreamUrl,
          refererUrl: streamReferer || 'https://18mh.net/',
          onProgress,
        });
        triggerBlobDownload(hlsResult.blob, `${inspectedTitle}${hlsResult.ext}`);
        return;
      }

      if (isRunningInAndroidApk() && targetStreamUrl) {
        const mediaProxyUrl = `/api/media-proxy?url=${encodeURIComponent(targetStreamUrl)}${
          streamReferer ? `&referer=${encodeURIComponent(streamReferer)}` : ''
        }`;
        const directMediaRes = await fetch(mediaProxyUrl);
        if (directMediaRes.ok) {
          const ctype = (
            directMediaRes.headers.get('content-type') || ''
          ).toLowerCase();
          if (!ctype.includes('text/html')) {
            const blob = await readResponseAsBlobWithProgress(
              directMediaRes,
              onProgress
            );
            const ext = getExtFromMimeOrUrl(ctype, targetStreamUrl);
            triggerBlobDownload(blob, `${inspectedTitle}${ext}`);
            return;
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message) {
        serverErrorMessage = serverErrorMessage || err.message;
      }
    }
  }

  // 2c. Standard direct proxy download via /api/download (Web) or /api/links/inspect + /api/media-proxy (APK)
  const refererParam = effectiveReferer
    ? `&referer=${encodeURIComponent(effectiveReferer)}`
    : '';
  const indexParam = preferredIndex > 0 ? `&index=${preferredIndex}` : '';
  const proxyUrl = `/api/download?url=${encodeURIComponent(effectiveTargetUrl)}&name=${encodeURIComponent(cleanBase)}${refererParam}${indexParam}`;

  if (isRunningInAndroidApk()) {
    try {
      let apkTargetUrl = effectiveTargetUrl;
      let apkReferer = effectiveReferer;
      let apkIsHls = isM3u8Url;
      let apkTitle = cleanBase;

      const parsedForApk = parseVideoLinkInfo(sourcePageUrl || effectiveTargetUrl);
      const looksDirectAsset =
        parsedForApk.provider === 'direct' &&
        /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|mp3|m4a|wav|ogg|aac|flac|jpg|jpeg|png|webp|gif|pdf|zip|rar|7z|apk)(?:[?#]|$)/i.test(
          apkTargetUrl
        );

      if (!looksDirectAsset && !apkIsHls) {
        const inspectUrl = sourcePageUrl || effectiveTargetUrl;
        const inspectRes = await fetch(
          `/api/links/inspect?url=${encodeURIComponent(inspectUrl)}&index=${preferredIndex}`
        );
        if (inspectRes.ok) {
          const inspected = (await inspectRes.json()) as UniversalLinkInspectResponse;
          const chosen =
            inspected.videos?.[preferredIndex] || inspected.videos?.[0];
          if (chosen?.url) {
            apkTargetUrl = chosen.url;
            apkIsHls =
              Boolean(chosen.isHls) ||
              /\.m3u8(?:[?#]|$)/i.test(chosen.url) ||
              /\/media\/m3u8(?:[/?#]|$)/i.test(chosen.url);
            apkReferer = chosen.refererUrl || inspected.refererUrl || apkReferer;
          } else if (inspected.directDownloadUrl) {
            apkTargetUrl = inspected.directDownloadUrl;
            apkIsHls =
              /\.m3u8(?:[?#]|$)/i.test(inspected.directDownloadUrl) ||
              /\/media\/m3u8(?:[/?#]|$)/i.test(inspected.directDownloadUrl);
            apkReferer = inspected.refererUrl || apkReferer;
          }
          if (inspected.title && !title) {
            apkTitle =
              inspected.title
                .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
                .trim()
                .slice(0, 60) || cleanBase;
          }
        }
      }

      if (apkIsHls) {
        const hlsResult = await downloadHlsStreamToBlob({
          m3u8Url: apkTargetUrl,
          refererUrl: apkReferer,
          onProgress,
        });
        triggerBlobDownload(hlsResult.blob, `${apkTitle}${hlsResult.ext}`);
        return;
      }

      const apkProxyUrl = `/api/media-proxy?url=${encodeURIComponent(apkTargetUrl)}${
        apkReferer ? `&referer=${encodeURIComponent(apkReferer)}` : ''
      }`;
      const apkRes = await fetch(apkProxyUrl);
      if (apkRes.ok) {
        const ctype = (apkRes.headers.get('content-type') || '').toLowerCase();
        if (!ctype.includes('text/html')) {
          const blob = await readResponseAsBlobWithProgress(apkRes, onProgress);
          const ext = getExtFromMimeOrUrl(ctype || mimeType, apkTargetUrl);
          triggerBlobDownload(blob, `${apkTitle}${ext}`);
          return;
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message) {
        serverErrorMessage = serverErrorMessage || err.message;
      }
    }
  } else {
    try {
      const res = await fetch(proxyUrl);
      if (res.ok) {
        const blob = await readResponseAsBlobWithProgress(res, onProgress);
        const dispName = parseFilenameFromDisposition(
          res.headers.get('content-disposition')
        );
        const ext = getExtFromMimeOrUrl(
          res.headers.get('content-type') || mimeType,
          effectiveTargetUrl
        );
        triggerBlobDownload(blob, dispName || `${cleanBase}${ext}`);
        return;
      }

      try {
        const errData = (await res.json()) as {
          error?: string;
          fallbackUrl?: string;
        };
        serverErrorMessage = errData.error || serverErrorMessage;
        fallbackUrl = errData.fallbackUrl;
      } catch {
        // Ignore JSON parse error
      }
    } catch {
      // Network error on proxy; try direct browser CORS fetch below for direct media
    }
  }

  // 2d. Direct browser/APK CORS fetch fallback for non-HLS direct assets
  const parsedInfo = parseVideoLinkInfo(effectiveTargetUrl);
  if (parsedInfo.provider === 'direct' && !isM3u8Url) {
    try {
      const directRes = await fetch(effectiveTargetUrl);
      if (directRes.ok) {
        const ctype = (
          directRes.headers.get('content-type') || ''
        ).toLowerCase();
        if (!ctype.includes('text/html') && !ctype.includes('mpegurl')) {
          const blob = await readResponseAsBlobWithProgress(
            directRes,
            onProgress
          );
          const ext = getExtFromMimeOrUrl(ctype, effectiveTargetUrl);
          triggerBlobDownload(blob, `${cleanBase}${ext}`);
          return;
        }
      }
    } catch {
      // CORS blocked direct fetch
    }
  }

  throw new VideoDownloadError(
    serverErrorMessage ||
      (is18mhLink
        ? 'មិនអាចទាញយកវីដេអូ 18mh.net នេះបានភ្លាមៗទេ។ សូមចុចព្យាយាមម្ដងទៀត។'
        : 'មិនអាចទាញយកឯកសារវីដេអូដោយផ្ទាល់ពីតំណនេះបានទេ។'),
    is18mhLink ? undefined : fallbackUrl || effectiveTargetUrl
  );
}

export async function extractVideoMetadataAndThumbnail(
  file: Blob
): Promise<{ durationSeconds?: number; thumbnailBlob?: Blob }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (result: { durationSeconds?: number; thumbnailBlob?: Blob }) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(result);
    };

    const timeout = window.setTimeout(() => {
      finish({});
    }, 6000);

    video.onloadedmetadata = () => {
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration)
          : undefined;
      const seekTime = duration && duration > 2 ? Math.min(1.5, duration * 0.25) : 0.1;
      try {
        video.currentTime = seekTime;
      } catch {
        window.clearTimeout(timeout);
        finish({ durationSeconds: duration });
      }
    };

    video.onseeked = () => {
      window.clearTimeout(timeout);
      const duration =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration)
          : undefined;
      try {
        const w = video.videoWidth || 1280;
        const h = video.videoHeight || 720;
        const maxWidth = 960;
        const scale = w > maxWidth ? maxWidth / w : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish({ durationSeconds: duration });
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            finish({ durationSeconds: duration, thumbnailBlob: blob || undefined });
          },
          'image/jpeg',
          0.84
        );
      } catch {
        finish({ durationSeconds: duration });
      }
    };

    video.onerror = () => {
      window.clearTimeout(timeout);
      finish({});
    };

    video.src = url;
  });
}

export function getYoutubeThumbnail(videoUrl: string): string | undefined {
  try {
    const parsed = new URL(videoUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    let id: string | null = null;
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      if (
        parsed.pathname.startsWith('/shorts/') ||
        parsed.pathname.startsWith('/live/') ||
        parsed.pathname.startsWith('/embed/')
      ) {
        id = parsed.pathname.split('/')[2] || null;
      } else {
        id = parsed.searchParams.get('v');
      }
    } else if (host === 'youtu.be') {
      id = parsed.pathname.replace(/^\//, '').split('/')[0]?.trim() || null;
    }
    if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
      return `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
    }
  } catch {
    // Ignore
  }
  return undefined;
}

export interface XResolvedVideoItem {
  url: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  quality?: string;
  label?: string;
  format?: string;
  isHls?: boolean;
  refererUrl?: string;
}

export interface XResolveResponse {
  ok: boolean;
  tweetId?: string;
  expandedUrl?: string;
  embedUrl?: string;
  directVideoUrl?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  title?: string;
  authorName?: string;
  videos?: XResolvedVideoItem[];
}

export interface UniversalLinkInspectResponse {
  ok: boolean;
  expandedUrl: string;
  providerLabel: string;
  embedProvider?: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'spankbang' | 'pornhub' | 'direct';
  mediaType: 'video' | 'audio' | 'image' | 'file' | 'webpage';
  directDownloadUrl?: string;
  refererUrl?: string;
  embedUrl?: string;
  thumbnailUrl?: string;
  title?: string;
  authorName?: string;
  videos?: XResolvedVideoItem[];
  fileName?: string;
  contentType?: string;
}

export interface ParsedVideoLinkInfo {
  valid: boolean;
  provider: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'spankbang' | 'pornhub' | 'direct';
  label: string;
  embedUrl?: string;
  thumbnailUrl?: string;
  tweetId?: string;
  videoIndex?: number;
  extension?: string;
}

export function parseVideoLinkInfo(rawUrl: string): ParsedVideoLinkInfo {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, provider: 'direct', label: '' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, provider: 'direct', label: '' };
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    // Pornhub (view_video.php?viewkey=..., /embed/..., /shorties/..., regional subdomains)
    if (
      host === 'pornhub.com' ||
      host.endsWith('.pornhub.com') ||
      host === 'pornhubpremium.com' ||
      host === 'pornhub.org' ||
      host.endsWith('.pornhub.org')
    ) {
      const viewkey =
        parsed.searchParams.get('viewkey') ||
        parsed.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{5,40})/i)?.[1];
      return {
        valid: true,
        provider: 'pornhub',
        label: 'Pornhub',
        embedUrl:
          viewkey && /^[a-zA-Z0-9_-]{5,40}$/.test(viewkey)
            ? `https://www.pornhub.com/embed/${viewkey}`
            : undefined,
      };
    }

    // SpankBang (standard video, embed, playlist, short link, mobile & regional subdomains)
    if (
      host === 'spankbang.com' ||
      host.endsWith('.spankbang.com') ||
      host === 'spank.bang'
    ) {
      const videoMatch = parsed.pathname.match(/^\/([a-zA-Z0-9]+)\/(?:video|embed)(?:\/|$)/i);
      const playlistMatch = parsed.pathname.match(/^\/([a-zA-Z0-9]+)-[a-zA-Z0-9]+\/playlist(?:\/|$)/i);
      const shortMatch = parsed.pathname.match(/^\/s\/([a-zA-Z0-9]+)(?:\/|$)/i);
      const videoId = videoMatch?.[1] || playlistMatch?.[1] || shortMatch?.[1];
      return {
        valid: true,
        provider: 'spankbang',
        label: 'SpankBang',
        embedUrl:
          videoId && !shortMatch
            ? `https://spankbang.com/${videoId}/embed/`
            : undefined,
      };
    }

    // YouTube
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com' ||
      host === 'youtu.be'
    ) {
      let id: string | null = null;
      if (host === 'youtu.be') {
        id = parsed.pathname.replace(/^\//, '').split('/')[0]?.trim() || null;
      } else if (
        parsed.pathname.startsWith('/shorts/') ||
        parsed.pathname.startsWith('/live/') ||
        parsed.pathname.startsWith('/embed/')
      ) {
        id = parsed.pathname.split('/')[2] || null;
      } else {
        id = parsed.searchParams.get('v');
      }
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return {
          valid: true,
          provider: 'youtube',
          label: 'YouTube',
          embedUrl: `https://www.youtube.com/embed/${id}?playsinline=1&rel=0`,
          thumbnailUrl: `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
        };
      }
    }

    // Vimeo
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const idIndex = parts.findIndex((p) => /^\d{4,16}$/.test(p));
      if (idIndex !== -1) {
        const id = parts[idIndex];
        const pathHash =
          parts[idIndex + 1] && /^[a-zA-Z0-9]{6,20}$/.test(parts[idIndex + 1])
            ? parts[idIndex + 1]
            : null;
        const queryHash = parsed.searchParams.get('h');
        const hash =
          pathHash ||
          (queryHash && /^[a-zA-Z0-9]{6,20}$/.test(queryHash) ? queryHash : null);
        return {
          valid: true,
          provider: 'vimeo',
          label: 'Vimeo',
          embedUrl: hash
            ? `https://player.vimeo.com/video/${id}?h=${hash}`
            : `https://player.vimeo.com/video/${id}`,
        };
      }
    }

    // Google Drive
    if (host === 'drive.google.com' || host === 'docs.google.com') {
      let fileId: string | null = null;
      const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,80})/);
      if (fileMatch?.[1]) {
        fileId = fileMatch[1];
      } else {
        const idParam = parsed.searchParams.get('id');
        if (idParam && /^[a-zA-Z0-9_-]{10,80}$/.test(idParam)) {
          fileId = idParam;
        }
      }
      if (fileId) {
        return {
          valid: true,
          provider: 'google_drive',
          label: 'Google Drive',
          embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
        };
      }
    }

    // t.co short links from Twitter / X
    if (host === 't.co' && parsed.pathname.replace(/^\//, '').length >= 4) {
      return {
        valid: true,
        provider: 'x',
        label: 'Twitter / X (t.co)',
      };
    }

    // X.com / Twitter status & mirror links
    if (
      host === 'x.com' ||
      host === 'mobile.x.com' ||
      host === 'm.x.com' ||
      host === 'twitter.com' ||
      host === 'mobile.twitter.com' ||
      host === 'm.twitter.com' ||
      host === 'fxtwitter.com' ||
      host === 'api.fxtwitter.com' ||
      host === 'vxtwitter.com' ||
      host === 'api.vxtwitter.com' ||
      host === 'fixupx.com' ||
      host === 'fixvx.com' ||
      host === 'twittpr.com' ||
      host === 'xcancel.com' ||
      host === 'nitter.net' ||
      host === 'nitter.poast.org' ||
      host === 'nitter.privacydev.net' ||
      host === 'platform.twitter.com'
    ) {
      const statusMatch = parsed.pathname.match(/\/status(?:es)?\/(\d{1,25})/);
      const queryId =
        host === 'platform.twitter.com' ? parsed.searchParams.get('id') : null;
      const tweetId =
        statusMatch?.[1] ||
        (queryId && /^\d{1,25}$/.test(queryId) ? queryId : undefined);
      if (tweetId) {
        const vidIndexMatch = parsed.pathname.match(/\/video\/(\d+)/i);
        const videoIndex = vidIndexMatch?.[1]
          ? Math.max(0, Number(vidIndexMatch[1]) - 1)
          : 0;
        return {
          valid: true,
          provider: 'x',
          label: 'Twitter / X',
          tweetId,
          videoIndex,
          embedUrl: `https://platform.twitter.com/embed/Tweet.html?id=${tweetId}&dnt=true`,
        };
      }
    }

    // Cloud storage, social video, HLS, or direct file extensions (all link types)
    const extMatch = parsed.pathname
      .toLowerCase()
      .match(
        /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|m3u8|mp3|m4a|wav|ogg|aac|flac|jpg|jpeg|png|webp|gif|gifv|svg|pdf|zip|rar|7z|apk|doc|docx|xls|xlsx|ppt|pptx|txt|csv)$/
      );
    const ext = extMatch?.[1]?.toUpperCase();
    const isGoogleHost =
      host === 'storage.googleapis.com' ||
      host === 'commondatastorage.googleapis.com' ||
      host.endsWith('.googleusercontent.com');
    const isXVideoCdn = host === 'video.twimg.com' || host.endsWith('.twimg.com');

    let friendlyLabel = ext ? `ឯកសារ ${ext}` : 'តំណភ្ជាប់ផ្ទាល់';
    if (isXVideoCdn) friendlyLabel = 'Twitter / X MP4';
    else if (
      host === '18mh.net' ||
      host.endsWith('.18mh.net') ||
      host === 'dzuxta.cn' ||
      host.endsWith('.dzuxta.cn')
    ) {
      friendlyLabel = parsed.pathname.includes('/media/m3u8')
        ? '18mh.net (HLS → MP4)'
        : '18mh.net';
    } else if (host.endsWith('sb-cd.com') || host.endsWith('sb-cdn.com')) friendlyLabel = 'SpankBang CDN';
    else if (host.endsWith('phncdn.com')) friendlyLabel = 'Pornhub CDN';
    else if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) friendlyLabel = 'TikTok';
    else if (host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch') friendlyLabel = 'Facebook';
    else if (host === 'instagram.com' || host.endsWith('.instagram.com') || host === 'instagr.am') friendlyLabel = 'Instagram';
    else if (host === 'threads.net' || host.endsWith('.threads.net')) friendlyLabel = 'Threads';
    else if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com') || host === 'dai.ly') friendlyLabel = 'Dailymotion';
    else if (host === 'pornhub.com' || host.endsWith('.pornhub.com')) friendlyLabel = 'Pornhub';
    else if (host === 'xvideos.com' || host.endsWith('.xvideos.com') || host === 'xnxx.com' || host.endsWith('.xnxx.com')) friendlyLabel = host.includes('xnxx') ? 'XNXX' : 'XVideos';
    else if (host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it') friendlyLabel = 'Reddit';
    else if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) friendlyLabel = 'Dropbox';
    else if (host === 'mediafire.com' || host.endsWith('.mediafire.com')) friendlyLabel = 'MediaFire';
    else if (host === 'pixeldrain.com') friendlyLabel = 'Pixeldrain';
    else if (host === 'streamable.com') friendlyLabel = 'Streamable';
    else if (host === 'imgur.com' || host.endsWith('.imgur.com')) friendlyLabel = 'Imgur';
    else if (host === 'github.com' || host === 'raw.githubusercontent.com') friendlyLabel = 'GitHub File';
    else if (isGoogleHost) friendlyLabel = ext ? `Google ${ext}` : 'Google File';
    else if (ext === 'M3U8' || parsed.pathname.includes('/media/m3u8')) friendlyLabel = 'HLS Stream (M3U8 → MP4)';
    else if (ext && ['MP4', 'MOV', 'WEBM', 'M4V', 'OGV', 'MKV', 'AVI', '3GP', 'GIFV'].includes(ext)) {
      friendlyLabel = `វីដេអូ ${ext}`;
    } else if (ext && ['MP3', 'M4A', 'WAV', 'OGG', 'AAC', 'FLAC'].includes(ext)) {
      friendlyLabel = `សំឡេង ${ext}`;
    } else if (ext && ['JPG', 'JPEG', 'PNG', 'WEBP', 'GIF', 'SVG'].includes(ext)) {
      friendlyLabel = `រូបភាព ${ext}`;
    }

    return {
      valid: true,
      provider: 'direct',
      label: friendlyLabel,
      extension: ext,
    };
  } catch {
    return { valid: false, provider: 'direct', label: '' };
  }
}

export function formatDuration(seconds?: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRelativeTimeKhmer(
  isoDate: string,
  lang: 'km' | 'en' = 'km'
): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const diffMins = Math.max(0, Math.floor(diffMs / 60000));
  if (lang === 'en') {
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    return new Date(isoDate).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
  if (diffMins < 1) return 'ទើបបង្ហោះ';
  if (diffMins < 60) return `${diffMins} នាទីមុន`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} ម៉ោងមុន`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays} ថ្ងៃមុន`;
  return new Date(isoDate).toLocaleDateString('km-KH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function isRunningInAndroidApk(): boolean {
  if (typeof window === 'undefined') return false;
  if (navigator.userAgent.includes('CloudVideo2026APK')) return true;
  return Boolean(
    (window as unknown as { CloudVideo2026Android?: { isNativeApk?: () => boolean } })
      .CloudVideo2026Android?.isNativeApk?.()
  );
}

export function getPublicAppOrigin(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin;
}

export function getVideoShareUrl(videoId: string): string {
  return `${getPublicAppOrigin()}/?v=${encodeURIComponent(videoId)}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand when Clipboard API is restricted
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function copyVideoShareLink(videoId: string): Promise<boolean> {
  return copyTextToClipboard(getVideoShareUrl(videoId));
}

export interface WatchProgressEntry {
  currentTime: number;
  duration: number;
  progress: number;
  updatedAt: number;
}

const WATCH_PROGRESS_KEY = 'cloudvideo2026_watch_progress';
const MAX_WATCH_PROGRESS_ENTRIES = 200;

function readWatchProgressStore(): Record<string, WatchProgressEntry> {
  try {
    const raw = localStorage.getItem(WATCH_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, WatchProgressEntry>;
  } catch {
    return {};
  }
}

function writeWatchProgressStore(store: Record<string, WatchProgressEntry>): void {
  try {
    const keys = Object.keys(store);
    if (keys.length > MAX_WATCH_PROGRESS_ENTRIES) {
      const sorted = keys.sort(
        (a, b) => (store[b]?.updatedAt || 0) - (store[a]?.updatedAt || 0)
      );
      const pruned: Record<string, WatchProgressEntry> = {};
      for (const k of sorted.slice(0, MAX_WATCH_PROGRESS_ENTRIES)) {
        pruned[k] = store[k];
      }
      localStorage.setItem(WATCH_PROGRESS_KEY, JSON.stringify(pruned));
      return;
    }
    localStorage.setItem(WATCH_PROGRESS_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function getAllWatchProgressMap(): Record<string, number> {
  const store = readWatchProgressStore();
  const map: Record<string, number> = {};
  for (const [id, entry] of Object.entries(store)) {
    if (entry && typeof entry.progress === 'number' && Number.isFinite(entry.progress)) {
      map[id] = Math.min(100, Math.max(0, Math.round(entry.progress)));
    }
  }
  return map;
}

export function getVideoWatchProgress(videoId: string): WatchProgressEntry | null {
  const store = readWatchProgressStore();
  const entry = store[videoId];
  if (!entry || typeof entry.progress !== 'number') return null;
  return entry;
}

export function saveVideoWatchProgress(
  videoId: string,
  currentTime: number,
  duration: number
): number {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) {
    return 0;
  }
  const safeCurrent = Math.max(0, Math.min(currentTime, duration));
  let pct = Math.round((safeCurrent / duration) * 100);
  if (pct >= 97 || (duration > 5 && duration - safeCurrent <= 1.5)) {
    pct = 100;
  }
  pct = Math.min(100, Math.max(0, pct));

  const store = readWatchProgressStore();
  store[videoId] = {
    currentTime: pct === 100 ? duration : safeCurrent,
    duration,
    progress: pct,
    updatedAt: Date.now(),
  };
  writeWatchProgressStore(store);
  return pct;
}

export function removeVideoWatchProgress(videoId: string): void {
  const store = readWatchProgressStore();
  if (videoId in store) {
    delete store[videoId];
    writeWatchProgressStore(store);
  }
}

export function removeSavedVideoId(videoId: string): string[] {
  const current = getSavedVideoIds();
  const next = current.filter((id) => id !== videoId);
  try {
    localStorage.setItem(SAVED_IDS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export interface WatchHistoryEntry {
  videoId: string;
  watchedAt: number;
}

const WATCH_HISTORY_KEY = 'cloudvideo2026_watch_history';
const MAX_WATCH_HISTORY_ENTRIES = 200;

export function getWatchHistoryEntries(): WatchHistoryEntry[] {
  try {
    const raw = localStorage.getItem(WATCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is WatchHistoryEntry =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as WatchHistoryEntry).videoId === 'string' &&
          typeof (item as WatchHistoryEntry).watchedAt === 'number'
      )
      .slice(0, MAX_WATCH_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

function writeWatchHistoryEntries(entries: WatchHistoryEntry[]): void {
  try {
    localStorage.setItem(
      WATCH_HISTORY_KEY,
      JSON.stringify(entries.slice(0, MAX_WATCH_HISTORY_ENTRIES))
    );
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function recordWatchHistory(videoId: string): WatchHistoryEntry[] {
  const existing = getWatchHistoryEntries().filter((e) => e.videoId !== videoId);
  const next = [{ videoId, watchedAt: Date.now() }, ...existing].slice(
    0,
    MAX_WATCH_HISTORY_ENTRIES
  );
  writeWatchHistoryEntries(next);
  return next;
}

export function removeWatchHistoryItem(videoId: string): WatchHistoryEntry[] {
  const next = getWatchHistoryEntries().filter((e) => e.videoId !== videoId);
  writeWatchHistoryEntries(next);
  return next;
}

export function clearWatchHistory(): WatchHistoryEntry[] {
  try {
    localStorage.removeItem(WATCH_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function getCachedVideosFeed(): VideoPost[] {
  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is VideoPost =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as VideoPost).id === 'string' &&
        typeof (item as VideoPost).videoUrl === 'string'
    );
  } catch {
    return [];
  }
}

export function setCachedVideosFeed(videos: VideoPost[]): void {
  try {
    const compact = videos.slice(0, 120).map((v) => ({
      ...v,
      comments: Array.isArray(v.comments) ? v.comments.slice(0, 20) : [],
    }));
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors
  }
}

export function getUserDeletedIds(): string[] {
  try {
    const raw = localStorage.getItem(USER_DELETED_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
}

export function markUserDeletedId(videoId: string): void {
  try {
    const next = Array.from(new Set([videoId, ...getUserDeletedIds()])).slice(0, 300);
    localStorage.setItem(USER_DELETED_IDS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

export interface VideoTimestampBookmark {
  id: string;
  seconds: number;
  note: string;
  createdAt: string;
}

const TIMESTAMPS_STORAGE_KEY = 'cloudvideo2026_video_timestamps';
const MAX_TIMESTAMPS_PER_VIDEO = 100;

export function formatTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function parseTimestampInput(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 0 ? Math.floor(num) : null;
  }
  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) {
    return null;
  }
  const nums = parts.map(Number);
  if (nums.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

function readTimestampsStore(): Record<string, VideoTimestampBookmark[]> {
  try {
    const raw = localStorage.getItem(TIMESTAMPS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, VideoTimestampBookmark[]>;
  } catch {
    return {};
  }
}

function writeTimestampsStore(store: Record<string, VideoTimestampBookmark[]>): void {
  try {
    localStorage.setItem(TIMESTAMPS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

export function getVideoTimestamps(videoId: string): VideoTimestampBookmark[] {
  const store = readTimestampsStore();
  const list = store[videoId];
  if (!Array.isArray(list)) return [];
  return [...list]
    .filter(
      (item): item is VideoTimestampBookmark =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.seconds === 'number' &&
        typeof item.note === 'string'
    )
    .sort((a, b) => a.seconds - b.seconds);
}

export function addVideoTimestamp(
  videoId: string,
  seconds: number,
  note: string
): VideoTimestampBookmark[] {
  const store = readTimestampsStore();
  const existing = getVideoTimestamps(videoId);
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const cleanNote = note.trim().slice(0, 200) || `ចំណាំត្រង់ ${formatTimestamp(safeSeconds)}`;
  const entry: VideoTimestampBookmark = {
    id: generateId(),
    seconds: safeSeconds,
    note: cleanNote,
    createdAt: new Date().toISOString(),
  };
  const next = [...existing, entry]
    .sort((a, b) => a.seconds - b.seconds)
    .slice(0, MAX_TIMESTAMPS_PER_VIDEO);
  store[videoId] = next;
  writeTimestampsStore(store);
  return next;
}

export function removeVideoTimestamp(
  videoId: string,
  bookmarkId: string
): VideoTimestampBookmark[] {
  const store = readTimestampsStore();
  const next = getVideoTimestamps(videoId).filter((item) => item.id !== bookmarkId);
  if (next.length === 0) {
    delete store[videoId];
  } else {
    store[videoId] = next;
  }
  writeTimestampsStore(store);
  return next;
}

const vaultObjectUrlCache = new Map<string, string>();

export function getVaultBlobObjectUrl(
  key: string,
  blob?: Blob
): string | undefined {
  if (!blob || blob.size === 0) return undefined;
  const cached = vaultObjectUrlCache.get(key);
  if (cached) return cached;
  try {
    const url = URL.createObjectURL(blob);
    vaultObjectUrlCache.set(key, url);
    return url;
  } catch {
    return undefined;
  }
}

export async function ensurePersistentStorage(): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      const already = await navigator.storage.persisted?.();
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported browsers
  }
  return false;
}

export async function saveVideoPostToVault(
  video: VideoPost,
  options?: {
    cacheMediaBlob?: boolean;
    markSaved?: boolean;
  }
): Promise<LocalVaultEntry | null> {
  void ensurePersistentStorage();
  const existing = await getLocalVaultEntry(video.id);

  let videoBlob = existing?.videoBlob;
  let thumbnailBlob = existing?.thumbnailBlob;

  const shouldFetchVideo =
    Boolean(options?.cacheMediaBlob) &&
    !videoBlob &&
    (video.sourceType !== 'link' || video.embedProvider === 'direct') &&
    (!video.fileSize || video.fileSize <= 110 * 1024 * 1024);

  if (shouldFetchVideo) {
    const fetchCandidates =
      video.sourceType !== 'link'
        ? [`/api/videos/${encodeURIComponent(video.id)}/download`]
        : [
            `/api/media-proxy?url=${encodeURIComponent(video.videoUrl)}`,
            video.videoUrl,
          ];
    for (const url of fetchCandidates) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const ctype = (res.headers.get('content-type') || '').toLowerCase();
        if (ctype.includes('text/html')) continue;
        const clen = Number(res.headers.get('content-length') || 0);
        if (clen > 110 * 1024 * 1024) break;
        const blob = await res.blob();
        if (blob.size > 1024 && blob.size <= 110 * 1024 * 1024) {
          videoBlob = blob;
          break;
        }
      } catch {
        // Non-fatal; metadata is still preserved
      }
    }
  }

  if (!thumbnailBlob && video.thumbnailUrl && video.thumbnailUrl.startsWith('/uploads/')) {
    try {
      const tRes = await fetch(video.thumbnailUrl);
      if (tRes.ok) {
        const tBlob = await tRes.blob();
        if (tBlob.size > 128 && tBlob.size < 5 * 1024 * 1024) {
          thumbnailBlob = tBlob;
        }
      }
    } catch {
      // Non-fatal
    }
  }

  const entry: LocalVaultEntry = {
    id: video.id,
    title: video.title,
    description: video.description || '',
    category: video.category,
    authorName: video.authorName || 'អ្នកបង្កើតវីដេអូ',
    sourceType: video.sourceType,
    videoUrl:
      video.videoUrl && !video.videoUrl.startsWith('blob:')
        ? video.videoUrl
        : existing?.videoUrl || video.videoUrl,
    embedUrl: video.embedUrl,
    embedProvider: video.embedProvider,
    thumbnailUrl:
      video.thumbnailUrl && !video.thumbnailUrl.startsWith('blob:')
        ? video.thumbnailUrl
        : existing?.thumbnailUrl || video.thumbnailUrl,
    durationSeconds: video.durationSeconds,
    mimeType: videoBlob?.type || video.mimeType || existing?.mimeType,
    fileSize: videoBlob?.size || video.fileSize || existing?.fileSize,
    videoBlob,
    thumbnailBlob,
    views: video.views,
    likes: video.likes,
    likedBy: video.likedBy,
    comments: video.comments,
    savedToVault:
      typeof options?.markSaved === 'boolean'
        ? options.markSaved
        : existing?.savedToVault,
    createdAt: video.createdAt,
    updatedAt: video.updatedAt,
    creatorToken:
      existing?.creatorToken ||
      (video.isOwner ? getCreatorToken() : 'saved-vault-copy'),
  };

  await saveToLocalVault(entry);
  return entry;
}

export function vaultEntryToVideoPost(
  entry: LocalVaultEntry,
  currentCreatorToken: string
): VideoPost {
  const localVideoUrl = getVaultBlobObjectUrl(`v:${entry.id}`, entry.videoBlob);
  const localThumbUrl = getVaultBlobObjectUrl(
    `t:${entry.id}`,
    entry.thumbnailBlob
  );
  const resolvedVideoUrl =
    entry.sourceType === 'link'
      ? localVideoUrl || entry.videoUrl || ''
      : localVideoUrl || entry.videoUrl || '';

  return {
    id: entry.id,
    title: entry.title,
    description: entry.description || '',
    category: entry.category,
    authorName: entry.authorName || 'អ្នកបង្កើតវីដេអូ',
    sourceType: entry.sourceType,
    videoUrl: resolvedVideoUrl,
    embedUrl: entry.embedUrl,
    embedProvider: entry.embedProvider,
    thumbnailUrl: localThumbUrl || entry.thumbnailUrl,
    mimeType: entry.mimeType,
    fileSize: entry.fileSize,
    durationSeconds: entry.durationSeconds,
    views: entry.views ?? 0,
    likes: entry.likes ?? 0,
    likedBy: Array.isArray(entry.likedBy) ? entry.likedBy : [],
    comments: Array.isArray(entry.comments) ? entry.comments : [],
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt || entry.createdAt,
    isOwner: entry.creatorToken === currentCreatorToken,
  };
}

export function exportVaultBackupJson(
  videos: VideoPost[],
  savedIds: string[]
): string {
  const payload = {
    app: 'Cloud Video 2026',
    version: 1,
    exportedAt: new Date().toISOString(),
    savedIds,
    videos: videos.map((v) => ({
      ...v,
      comments: Array.isArray(v.comments) ? v.comments.slice(0, 50) : [],
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseVaultBackupJson(rawText: string): {
  videos: VideoPost[];
  savedIds: string[];
} | null {
  try {
    const parsed = JSON.parse(rawText) as {
      videos?: unknown;
      savedIds?: unknown;
    };
    if (!parsed || !Array.isArray(parsed.videos)) return null;
    const validVideos = parsed.videos.filter(
      (v): v is VideoPost =>
        Boolean(v) &&
        typeof v === 'object' &&
        typeof (v as VideoPost).id === 'string' &&
        typeof (v as VideoPost).title === 'string' &&
        typeof (v as VideoPost).videoUrl === 'string'
    );
    const savedIds = Array.isArray(parsed.savedIds)
      ? parsed.savedIds.filter((id): id is string => typeof id === 'string')
      : validVideos.map((v) => v.id);
    return { videos: validVideos, savedIds };
  } catch {
    return null;
  }
}




