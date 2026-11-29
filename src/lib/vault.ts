import { LocalVaultEntry } from '../types';

const CREATOR_TOKEN_KEY = 'mekongreel_creator_token';
const VOTER_ID_KEY = 'mekongreel_voter_id';
const SAVED_IDS_KEY = 'mekongreel_saved_ids';
const AUTHOR_NAME_KEY = 'mekongreel_author_name';

const DB_NAME = 'MekongReelVault';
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
  return localStorage.getItem(AUTHOR_NAME_KEY) || '';
}

export function setSavedAuthorName(name: string): void {
  localStorage.setItem(AUTHOR_NAME_KEY, name.trim());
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
    document.body.removeChild(anchor);
    URL.revokeObjectURL(blobUrl);
  }, 1500);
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
  }
  if (cleanMime.startsWith('video/')) return '.mp4';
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
    return await res.blob();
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
  title?: string;
  mimeType?: string;
  onProgress?: (percent: number) => void;
}): Promise<void> {
  const { videoId, sourceType, externalUrl, title, mimeType, onProgress } =
    options;
  const cleanBase =
    (title || 'mekongreel-video')
      .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
      .trim()
      .slice(0, 60) || 'mekongreel-video';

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

  // 2. External Link (MP4, MOV, WebM, Google Drive, Vimeo, etc.)
  if (!externalUrl) {
    throw new VideoDownloadError('មិនមានតំណភ្ជាប់វីដេអូសម្រាប់ទាញយកទេ។');
  }

  const proxyUrl = `/api/download?url=${encodeURIComponent(externalUrl)}&name=${encodeURIComponent(cleanBase)}`;
  let serverErrorMessage = '';
  let fallbackUrl: string | undefined;

  try {
    const res = await fetch(proxyUrl);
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

    try {
      const errData = (await res.json()) as {
        error?: string;
        fallbackUrl?: string;
      };
      serverErrorMessage = errData.error || '';
      fallbackUrl = errData.fallbackUrl;
    } catch {
      // Ignore JSON parse error
    }
  } catch {
    // Network error on proxy; try direct browser CORS fetch below for direct media
  }

  // Fallback: try direct browser fetch in case CDN allows browser CORS while blocking datacenter IPs
  const parsedInfo = parseVideoLinkInfo(externalUrl);
  if (parsedInfo.provider === 'direct') {
    try {
      const directRes = await fetch(externalUrl);
      if (directRes.ok) {
        const ctype = (
          directRes.headers.get('content-type') || ''
        ).toLowerCase();
        if (!ctype.includes('text/html')) {
          const blob = await readResponseAsBlobWithProgress(
            directRes,
            onProgress
          );
          const ext = getExtFromMimeOrUrl(ctype, externalUrl);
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
      'មិនអាចទាញយកឯកសារវីដេអូដោយផ្ទាល់ពីតំណនេះបានទេ។ អ្នកអាចសាកល្បងបើកប្រភពដើម។',
    fallbackUrl || externalUrl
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
  mediaType: 'video' | 'audio' | 'image' | 'file' | 'webpage';
  directDownloadUrl?: string;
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
  provider: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'direct';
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
          embedUrl: `https://www.youtube.com/embed/${id}`,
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

    // Cloud storage, social video, or direct file extensions (all link types)
    const extMatch = parsed.pathname
      .toLowerCase()
      .match(
        /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|mp3|m4a|wav|ogg|aac|flac|jpg|jpeg|png|webp|gif|svg|pdf|zip|rar|7z|apk|doc|docx|xls|xlsx|ppt|pptx|txt|csv)$/
      );
    const ext = extMatch?.[1]?.toUpperCase();
    const isGoogleHost =
      host === 'storage.googleapis.com' ||
      host === 'commondatastorage.googleapis.com' ||
      host.endsWith('.googleusercontent.com');
    const isXVideoCdn = host === 'video.twimg.com' || host.endsWith('.twimg.com');

    let friendlyLabel = ext ? `ឯកសារ ${ext}` : 'តំណភ្ជាប់ផ្ទាល់';
    if (isXVideoCdn) friendlyLabel = 'Twitter / X MP4';
    else if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) friendlyLabel = 'TikTok';
    else if (host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it') friendlyLabel = 'Reddit';
    else if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) friendlyLabel = 'Dropbox';
    else if (host === 'mediafire.com' || host.endsWith('.mediafire.com')) friendlyLabel = 'MediaFire';
    else if (host === 'streamable.com') friendlyLabel = 'Streamable';
    else if (host === 'github.com' || host === 'raw.githubusercontent.com') friendlyLabel = 'GitHub File';
    else if (isGoogleHost) friendlyLabel = ext ? `Google ${ext}` : 'Google File';
    else if (ext && ['MP4', 'MOV', 'WEBM', 'M4V', 'OGV', 'MKV', 'AVI', '3GP'].includes(ext)) {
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
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRelativeTimeKhmer(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const diffMins = Math.max(0, Math.floor(diffMs / 60000));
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

export function getVideoShareUrl(videoId: string): string {
  return `${window.location.origin}/?v=${encodeURIComponent(videoId)}`;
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

const WATCH_PROGRESS_KEY = 'mekongreel_watch_progress';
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

const WATCH_HISTORY_KEY = 'mekongreel_watch_history';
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


