import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  APK_MIN_SDK,
  APK_TARGET_SDK,
  APK_VERSION_NAME,
  buildSignedAndroidApk,
  canBuildOrRepackAndroidApk,
} from './androidApkBuilder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const APP_DIST_DIR = path.resolve(DATA_DIR, 'app');
const APK_FILE_PATH = path.resolve(APP_DIST_DIR, 'Cloud-Video-2026.apk');
const APK_META_PATH = path.resolve(APP_DIST_DIR, 'apk-meta.json');
const APK_KEYSTORE_PATH = path.resolve(APP_DIST_DIR, 'cloudvideo2026.jks');
const STANDALONE_APK_ORIGIN = 'https://app.cloudvideo2026.local';
const DB_PATH = path.resolve(DATA_DIR, 'videos.json');
const DB_BACKUP_PATH = path.resolve(DATA_DIR, 'videos.backup.json');
const DB_UPLOAD_MIRROR_PATH = path.resolve(UPLOADS_DIR, '.videos-registry.json');
const DB_APP_MIRROR_PATH = path.resolve(APP_DIST_DIR, 'videos-registry.json');
const DELETED_IDS_UPLOAD_PATH = path.resolve(UPLOADS_DIR, '.deleted-video-ids.json');
const DELETED_IDS_APP_PATH = path.resolve(APP_DIST_DIR, 'deleted-video-ids.json');
const MESSAGES_DB_PATH = path.resolve(DATA_DIR, 'messages.json');
const MESSAGES_BACKUP_PATH = path.resolve(DATA_DIR, 'messages.backup.json');
const MESSAGES_UPLOAD_MIRROR_PATH = path.resolve(UPLOADS_DIR, '.messages-registry.json');
const MESSAGES_APP_MIRROR_PATH = path.resolve(APP_DIST_DIR, 'messages-registry.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(APP_DIST_DIR, { recursive: true });

interface StoredComment {
  id: string;
  authorName: string;
  authorAvatar?: string;
  text: string;
  createdAt: string;
}

interface StoredVideo {
  id: string;
  title: string;
  description: string;
  category: string;
  authorName: string;
  sourceType: 'upload' | 'record' | 'link';
  videoUrl: string;
  videoFilename?: string;
  thumbnailUrl?: string;
  thumbnailFilename?: string;
  embedUrl?: string;
  embedProvider?: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'spankbang' | 'pornhub' | 'direct';
  mimeType?: string;
  fileSize?: number;
  durationSeconds?: number;
  views: number;
  likes: number;
  likedBy: string[];
  comments: StoredComment[];
  ownerTokenHash: string;
  createdAt: string;
  updatedAt: string;
}

interface DatabaseSchema {
  videos: StoredVideo[];
}

interface StoredMessage {
  id: string;
  senderName: string;
  senderAvatar?: string;
  recipientName?: string;
  text: string;
  videoId?: string;
  videoTitle?: string;
  videoUrl?: string;
  thumbnailUrl?: string;
  embedUrl?: string;
  embedProvider?: StoredVideo['embedProvider'];
  replyToId?: string;
  replyToSender?: string;
  replyToText?: string;
  likes: number;
  likedBy: string[];
  ownerTokenHash: string;
  createdAt: string;
}

interface MessagesDatabaseSchema {
  messages: StoredMessage[];
}

const ALLOWED_CATEGORIES = new Set([
  'វីដេអូខ្លី',
  'តន្ត្រី',
  'អប់រំ',
  'កម្សាន្ត',
  'បច្ចេកវិទ្យា',
  'ទេសចរណ៍',
]);

const MAX_UPLOAD_VIDEO_BYTES = 1000 * 1024 * 1024 * 1024; // 1000 GB

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
  'video/x-matroska': '.mkv',
  'video/x-m4v': '.m4v',
  'video/3gpp': '.3gp',
  'video/3gpp2': '.3g2',
  'video/x-msvideo': '.avi',
  'video/avi': '.avi',
  'video/msvideo': '.avi',
  'video/x-ms-wmv': '.wmv',
  'video/mpeg': '.mpeg',
  'video/x-flv': '.flv',
  'video/mp2t': '.ts',
  'video/divx': '.divx',
  'application/mp4': '.mp4',
  'application/x-matroska': '.mkv',
};

const SUPPORTED_VIDEO_EXTS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.ogv',
  '.mkv',
  '.m4v',
  '.3gp',
  '.3g2',
  '.avi',
  '.flv',
  '.ts',
  '.mts',
  '.m2ts',
  '.wmv',
  '.mpg',
  '.mpeg',
  '.vob',
  '.divx',
]);

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/avif': '.avif',
};

const SUPPORTED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif']);

const ANY_MIME_TO_EXT: Record<string, string> = {
  ...VIDEO_MIME_TO_EXT,
  'video/mp2t': '.ts',
  'video/3gpp': '.3gp',
  'video/x-msvideo': '.avi',
  'application/mp4': '.mp4',
  ...IMAGE_MIME_TO_EXT,
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.weba',
  'audio/flac': '.flac',
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/x-rar-compressed': '.rar',
  'application/vnd.rar': '.rar',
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
  'application/json': '.json',
};

const DOWNLOADABLE_EXT_RE =
  /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|mp3|m4a|wav|ogg|aac|flac|jpg|jpeg|png|webp|gif|svg|pdf|zip|rar|7z|apk|doc|docx|xls|xlsx|ppt|pptx|txt|csv)$/i;

function getRequestOrigin(req: Request): string {
  const configured = sanitizeText(process.env.APP_URL, 300).replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  const rawProto = req.header('x-forwarded-proto') || req.protocol || 'https';
  const proto = rawProto.split(',')[0].trim() === 'http' ? 'http' : 'https';
  const rawHost = req.header('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  const host = rawHost.split(',')[0].trim();
  return `${proto}://${host}`;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(trimmed)) return null;
  return trimmed;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isPrivateOrReservedIp(ip: string): boolean {
  const cleanIp = ip.toLowerCase();
  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(cleanIp)) {
    if (
      cleanIp === '::1' ||
      cleanIp === '::' ||
      cleanIp.startsWith('fc') ||
      cleanIp.startsWith('fd') ||
      cleanIp.startsWith('fe80') ||
      cleanIp.startsWith('::ffff:127.') ||
      cleanIp.startsWith('::ffff:10.') ||
      cleanIp.startsWith('::ffff:192.168.') ||
      cleanIp.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafeOutboundUrl(rawUrl: string): Promise<URL> {
  if (!isSafeExternalUrl(rawUrl)) {
    throw new Error('តំណភ្ជាប់មិនត្រឹមត្រូវ ឬមិនត្រូវបានអនុញ្ញាត');
  }
  const parsed = new URL(rawUrl);
  const host = parsed.hostname;
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('អាសយដ្ឋាន IP មិនត្រូវបានអនុញ្ញាត');
    }
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error('អាសយដ្ឋានម៉ាស៊ីនមេមិនត្រូវបានអនុញ្ញាត');
  }
  return parsed;
}

function isShortenerHost(host: string): boolean {
  return (
    host === 't.co' ||
    host === 'bit.ly' ||
    host === 'tinyurl.com' ||
    host === 'ow.ly' ||
    host === 'buff.ly' ||
    host === 'dlvr.it' ||
    host === 'rb.gy' ||
    host === 'is.gd' ||
    host === 'vm.tiktok.com' ||
    host === 'vt.tiktok.com' ||
    host === 'fb.watch' ||
    host === 'redd.it' ||
    host === '1drv.ms' ||
    host === 'lnkd.in' ||
    host === 't.ly' ||
    host === 'shorturl.at' ||
    host === 'goo.gl' ||
    host === 'spank.bang' ||
    host === 'dai.ly' ||
    host === 'instagr.am' ||
    host === 'l.facebook.com' ||
    host === 'lm.facebook.com'
  );
}

async function expandShortUrlIfNeeded(rawUrl: string): Promise<string> {
  try {
    let current = await assertSafeOutboundUrl(rawUrl);
    for (let hop = 0; hop < 5; hop++) {
      const host = current.hostname.toLowerCase().replace(/^www\./, '');
      const isXRedirectPath =
        (host === 'x.com' || host === 'twitter.com') &&
        current.pathname.startsWith('/i/redirect');
      if (!isShortenerHost(host) && !isXRedirectPath) {
        return current.toString();
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      let res: globalThis.Response;
      try {
        res = await fetch(current.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) break;
        const resolvedNext = new URL(loc, current).toString();
        current = await assertSafeOutboundUrl(resolvedNext);
        continue;
      }

      if (res.ok) {
        const html = (await res.text()).slice(0, 8192);
        const metaMatch = html.match(
          /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'\s>]+)/i
        );
        const jsMatch = html.match(
          /location\.replace\(\s*["'](https?:\/\/[^"']+)["']\s*\)/i
        );
        const nextUrl = metaMatch?.[1] || jsMatch?.[1];
        if (nextUrl) {
          const decoded = nextUrl.replace(/&amp;/g, '&');
          const resolvedNext = new URL(decoded, current).toString();
          current = await assertSafeOutboundUrl(resolvedNext);
          continue;
        }
      }
      break;
    }
    return current.toString();
  } catch {
    return rawUrl;
  }
}

function isTwitterHost(host: string): boolean {
  return (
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
    host === 'nitter.privacydev.net'
  );
}

function isSpankBangHost(host: string): boolean {
  return (
    host === 'spankbang.com' ||
    host.endsWith('.spankbang.com') ||
    host === 'spank.bang'
  );
}

function extractSpankBangVideoId(parsed: URL): string | undefined {
  const videoMatch = parsed.pathname.match(/^\/([a-zA-Z0-9]+)\/(?:video|embed)(?:\/|$)/i);
  if (videoMatch?.[1]) return videoMatch[1];
  const playlistMatch = parsed.pathname.match(/^\/([a-zA-Z0-9]+)-[a-zA-Z0-9]+\/playlist(?:\/|$)/i);
  if (playlistMatch?.[1]) return playlistMatch[1];
  const shortMatch = parsed.pathname.match(/^\/s\/([a-zA-Z0-9]+)(?:\/|$)/i);
  if (shortMatch?.[1]) return shortMatch[1];
  return undefined;
}

function isPornhubHost(host: string): boolean {
  return (
    host === 'pornhub.com' ||
    host.endsWith('.pornhub.com') ||
    host === 'pornhubpremium.com' ||
    host === 'pornhub.org' ||
    host.endsWith('.pornhub.org')
  );
}

function is18mhHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, '');
  return (
    h === '18mh.net' ||
    h.endsWith('.18mh.net') ||
    h === 'dzuxta.cn' ||
    h.endsWith('.dzuxta.cn')
  );
}

function extractPornhubViewKey(parsed: URL): string | undefined {
  const vk = parsed.searchParams.get('viewkey');
  if (vk && /^[a-zA-Z0-9_-]{5,40}$/.test(vk)) return vk;
  const embedMatch = parsed.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{5,40})/i);
  if (embedMatch?.[1]) return embedMatch[1];
  return undefined;
}

function parseVideoLink(rawUrl: string): {
  embedProvider: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'spankbang' | 'pornhub' | 'direct';
  embedUrl?: string;
  tweetId?: string;
  videoIndex?: number;
} {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    // 0a. Pornhub (view_video.php?viewkey=..., /embed/..., regional subdomains)
    if (isPornhubHost(host)) {
      const viewkey = extractPornhubViewKey(parsed);
      return {
        embedProvider: 'pornhub',
        embedUrl: viewkey ? `https://www.pornhub.com/embed/${viewkey}` : undefined,
      };
    }

    // 0b. SpankBang (video, embed, playlist, short link, regional/mobile subdomains)
    if (isSpankBangHost(host)) {
      const videoId = extractSpankBangVideoId(parsed);
      const isShortPath = /^\/s\/[a-zA-Z0-9]+/i.test(parsed.pathname);
      return {
        embedProvider: 'spankbang',
        embedUrl:
          videoId && !isShortPath
            ? `https://spankbang.com/${videoId}/embed/`
            : undefined,
      };
    }

    // 1. YouTube (watch, shorts, live, embed, music, youtu.be)
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      let id: string | null = null;
      if (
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
          embedProvider: 'youtube',
          embedUrl: `https://www.youtube.com/embed/${id}?playsinline=1&rel=0`,
        };
      }
    }

    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0]?.trim();
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return {
          embedProvider: 'youtube',
          embedUrl: `https://www.youtube.com/embed/${id}?playsinline=1&rel=0`,
        };
      }
    }

    // 2. Vimeo (standard, player, channels, groups, unlisted hash)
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
          embedProvider: 'vimeo',
          embedUrl: hash
            ? `https://player.vimeo.com/video/${id}?h=${hash}`
            : `https://player.vimeo.com/video/${id}`,
        };
      }
    }

    // 3. Google Drive video links (/file/d/ID/view, /open?id=ID, /uc?id=ID)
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
          embedProvider: 'google_drive',
          embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
        };
      }
    }

    // 4. X.com / Twitter status & embed links
    if (isTwitterHost(host) || host === 'platform.twitter.com') {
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
          embedProvider: 'x',
          tweetId,
          videoIndex,
          embedUrl: `https://platform.twitter.com/embed/Tweet.html?id=${tweetId}&dnt=true`,
        };
      }
    }
  } catch {
    // Fallback to direct
  }
  return { embedProvider: 'direct' };
}

interface XVideoItem {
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

interface XResolveResponse {
  directVideoUrl?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  title?: string;
  authorName?: string;
  videos: XVideoItem[];
}
type XResolvedMedia = XResolveResponse;

function estimateResolutionScore(url: string, bitrate?: number): number {
  if (typeof bitrate === 'number' && Number.isFinite(bitrate) && bitrate > 0) {
    return bitrate;
  }
  const match = url.match(/\/(\d{2,4})x(\d{2,4})\//);
  if (match) {
    return Number(match[1]) * Number(match[2]);
  }
  return 0;
}

function isMp4VideoUrl(url?: string, contentType?: string): url is string {
  if (!url || !isSafeExternalUrl(url)) return false;
  if (url.includes('.m3u8')) return false;
  if (contentType && contentType.toLowerCase().includes('mpegurl')) return false;
  if (contentType && contentType.toLowerCase().includes('mp4')) return true;
  return /\.mp4(\?|$)/i.test(url) || url.includes('video.twimg.com');
}

function pickBestMp4FromVariants(
  variants?: Array<{
    url?: string;
    src?: string;
    bitrate?: number;
    content_type?: string;
    type?: string;
    container?: string;
  }>,
  fallbackUrl?: string
): string | undefined {
  const candidates: Array<{ url: string; score: number }> = [];
  if (Array.isArray(variants)) {
    for (const v of variants) {
      const candidateUrl = v.url || v.src;
      const mime = v.content_type || v.type || (v.container === 'mp4' ? 'video/mp4' : undefined);
      if (isMp4VideoUrl(candidateUrl, mime)) {
        candidates.push({
          url: candidateUrl,
          score: estimateResolutionScore(candidateUrl, v.bitrate),
        });
      }
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].url;
  }
  if (isMp4VideoUrl(fallbackUrl)) {
    return fallbackUrl;
  }
  return undefined;
}

function cleanTweetTitle(text?: string): string | undefined {
  if (typeof text !== 'string') return undefined;
  const cleaned = text.replace(/https?:\/\/t\.co\/\S+/gi, '').trim().slice(0, 120);
  return cleaned || undefined;
}

async function fetchJsonSafe<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 5000
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const safeUrl = await assertSafeOutboundUrl(url);
    const res = await fetch(safeUrl.toString(), {
      signal: controller.signal,
      headers,
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim().startsWith('{')) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface FxTweetMediaNode {
  url?: string;
  thumbnail_url?: string;
  duration?: number;
  width?: number;
  height?: number;
  type?: string;
  formats?: Array<{ url?: string; bitrate?: number; container?: string }>;
  variants?: Array<{ url?: string; bitrate?: number; content_type?: string }>;
}

interface FxTweetNode {
  text?: string;
  author?: { name?: string; screen_name?: string };
  media?: {
    videos?: FxTweetMediaNode[];
    all?: FxTweetMediaNode[];
  };
  quote?: FxTweetNode;
}

function extractVideosFromFxTweet(tweet?: FxTweetNode): XVideoItem[] {
  if (!tweet) return [];
  const items: XVideoItem[] = [];
  const seen = new Set<string>();
  const nodes: FxTweetMediaNode[] = [
    ...(Array.isArray(tweet.media?.videos) ? tweet.media.videos : []),
    ...(Array.isArray(tweet.media?.all) ? tweet.media.all : []),
    ...(Array.isArray(tweet.quote?.media?.videos) ? tweet.quote.media.videos : []),
    ...(Array.isArray(tweet.quote?.media?.all) ? tweet.quote.media.all : []),
  ];
  for (const node of nodes) {
    const isVideoLike =
      !node.type ||
      node.type === 'video' ||
      node.type === 'gif' ||
      Array.isArray(node.formats) ||
      Array.isArray(node.variants);
    if (!isVideoLike) continue;
    const bestUrl = pickBestMp4FromVariants(
      [...(node.formats || []), ...(node.variants || [])],
      node.url
    );
    if (!bestUrl) continue;
    const key = bestUrl.split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      url: bestUrl,
      thumbnailUrl:
        typeof node.thumbnail_url === 'string' && isSafeExternalUrl(node.thumbnail_url)
          ? node.thumbnail_url
          : undefined,
      durationSeconds:
        typeof node.duration === 'number' && Number.isFinite(node.duration)
          ? Math.round(node.duration)
          : undefined,
      width: typeof node.width === 'number' ? node.width : undefined,
      height: typeof node.height === 'number' ? node.height : undefined,
    });
  }
  return items;
}

interface SyndicationTweetNode {
  text?: string;
  user?: { name?: string; screen_name?: string };
  mediaDetails?: Array<{
    type?: string;
    media_url_https?: string;
    original_info?: { width?: number; height?: number };
    video_info?: {
      duration_millis?: number;
      variants?: Array<{
        bitrate?: number;
        content_type?: string;
        url?: string;
      }>;
    };
  }>;
  video?: {
    durationMs?: number;
    poster?: string;
    variants?: Array<{ type?: string; src?: string }>;
  };
  quoted_tweet?: SyndicationTweetNode;
}

function extractVideosFromSyndication(tweet?: SyndicationTweetNode): XVideoItem[] {
  if (!tweet) return [];
  const items: XVideoItem[] = [];
  const seen = new Set<string>();

  const inspectNode = (node?: SyndicationTweetNode) => {
    if (!node) return;
    if (Array.isArray(node.mediaDetails)) {
      for (const detail of node.mediaDetails) {
        if (detail.type !== 'video' && detail.type !== 'animated_gif') continue;
        const bestUrl = pickBestMp4FromVariants(detail.video_info?.variants);
        if (!bestUrl) continue;
        const key = bestUrl.split('?')[0];
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          url: bestUrl,
          thumbnailUrl:
            typeof detail.media_url_https === 'string' &&
            isSafeExternalUrl(detail.media_url_https)
              ? detail.media_url_https
              : undefined,
          durationSeconds:
            typeof detail.video_info?.duration_millis === 'number'
              ? Math.round(detail.video_info.duration_millis / 1000)
              : undefined,
          width: detail.original_info?.width,
          height: detail.original_info?.height,
        });
      }
    }
    if (items.length === 0 && node.video?.variants) {
      const bestUrl = pickBestMp4FromVariants(node.video.variants);
      if (bestUrl) {
        const key = bestUrl.split('?')[0];
        if (!seen.has(key)) {
          seen.add(key);
          items.push({
            url: bestUrl,
            thumbnailUrl:
              typeof node.video.poster === 'string' &&
              isSafeExternalUrl(node.video.poster)
                ? node.video.poster
                : undefined,
            durationSeconds:
              typeof node.video.durationMs === 'number'
                ? Math.round(node.video.durationMs / 1000)
                : undefined,
          });
        }
      }
    }
  };

  inspectNode(tweet);
  if (items.length === 0 && tweet.quoted_tweet) {
    inspectNode(tweet.quoted_tweet);
  }
  return items;
}

async function resolveXVideoMetadata(
  tweetId: string,
  preferredIndex = 0
): Promise<XResolvedMedia | null> {
  if (!/^\d{1,25}$/.test(tweetId)) return null;

  const token = ((Number(tweetId) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, '');

  const [fxRes, synRes] = await Promise.allSettled([
    fetchJsonSafe<{ tweet?: FxTweetNode }>(
      `https://api.fxtwitter.com/i/status/${tweetId}`,
      { 'User-Agent': 'CloudVideo2026/1.0', Accept: 'application/json' },
      5000
    ),
    fetchJsonSafe<SyndicationTweetNode>(
      `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&lang=en&token=${encodeURIComponent(token)}`,
      {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      5000
    ),
  ]);

  const fxTweet =
    fxRes.status === 'fulfilled' ? fxRes.value?.tweet : undefined;
  const synTweet =
    synRes.status === 'fulfilled' && synRes.value ? synRes.value : undefined;

  let videos = extractVideosFromFxTweet(fxTweet);
  if (videos.length === 0) {
    videos = extractVideosFromSyndication(synTweet);
  }

  let title = cleanTweetTitle(fxTweet?.text) || cleanTweetTitle(synTweet?.text);
  let authorName =
    fxTweet?.author?.name?.trim() ||
    (fxTweet?.author?.screen_name ? `@${fxTweet.author.screen_name}` : undefined) ||
    synTweet?.user?.name?.trim() ||
    (synTweet?.user?.screen_name ? `@${synTweet.user.screen_name}` : undefined);

  // Fallback 3: VxTwitter if neither FxTwitter nor Syndication returned video
  if (videos.length === 0) {
    const vxData = await fetchJsonSafe<{
      text?: string;
      user_name?: string;
      user_screen_name?: string;
      media_extended?: Array<{
        type?: string;
        url?: string;
        thumbnail_url?: string;
        duration_millis?: number;
        size?: { width?: number; height?: number };
      }>;
      mediaURLs?: string[];
      qrt?: {
        media_extended?: Array<{
          type?: string;
          url?: string;
          thumbnail_url?: string;
          duration_millis?: number;
          size?: { width?: number; height?: number };
        }>;
        mediaURLs?: string[];
      };
    }>(
      `https://api.vxtwitter.com/Twitter/status/${tweetId}`,
      { 'User-Agent': 'Discordbot/2.0', Accept: 'application/json' },
      5000
    );

    if (vxData) {
      const extNodes = [
        ...(Array.isArray(vxData.media_extended) ? vxData.media_extended : []),
        ...(Array.isArray(vxData.qrt?.media_extended)
          ? vxData.qrt.media_extended
          : []),
      ];
      const seen = new Set<string>();
      for (const m of extNodes) {
        if (m.type !== 'video' && m.type !== 'gif') continue;
        if (!isMp4VideoUrl(m.url)) continue;
        const key = m.url.split('?')[0];
        if (seen.has(key)) continue;
        seen.add(key);
        videos.push({
          url: m.url,
          thumbnailUrl:
            typeof m.thumbnail_url === 'string' && isSafeExternalUrl(m.thumbnail_url)
              ? m.thumbnail_url
              : undefined,
          durationSeconds:
            typeof m.duration_millis === 'number'
              ? Math.round(m.duration_millis / 1000)
              : undefined,
          width: m.size?.width,
          height: m.size?.height,
        });
      }
      if (videos.length === 0) {
        const rawUrls = [
          ...(Array.isArray(vxData.mediaURLs) ? vxData.mediaURLs : []),
          ...(Array.isArray(vxData.qrt?.mediaURLs) ? vxData.qrt.mediaURLs : []),
        ];
        for (const u of rawUrls) {
          if (isMp4VideoUrl(u)) {
            videos.push({ url: u });
          }
        }
      }
      title = title || cleanTweetTitle(vxData.text);
      authorName =
        authorName ||
        vxData.user_name?.trim() ||
        (vxData.user_screen_name ? `@${vxData.user_screen_name}` : undefined);
    }
  }

  if (!fxTweet && !synTweet && videos.length === 0 && !title && !authorName) {
    return null;
  }

  const chosen = videos[preferredIndex] || videos[0];
  return {
    directVideoUrl: chosen?.url,
    thumbnailUrl: chosen?.thumbnailUrl,
    durationSeconds: chosen?.durationSeconds,
    title,
    authorName,
    videos,
  };
}

type UniversalMediaType = 'video' | 'audio' | 'image' | 'file' | 'webpage';

interface UniversalResolvedLink {
  ok: boolean;
  expandedUrl: string;
  providerLabel: string;
  embedProvider?: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'spankbang' | 'pornhub' | 'direct';
  mediaType: UniversalMediaType;
  directDownloadUrl?: string;
  refererUrl?: string;
  embedUrl?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  title?: string;
  authorName?: string;
  videos?: XVideoItem[];
  fileName?: string;
  contentType?: string;
  error?: string;
}

function isHlsStreamUrl(url?: string, contentType?: string): boolean {
  if (contentType && contentType.toLowerCase().includes('mpegurl')) return true;
  if (!url) return false;
  return (
    /\.m3u8(?:[?#]|$)/i.test(url) ||
    /\/media\/m3u8(?:[/?#]|$)/i.test(url) ||
    /[?&](?:format|type|mime)=[^&]*m3u8/i.test(url)
  );
}

function classifyMediaType(contentType?: string, urlPath?: string): UniversalMediaType {
  const mime = (contentType || '').split(';')[0].trim().toLowerCase();
  const pathLower = (urlPath || '').toLowerCase();
  if (
    mime.startsWith('video/') ||
    mime.includes('mpegurl') ||
    isHlsStreamUrl(urlPath, contentType) ||
    /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|m3u8)(?:[?#]|$)/i.test(pathLower)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|m4a|wav|ogg|aac|flac)(?:[?#]|$)/i.test(pathLower)
  ) {
    return 'audio';
  }
  if (
    mime.startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|svg)(?:[?#]|$)/i.test(pathLower)
  ) {
    return 'image';
  }
  return 'file';
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function extractMetaContent(html: string, attrName: string, attrValues: string[]): string | undefined {
  for (const val of attrValues) {
    const escaped = val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re1 = new RegExp(
      `<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      'i'
    );
    const re2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["']`,
      'i'
    );
    const match = html.match(re1) || html.match(re2);
    if (match?.[1]) {
      return decodeHtmlEntities(match[1].trim());
    }
  }
  return undefined;
}

function extractFilenameFromHeadersAndUrl(headers: Headers, finalUrl: URL): string | undefined {
  const disp = headers.get('content-disposition');
  if (disp) {
    const utf8 = disp.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8?.[1]) {
      try {
        return decodeURIComponent(utf8[1].trim());
      } catch {
        // Ignore
      }
    }
    const basic = disp.match(/filename="?([^";]+)"?/i);
    if (basic?.[1]) return basic[1].trim();
  }
  const base = path.basename(finalUrl.pathname);
  if (base && DOWNLOADABLE_EXT_RE.test(base)) {
    try {
      return decodeURIComponent(base);
    } catch {
      return base;
    }
  }
  return undefined;
}

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchHtmlWithCookies(
  rawUrl: string,
  extraHeaders: Record<string, string> = {},
  timeoutMs = 10000
): Promise<{ html: string; finalUrl: URL; cookies: string; status: number } | null> {
  try {
    let current = await assertSafeOutboundUrl(rawUrl);
    const cookieJar = new Map<string, string>();
    let res: globalThis.Response | null = null;

    for (let hops = 0; hops < 6; hops++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const cookieHeader = Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      try {
        res = await fetch(current.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9,km;q=0.8',
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
            ...extraHeaders,
          },
        });
      } finally {
        clearTimeout(timer);
      }

      const setCookies =
        typeof res.headers.getSetCookie === 'function'
          ? res.headers.getSetCookie()
          : res.headers.get('set-cookie')
            ? [res.headers.get('set-cookie')!]
            : [];
      for (const sc of setCookies) {
        const pair = sc.split(';')[0]?.trim();
        const eqIdx = pair?.indexOf('=') ?? -1;
        if (pair && eqIdx > 0) {
          cookieJar.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
        }
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const nextLoc = new URL(res.headers.get('location')!, current).toString();
        current = await assertSafeOutboundUrl(nextLoc);
        continue;
      }
      break;
    }

    if (!res) return null;
    const reader = res.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder();
      let totalBytes = 0;
      while (totalBytes < 768 * 1024) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          html += decoder.decode(value, { stream: true });
        }
      }
      await reader.cancel().catch(() => {});
    }

    const cookies = Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    return { html, finalUrl: current, cookies, status: res.status };
  } catch {
    return null;
  }
}

function qualityScore(label: string, isHls = false): number {
  const lower = label.toLowerCase();
  let score = 0;
  if (lower.includes('4k') || lower.includes('2160')) score = 2160;
  else if (lower.includes('1440')) score = 1440;
  else if (lower.includes('1080')) score = 1080;
  else if (lower.includes('720')) score = 720;
  else if (lower.includes('480')) score = 480;
  else if (lower.includes('360')) score = 360;
  else if (lower.includes('320')) score = 320;
  else if (lower.includes('240')) score = 240;
  else if (lower.includes('hd')) score = 800;
  else if (lower.includes('sd')) score = 400;
  else score = 500;
  return score * 10 + (isHls ? 0 : 5);
}

function normalizeSpankBangCandidateUrl(raw: string, baseUrl: URL): string | null {
  try {
    const unescaped = decodeHtmlEntities(raw.replace(/\\\//g, '/').replace(/\\u002F/gi, '/')).trim();
    if (!unescaped || unescaped.startsWith('blob:') || unescaped.startsWith('data:')) return null;
    const abs = new URL(unescaped, baseUrl).toString();
    return isSafeExternalUrl(abs) ? abs : null;
  } catch {
    return null;
  }
}

function extractSpankBangStreamsFromHtml(
  html: string,
  baseUrl: URL
): {
  streams: XVideoItem[];
  title?: string;
  thumbnailUrl?: string;
  authorName?: string;
  streamKey?: string;
} {
  const streams: XVideoItem[] = [];
  const seen = new Set<string>();
  const referer = 'https://spankbang.com/';

  const addStream = (rawUrl: string | undefined, quality: string, isHlsHint?: boolean) => {
    if (!rawUrl) return;
    const abs = normalizeSpankBangCandidateUrl(rawUrl, baseUrl);
    if (!abs) return;
    const isHls = Boolean(isHlsHint) || isHlsStreamUrl(abs);
    if (!isHls && !/\.(mp4|webm|m4v|mov)(?:[?#]|$)/i.test(abs) && !abs.includes('sb-cd')) {
      return;
    }
    const dedupeKey = abs.split('?')[0];
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    const cleanQ = quality.toUpperCase();
    streams.push({
      url: abs,
      quality: cleanQ,
      format: isHls ? 'HLS' : 'MP4',
      isHls,
      label: isHls ? `${cleanQ} (HLS → MP4)` : `${cleanQ} (MP4)`,
      refererUrl: referer,
    });
  };

  // 1. Extract var stream_data = {...};
  const streamDataMatch = html.match(/var\s+stream_data\s*=\s*(\{[\s\S]*?\})\s*;/i);
  let thumbFromStreamData: string | undefined;
  if (streamDataMatch?.[1]) {
    const block = streamDataMatch[1];
    const keys = [
      '4k',
      '2160p',
      '1440p',
      '1080p',
      '720p',
      '480p',
      '320p',
      '240p',
      'm3u8_4k',
      'm3u8_1080p',
      'm3u8_720p',
      'm3u8_480p',
      'm3u8_320p',
      'm3u8_240p',
      'm3u8',
      'main',
    ];
    for (const key of keys) {
      const keyRe = new RegExp(
        `['"]${key}['"]\\s*:\\s*(?:\\[\\s*['"]([^'"]+)['"]|['"]([^'"]+)['"])`,
        'i'
      );
      const m = block.match(keyRe);
      const found = m?.[1] || m?.[2];
      if (found) {
        const isHlsKey = key.startsWith('m3u8');
        const label = key.replace(/^m3u8_?/i, '') || 'HLS';
        addStream(found, label === 'main' ? 'AUTO' : label, isHlsKey);
      }
    }
    const coverMatch = block.match(/['"](?:cover_image|thumbnail)['"]\s*:\s*['"]([^'"]+)['"]/i);
    if (coverMatch?.[1]) {
      thumbFromStreamData = normalizeSpankBangCandidateUrl(coverMatch[1], baseUrl) || undefined;
    }
  }

  // 2. Extract data-streamkey
  const streamKey =
    html.match(/data-streamkey=["']([a-zA-Z0-9_-]{4,80})["']/i)?.[1] ||
    html.match(/stream_key\s*[:=]\s*["']([a-zA-Z0-9_-]{4,80})["']/i)?.[1];

  // 3. Extract <video> / <source> / JSON-LD / meta og:video
  const sourceMatches = html.matchAll(
    /<source[^>]+src=["']([^"']+)["'](?:[^>]+(?:title|label|size)=["']([^"']+)["'])?/gi
  );
  for (const m of sourceMatches) {
    addStream(m[1], m[2] || 'HD');
  }

  const ogVideo =
    extractMetaContent(html, 'property', ['og:video:secure_url', 'og:video:url', 'og:video']) ||
    extractMetaContent(html, 'name', ['twitter:player:stream']);
  if (ogVideo) addStream(ogVideo, 'HD');

  const ldContentMatches = html.matchAll(/"contentUrl"\s*:\s*"([^"]+)"/gi);
  for (const m of ldContentMatches) {
    addStream(m[1], 'HD');
  }

  // 4. Direct CDN mp4 / m3u8 URLs embedded in scripts (sb-cd.com, spankbang)
  const rawCdnMatches = html.matchAll(
    /(https?:\\?\/\\?\/[^"'\s<>]+\.(?:mp4|m3u8)(?:\?[^"'\s<>]*)?)/gi
  );
  for (const m of rawCdnMatches) {
    const u = m[1];
    const qMatch = u.match(/[._/-](2160p|4k|1440p|1080p|720p|480p|320p|240p)[._/-]/i);
    addStream(u, qMatch?.[1] || (isHlsStreamUrl(u) ? 'HLS' : 'MP4'));
  }

  const title =
    extractMetaContent(html, 'property', ['og:title', 'twitter:title']) ||
    decodeHtmlEntities((html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim())
      .replace(/\s*-\s*SpankBang.*$/i, '')
      .trim() ||
    undefined;

  const thumbnailUrl =
    thumbFromStreamData ||
    extractMetaContent(html, 'property', ['og:image:secure_url', 'og:image', 'twitter:image']) ||
    html.match(/<video[^>]+poster=["']([^"']+)["']/i)?.[1];

  const authorName =
    html.match(/class=["'][^"']*ul_name[^"']*["'][^>]*>([^<]+)</i)?.[1]?.trim() ||
    html.match(/"author"\s*:\s*\{\s*"name"\s*:\s*"([^"]+)"/i)?.[1]?.trim() ||
    undefined;

  streams.sort((a, b) => qualityScore(b.quality || '', b.isHls) - qualityScore(a.quality || '', a.isHls));

  return {
    streams,
    title,
    thumbnailUrl:
      thumbnailUrl && isSafeExternalUrl(thumbnailUrl) ? thumbnailUrl : undefined,
    authorName,
    streamKey,
  };
}

async function resolveSpankBangLink(
  currentUrl: URL,
  expandedUrl: string,
  preferredIndex = 0
): Promise<UniversalResolvedLink> {
  const parsedLink = parseVideoLink(expandedUrl);
  const videoId = extractSpankBangVideoId(currentUrl);
  const canonicalUrl = `https://spankbang.com${currentUrl.pathname}${currentUrl.search}`;
  const candidatePages = Array.from(
    new Set(
      [
        expandedUrl,
        canonicalUrl,
        videoId ? `https://spankbang.com/${videoId}/embed/` : undefined,
      ].filter((u): u is string => Boolean(u))
    )
  );

  let bestTitle: string | undefined;
  let bestThumb: string | undefined;
  let bestAuthor: string | undefined;
  let allStreams: XVideoItem[] = [];
  let collectedStreamKey: string | undefined;
  let collectedCookies = '';
  let lastPageUrl = expandedUrl;

  for (const pageUrl of candidatePages) {
    const fetched = await fetchHtmlWithCookies(pageUrl, {
      Referer: 'https://spankbang.com/',
    });
    if (!fetched || !fetched.html) continue;
    lastPageUrl = fetched.finalUrl.toString();
    if (fetched.cookies) collectedCookies = fetched.cookies;

    const extracted = extractSpankBangStreamsFromHtml(fetched.html, fetched.finalUrl);
    bestTitle = bestTitle || extracted.title;
    bestThumb = bestThumb || extracted.thumbnailUrl;
    bestAuthor = bestAuthor || extracted.authorName;
    if (extracted.streamKey) collectedStreamKey = extracted.streamKey;

    if (extracted.streams.length > 0) {
      allStreams = extracted.streams;
      break;
    }
  }

  // Fallback via SpankBang /api/videos/stream POST if streamKey was found
  if (allStreams.length === 0 && collectedStreamKey) {
    try {
      const apiUrl = await assertSafeOutboundUrl('https://spankbang.com/api/videos/stream');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const apiRes = await fetch(apiUrl.toString(), {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
            Referer: lastPageUrl,
            Origin: 'https://spankbang.com',
            ...(collectedCookies ? { Cookie: collectedCookies } : {}),
          },
          body: new URLSearchParams({ id: collectedStreamKey, data: '0' }).toString(),
        });
        if (apiRes.ok) {
          const data = (await apiRes.json()) as Record<string, unknown>;
          const streamFields: Array<[string, string, boolean]> = [
            ['stream_url_4k', '4K', false],
            ['stream_url_2160p', '2160P', false],
            ['stream_url_1080p', '1080P', false],
            ['stream_url_720p', '720P', false],
            ['stream_url_480p', '480P', false],
            ['stream_url_320p', '320P', false],
            ['stream_url_240p', '240P', false],
            ['stream_url_m3u8_4k', '4K', true],
            ['stream_url_m3u8_1080p', '1080P', true],
            ['stream_url_m3u8_720p', '720P', true],
            ['stream_url_m3u8_480p', '480P', true],
            ['stream_url_m3u8_320p', '320P', true],
            ['stream_url_m3u8_240p', '240P', true],
            ['stream_url_m3u8', 'HLS', true],
          ];
          const seen = new Set<string>();
          for (const [field, q, isHls] of streamFields) {
            const rawVal = data[field];
            const strVal =
              typeof rawVal === 'string'
                ? rawVal
                : Array.isArray(rawVal) && typeof rawVal[0] === 'string'
                  ? rawVal[0]
                  : undefined;
            if (!strVal) continue;
            const abs = normalizeSpankBangCandidateUrl(strVal, currentUrl);
            if (!abs) continue;
            const dedupeKey = abs.split('?')[0];
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);
            const realHls = isHls || isHlsStreamUrl(abs);
            allStreams.push({
              url: abs,
              quality: q,
              format: realHls ? 'HLS' : 'MP4',
              isHls: realHls,
              label: realHls ? `${q} (HLS → MP4)` : `${q} (MP4)`,
              refererUrl: 'https://spankbang.com/',
            });
          }
          allStreams.sort(
            (a, b) => qualityScore(b.quality || '', b.isHls) - qualityScore(a.quality || '', a.isHls)
          );
          if (!bestThumb && typeof data.cover_image === 'string' && isSafeExternalUrl(data.cover_image)) {
            bestThumb = data.cover_image;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Ignore API fallback error
    }
  }

  const chosen = allStreams[preferredIndex] || allStreams[0];
  return {
    ok: true,
    expandedUrl: lastPageUrl,
    providerLabel: 'SpankBang',
    embedProvider: 'spankbang',
    mediaType: 'video',
    directDownloadUrl: chosen?.url,
    refererUrl: 'https://spankbang.com/',
    embedUrl: parsedLink.embedUrl,
    thumbnailUrl: bestThumb,
    title: bestTitle || (videoId ? `SpankBang (${videoId})` : 'SpankBang Video'),
    authorName: bestAuthor,
    videos: allStreams,
  };
}

async function extractPornhubStreamsFromHtml(
  html: string,
  baseUrl: URL,
  cookies: string
): Promise<{
  streams: XVideoItem[];
  title?: string;
  thumbnailUrl?: string;
  authorName?: string;
}> {
  const streams: XVideoItem[] = [];
  const seen = new Set<string>();
  const referer = 'https://www.pornhub.com/';

  const isErrorPage =
    /<title[^>]*>\s*(?:Page Not Found|404|Video Not Found)/i.test(html) ||
    /class="[^"]*\bremoved\b[^"]*"/i.test(html);

  const addStream = (
    rawUrl: string | undefined,
    quality: string,
    formatHint?: string
  ) => {
    if (!rawUrl) return;
    const abs = normalizeSpankBangCandidateUrl(rawUrl, baseUrl);
    if (!abs) return;
    if (
      /\/pics\/gifs\//i.test(abs) ||
      /\/original_\d+\.mp4/i.test(abs) ||
      /^https?:\/\/pix-fl\.phncdn\.com\//i.test(abs)
    ) {
      return;
    }
    const isHls =
      (formatHint && formatHint.toLowerCase() === 'hls') || isHlsStreamUrl(abs);
    if (
      !isHls &&
      !/\.(mp4|webm|m4v|mov)(?:[?#]|$)/i.test(abs) &&
      !abs.includes('phncdn.com')
    ) {
      return;
    }
    const dedupeKey = abs.split('?')[0];
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    const cleanQ = quality.toUpperCase();
    streams.push({
      url: abs,
      quality: cleanQ,
      format: isHls ? 'HLS' : 'MP4',
      isHls,
      label: isHls ? `${cleanQ} (HLS → MP4)` : `${cleanQ} (MP4)`,
      refererUrl: referer,
    });
  };

  if (!isErrorPage) {
    // 1. Parse mediaDefinitions JSON block inside flashvars_*
    const mediaDefsMatch = html.match(/"mediaDefinitions"\s*:\s*(\[[\s\S]*?\])\s*[,}]/i);
    const getMediaEndpoints: string[] = [];
    if (mediaDefsMatch?.[1]) {
      try {
        const parsedDefs = JSON.parse(mediaDefsMatch[1]) as Array<{
          format?: string;
          videoUrl?: string;
          quality?: string | number | Array<string | number>;
        }>;
        if (Array.isArray(parsedDefs)) {
          for (const item of parsedDefs) {
            const rawVideoUrl = typeof item?.videoUrl === 'string' ? item.videoUrl : '';
            if (!rawVideoUrl) continue;
            const abs = normalizeSpankBangCandidateUrl(rawVideoUrl, baseUrl);
            if (!abs) continue;
            if (abs.includes('/video/get_media')) {
              getMediaEndpoints.push(abs);
              continue;
            }
            const q = Array.isArray(item.quality)
              ? `${item.quality[0] || 'HD'}P`
              : item.quality
                ? `${String(item.quality).replace(/p$/i, '')}P`
                : item.format === 'hls'
                  ? 'HLS'
                  : 'MP4';
            addStream(abs, q, item.format);
          }
        }
      } catch {
        // Fall back to regex scanning below
      }
    }

    // 2. Follow /video/get_media JSON endpoints if found
    for (const endpoint of getMediaEndpoints.slice(0, 3)) {
      try {
        const safeEndpoint = await assertSafeOutboundUrl(endpoint);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const res = await fetch(safeEndpoint.toString(), {
            signal: controller.signal,
            headers: {
              'User-Agent': BROWSER_USER_AGENT,
              Accept: 'application/json, text/javascript, */*; q=0.01',
              Referer: baseUrl.toString(),
              'X-Requested-With': 'XMLHttpRequest',
              Cookie: cookies || 'accessAgeDisclaimerPH=1; platform=pc',
            },
          });
          if (res.ok) {
            const list = (await res.json()) as Array<{
              format?: string;
              videoUrl?: string;
              quality?: string | number | Array<string | number>;
            }>;
            if (Array.isArray(list)) {
              for (const item of list) {
                if (!item?.videoUrl) continue;
                const q = Array.isArray(item.quality)
                  ? `${item.quality[0] || 'HD'}P`
                  : item.quality
                    ? `${String(item.quality).replace(/p$/i, '')}P`
                    : item.format === 'hls'
                      ? 'HLS'
                      : 'MP4';
                addStream(item.videoUrl, q, item.format);
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Ignore get_media error
      }
    }

    // 3. Scan JSON mediaDefinitions / videoUrl fields / og:video / JSON-LD / quality-tagged CDN links
    const videoUrlMatches = html.matchAll(/"videoUrl"\s*:\s*"([^"]+)"/gi);
    for (const m of videoUrlMatches) {
      if (!m[1].includes('/video/get_media')) {
        const q = m[1].match(/(2160P|1080P|720P|480P|360P|240P)/i)?.[1] || 'MP4';
        addStream(m[1], q);
      }
    }

    const ogVideo =
      extractMetaContent(html, 'property', ['og:video:secure_url', 'og:video:url', 'og:video']) ||
      extractMetaContent(html, 'name', ['twitter:player:stream']);
    if (ogVideo) addStream(ogVideo, 'HD');

    const ldContentMatches = html.matchAll(/"contentUrl"\s*:\s*"([^"]+)"/gi);
    for (const m of ldContentMatches) {
      addStream(m[1], 'HD');
    }

    if (streams.length === 0) {
      const cdnMatches = html.matchAll(
        /(https?:\\?\/\\?\/[^"'\s<>]*phncdn\.com[^"'\s<>]*(?:2160P|1080P|720P|480P|360P|240P|master\.m3u8|index-[^"'\s<>]*\.m3u8)[^"'\s<>]*\.(?:mp4|m3u8)(?:\?[^"'\s<>]*)?)/gi
      );
      for (const m of cdnMatches) {
        const q =
          m[1].match(/(2160P|1080P|720P|480P|360P|240P)/i)?.[1] ||
          (isHlsStreamUrl(m[1]) ? 'HLS' : 'MP4');
        addStream(m[1], q);
      }
    }
  }

  const flashvarsTitle = html.match(/"video_title"\s*:\s*"([^"]+)"/i)?.[1];
  const rawOgTitle = extractMetaContent(html, 'property', ['og:title', 'twitter:title']);
  const rawHtmlTitle = decodeHtmlEntities(
    (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim()
  )
    .replace(/\s*-\s*Pornhub\.com.*$/i, '')
    .trim();
  const title =
    (flashvarsTitle ? decodeHtmlEntities(flashvarsTitle.replace(/\\\//g, '/')) : undefined) ||
    rawOgTitle ||
    (isErrorPage ? undefined : rawHtmlTitle) ||
    undefined;

  const flashvarsThumb = html.match(/"image_url"\s*:\s*"([^"]+)"/i)?.[1]?.replace(/\\\//g, '/');
  const thumbnailUrl = isErrorPage
    ? undefined
    : flashvarsThumb ||
      extractMetaContent(html, 'property', ['og:image:secure_url', 'og:image', 'twitter:image']);

  const authorName = isErrorPage
    ? undefined
    : html.match(/"author"\s*:\s*"([^"]+)"/i)?.[1]?.trim() ||
      html.match(/data-mxptype="Pornstar"[^>]*>([^<]+)</i)?.[1]?.trim() ||
      undefined;

  streams.sort(
    (a, b) => qualityScore(b.quality || '', b.isHls) - qualityScore(a.quality || '', a.isHls)
  );

  return {
    streams,
    title,
    thumbnailUrl:
      thumbnailUrl && isSafeExternalUrl(thumbnailUrl) ? thumbnailUrl : undefined,
    authorName,
  };
}

async function resolvePornhubLink(
  currentUrl: URL,
  expandedUrl: string,
  preferredIndex = 0
): Promise<UniversalResolvedLink> {
  const parsedLink = parseVideoLink(expandedUrl);
  const viewkey = extractPornhubViewKey(currentUrl);
  const canonicalUrl = `https://www.pornhub.com${currentUrl.pathname}${currentUrl.search}`;
  const candidatePages = Array.from(
    new Set(
      [
        expandedUrl,
        canonicalUrl,
        viewkey ? `https://www.pornhub.com/embed/${viewkey}` : undefined,
      ].filter((u): u is string => Boolean(u))
    )
  );

  let bestTitle: string | undefined;
  let bestThumb: string | undefined;
  let bestAuthor: string | undefined;
  let allStreams: XVideoItem[] = [];
  let lastPageUrl = expandedUrl;

  for (const pageUrl of candidatePages) {
    const fetched = await fetchHtmlWithCookies(pageUrl, {
      Referer: 'https://www.pornhub.com/',
      Cookie: 'accessAgeDisclaimerPH=1; platform=pc',
    });
    if (!fetched || !fetched.html) continue;
    lastPageUrl = fetched.finalUrl.toString();
    const mergedCookies = [
      'accessAgeDisclaimerPH=1; platform=pc',
      fetched.cookies,
    ]
      .filter(Boolean)
      .join('; ');
    const extracted = await extractPornhubStreamsFromHtml(
      fetched.html,
      fetched.finalUrl,
      mergedCookies
    );
    bestTitle = bestTitle || extracted.title;
    bestThumb = bestThumb || extracted.thumbnailUrl;
    bestAuthor = bestAuthor || extracted.authorName;
    if (extracted.streams.length > 0) {
      allStreams = extracted.streams;
      break;
    }
  }

  const chosen = allStreams[preferredIndex] || allStreams[0];
  return {
    ok: true,
    expandedUrl: lastPageUrl,
    providerLabel: 'Pornhub',
    embedProvider: 'pornhub',
    mediaType: 'video',
    directDownloadUrl: chosen?.url,
    refererUrl: 'https://www.pornhub.com/',
    embedUrl: parsedLink.embedUrl,
    thumbnailUrl: bestThumb,
    title: bestTitle || (viewkey ? `Pornhub (${viewkey})` : 'Pornhub Video'),
    authorName: bestAuthor,
    videos: allStreams,
  };
}

function extractAssignedJsonObject(
  html: string,
  varName: string
): Record<string, unknown> | null {
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const markerRe = new RegExp(`(?:const|let|var)\\s+${escaped}\\s*=\\s*\\{`, 'i');
  const match = markerRe.exec(html);
  if (!match) return null;
  const startIdx = match.index + match[0].length - 1;
  let depth = 0;
  let inString = false;
  let escapedChar = false;
  const maxEnd = Math.min(html.length, startIdx + 200_000);

  for (let i = startIdx; i < maxEnd; i++) {
    const ch = html[i];
    if (inString) {
      if (escapedChar) {
        escapedChar = false;
      } else if (ch === '\\') {
        escapedChar = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(startIdx, i + 1));
          return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function normalize18mhUrl(raw: unknown, baseOrigin: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = decodeHtmlEntities(
    raw
      .replace(/\\\//g, '/')
      .replace(/\\u002F/gi, '/')
      .replace(/\\u0026/gi, '&')
  ).trim();
  if (!cleaned || cleaned.startsWith('blob:') || cleaned.startsWith('data:')) return undefined;
  try {
    const abs = new URL(cleaned, baseOrigin).toString();
    return isSafeExternalUrl(abs) ? abs : undefined;
  } catch {
    return undefined;
  }
}

async function resolve18mhLink(
  currentUrl: URL,
  expandedUrl: string,
  preferredIndex = 0
): Promise<UniversalResolvedLink> {
  const refererUrl = 'https://18mh.net/';

  // Direct stream / CDN URL on 18mh.net or *.dzuxta.cn
  if (
    isHlsStreamUrl(expandedUrl) ||
    /\.(mp4|mov|webm|m4v|mkv|avi|mp3|m4a|wav|ogg|aac|jpg|jpeg|png|webp|gif|pdf|zip|apk)(?:[?#]|$)/i.test(
      currentUrl.pathname
    )
  ) {
    const mediaType = classifyMediaType(undefined, expandedUrl);
    const isHls = isHlsStreamUrl(expandedUrl);
    const fileName =
      decodeURIComponent(path.basename(currentUrl.pathname) || '') || undefined;
    return {
      ok: true,
      expandedUrl,
      providerLabel: '18mh.net',
      embedProvider: 'direct',
      mediaType,
      directDownloadUrl: expandedUrl,
      refererUrl,
      fileName: isHls ? undefined : fileName,
      title: isHls ? '18mh.net Video' : fileName,
      videos: isHls
        ? [
            {
              url: expandedUrl,
              quality: 'HLS',
              label: 'HLS (M3U8 → MP4)',
              format: 'HLS',
              isHls: true,
              refererUrl,
            },
          ]
        : undefined,
    };
  }

  const fetched = await fetchHtmlWithCookies(
    expandedUrl,
    { Referer: refererUrl },
    12000
  );
  if (!fetched || !fetched.html) {
    return {
      ok: true,
      expandedUrl,
      providerLabel: '18mh.net',
      embedProvider: 'direct',
      mediaType: classifyMediaType(undefined, currentUrl.pathname),
      directDownloadUrl: expandedUrl,
      refererUrl,
    };
  }

  const finalOrigin = fetched.finalUrl.origin;
  const html = fetched.html;
  const trimmedHead = html.trimStart();

  // If upstream returned a direct #EXTM3U playlist on a non-.m3u8 URL
  if (trimmedHead.startsWith('#EXTM3U')) {
    return {
      ok: true,
      expandedUrl: fetched.finalUrl.toString(),
      providerLabel: '18mh.net',
      embedProvider: 'direct',
      mediaType: 'video',
      directDownloadUrl: fetched.finalUrl.toString(),
      refererUrl,
      title: '18mh.net Video',
      videos: [
        {
          url: fetched.finalUrl.toString(),
          quality: 'HLS',
          label: 'HLS (M3U8 → MP4)',
          format: 'HLS',
          isHls: true,
          refererUrl,
        },
      ],
    };
  }

  const detail = extractAssignedJsonObject(html, '_detail_');
  const rawOgTitle =
    extractMetaContent(html, 'property', ['og:title', 'twitter:title']) ||
    decodeHtmlEntities((html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim());
  const cleanedPageTitle = rawOgTitle
    ? rawOgTitle.replace(/\s*[-–|]\s*18mh.*$/i, '').trim()
    : undefined;

  const title =
    (typeof detail?.title === 'string' && detail.title.trim()) ||
    cleanedPageTitle ||
    undefined;

  const thumbnailUrl =
    normalize18mhUrl(detail?.cover, finalOrigin) ||
    normalize18mhUrl(detail?.frontend_cover, finalOrigin) ||
    normalize18mhUrl(detail?.play_cover, finalOrigin) ||
    normalize18mhUrl(detail?.backend_cover, finalOrigin) ||
    normalize18mhUrl(
      extractMetaContent(html, 'property', ['og:image:secure_url', 'og:image', 'twitter:image']),
      finalOrigin
    );

  const durationSeconds =
    typeof detail?.duration === 'number' && Number.isFinite(detail.duration) && detail.duration > 0
      ? Math.round(detail.duration)
      : undefined;

  const detailUser =
    detail?.user && typeof detail.user === 'object'
      ? (detail.user as Record<string, unknown>)
      : null;
  const authorName =
    (typeof detailUser?.nickname === 'string' && detailUser.nickname.trim()) ||
    (typeof detailUser?.username === 'string' && detailUser.username.trim()) ||
    (typeof detail?.actor === 'string' && detail.actor.trim()) ||
    undefined;

  const streams: XVideoItem[] = [];
  const seenStreams = new Set<string>();
  const addVideoStream = (
    candidate: unknown,
    quality: string,
    label?: string,
    isHlsHint?: boolean
  ) => {
    const abs = normalize18mhUrl(candidate, finalOrigin);
    if (!abs || seenStreams.has(abs)) return;
    seenStreams.add(abs);
    const isHls = Boolean(isHlsHint) || isHlsStreamUrl(abs);
    streams.push({
      url: abs,
      thumbnailUrl,
      durationSeconds,
      quality,
      format: isHls ? 'HLS' : 'MP4',
      isHls,
      label: label || (isHls ? `${quality} (HLS → MP4)` : `${quality} (MP4)`),
      refererUrl,
    });
  };

  if (detail) {
    // Primary H.264 stream MUST come first for universal browser playback & ffmpeg MP4 remuxing
    const primaryUrl =
      detail.url ||
      detail.play_url ||
      detail.video_url ||
      detail.m3u8_url ||
      detail.mp4_url ||
      detail.hls_url ||
      detail.stream_url ||
      detail.view_url;
    addVideoStream(primaryUrl, 'HD', 'HD H.264 (HLS → MP4)');
    if (detail.view_url && detail.view_url !== primaryUrl) {
      addVideoStream(detail.view_url, 'HD-Alt', 'បម្រុង H.264 (HLS → MP4)');
    }
    for (const extraKey of ['play_url', 'video_url', 'm3u8_url', 'mp4_url', 'hls_url', 'stream_url', 'source', 'src']) {
      if (detail[extraKey]) {
        addVideoStream(detail[extraKey], 'HD', 'HD (HLS / MP4)');
      }
    }
    addVideoStream(detail.url_265, 'H.265', 'H.265 HEVC (HLS → MP4)');
    addVideoStream(detail.backend_video, 'Original', 'ដើម (HLS / MP4)');
  }

  // Fallback scan inside HTML/scripts for signed /media/m3u8 or direct CDN video URLs
  const signedM3u8Matches = html.matchAll(
    /((?:https?:\\?\/\\?\/[^"'\s<>]+)?\\?\/media\\?\/m3u8\?[^"'\s<>]+)/gi
  );
  for (const m of signedM3u8Matches) {
    addVideoStream(m[1], 'HLS', 'HLS (M3U8 → MP4)', true);
  }

  const cdnVideoMatches = html.matchAll(
    /<(?:video|source)[^>]+src=["']([^"']+)["']/gi
  );
  for (const m of cdnVideoMatches) {
    addVideoStream(m[1], isHlsStreamUrl(m[1]) ? 'HLS' : 'MP4');
  }

  const playerJson = extractAssignedJsonObject(html, 'player_aaaa');
  if (playerJson) {
    addVideoStream(playerJson.url, 'HD');
    addVideoStream(playerJson.url_next, 'HD-Alt');
  }

  if (streams.length > 0) {
    const chosen = streams[preferredIndex] || streams[0];
    return {
      ok: true,
      expandedUrl: fetched.finalUrl.toString(),
      providerLabel: '18mh.net',
      embedProvider: 'direct',
      mediaType: 'video',
      directDownloadUrl: chosen.url,
      refererUrl,
      thumbnailUrl,
      durationSeconds,
      title,
      authorName,
      videos: streams,
    };
  }

  // Comic / Novel / Gallery fallback on 18mh.net (e.g. /comic/detail/<id>, /comic/chapter/<id>/<ch>)
  const imageItems: XVideoItem[] = [];
  const seenImgs = new Set<string>();
  const addImage = (rawImg: string | undefined, labelPrefix?: string) => {
    const abs = normalize18mhUrl(rawImg, finalOrigin);
    if (!abs || seenImgs.has(abs)) return;
    const lower = abs.toLowerCase();
    if (
      lower.includes('loading.svg') ||
      lower.includes('logo') ||
      lower.includes('favicon') ||
      lower.endsWith('.svg')
    ) {
      return;
    }
    seenImgs.add(abs);
    const idx = imageItems.length + 1;
    imageItems.push({
      url: abs,
      thumbnailUrl: abs,
      quality: `IMG-${idx}`,
      format: 'IMAGE',
      label: labelPrefix || `រូបភាព #${idx}`,
      refererUrl,
    });
  };

  let imageHtml = html;
  if (/\/comic\/detail\/\d+/i.test(fetched.finalUrl.pathname)) {
    const chapterMatch = html.match(/href=["'](\/comic\/chapter\/[^"']+)["']/i);
    if (chapterMatch?.[1]) {
      const chapterAbs = normalize18mhUrl(chapterMatch[1], finalOrigin);
      if (chapterAbs) {
        const chFetched = await fetchHtmlWithCookies(
          chapterAbs,
          { Referer: fetched.finalUrl.toString() },
          10000
        );
        if (chFetched?.html) {
          imageHtml = chFetched.html;
        }
      }
    }
  }

  if (thumbnailUrl) {
    addImage(thumbnailUrl, 'រូបគម្រប (Cover)');
  }

  const imgMatches = imageHtml.matchAll(
    /(?:data-src|data-original|src)=["']([^"']+\.(?:jpg|jpeg|png|webp|gif)(?:\?[^"']*)?)["']/gi
  );
  for (const m of imgMatches) {
    if (imageItems.length >= 40) break;
    addImage(m[1]);
  }

  if (imageItems.length > 0) {
    const chosenImg = imageItems[preferredIndex] || imageItems[0];
    return {
      ok: true,
      expandedUrl: fetched.finalUrl.toString(),
      providerLabel: '18mh.net',
      embedProvider: 'direct',
      mediaType: 'image',
      directDownloadUrl: chosenImg.url,
      refererUrl,
      thumbnailUrl: thumbnailUrl || chosenImg.url,
      title,
      authorName,
      videos: imageItems,
    };
  }

  return {
    ok: true,
    expandedUrl: fetched.finalUrl.toString(),
    providerLabel: '18mh.net',
    embedProvider: 'direct',
    mediaType: 'webpage',
    refererUrl,
    thumbnailUrl,
    title,
    authorName,
  };
}

async function resolveUniversalLink(
  rawUrl: string,
  preferredIndex = 0
): Promise<UniversalResolvedLink> {
  const expandedUrl = await expandShortUrlIfNeeded(rawUrl);
  let currentUrl: URL;
  try {
    currentUrl = await assertSafeOutboundUrl(expandedUrl);
  } catch (err) {
    return {
      ok: false,
      expandedUrl,
      providerLabel: 'តំណមិនត្រឹមត្រូវ',
      mediaType: 'webpage',
      error: err instanceof Error ? err.message : 'តំណភ្ជាប់មិនត្រឹមត្រូវ',
    };
  }

  const host = currentUrl.hostname.toLowerCase().replace(/^www\./, '');
  const parsedVideo = parseVideoLink(expandedUrl);

  // 0a. Pornhub (all video/embed links + all qualities MP4 & HLS)
  if (parsedVideo.embedProvider === 'pornhub' || isPornhubHost(host)) {
    return resolvePornhubLink(currentUrl, expandedUrl, preferredIndex);
  }

  // 0b. SpankBang (all video/embed/playlist/short links + all qualities MP4 & HLS)
  if (parsedVideo.embedProvider === 'spankbang' || isSpankBangHost(host)) {
    return resolveSpankBangLink(currentUrl, expandedUrl, preferredIndex);
  }

  // 0c. 18mh.net & CDN (*.18mh.net, *.dzuxta.cn: mv, cartoon, drama, media/m3u8, comic, novel)
  if (is18mhHost(host)) {
    return resolve18mhLink(currentUrl, expandedUrl, preferredIndex);
  }

  // 1. Twitter / X
  if (parsedVideo.embedProvider === 'x' && parsedVideo.tweetId) {
    const meta = await resolveXVideoMetadata(parsedVideo.tweetId, preferredIndex);
    return {
      ok: true,
      expandedUrl,
      providerLabel: 'Twitter / X',
      embedProvider: 'x',
      mediaType: 'video',
      directDownloadUrl: meta?.directVideoUrl,
      embedUrl: parsedVideo.embedUrl,
      thumbnailUrl: meta?.thumbnailUrl,
      title: meta?.title,
      authorName: meta?.authorName,
      videos: meta?.videos || [],
    };
  }

  // 2. YouTube (oEmbed + embed)
  if (parsedVideo.embedProvider === 'youtube') {
    const oembed = await fetchJsonSafe<{ title?: string; author_name?: string; thumbnail_url?: string }>(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(expandedUrl)}&format=json`,
      { Accept: 'application/json' },
      4000
    );
    return {
      ok: true,
      expandedUrl,
      providerLabel: 'YouTube',
      embedProvider: 'youtube',
      mediaType: 'video',
      embedUrl: parsedVideo.embedUrl,
      thumbnailUrl: oembed?.thumbnail_url,
      title: oembed?.title,
      authorName: oembed?.author_name,
    };
  }

  // 3. Google Drive -> direct usercontent download
  if (parsedVideo.embedProvider === 'google_drive') {
    const fileMatch = currentUrl.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,80})/);
    const fileId = fileMatch?.[1] || currentUrl.searchParams.get('id');
    const directUrl =
      fileId && /^[a-zA-Z0-9_-]{10,80}$/.test(fileId)
        ? `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`
        : expandedUrl;
    return {
      ok: true,
      expandedUrl,
      providerLabel: 'Google Drive',
      embedProvider: 'google_drive',
      mediaType: 'file',
      directDownloadUrl: directUrl,
      embedUrl: parsedVideo.embedUrl,
    };
  }

  // 4. Dropbox -> convert dl=0 or raw=0 to dl=1
  if (host === 'dropbox.com' || host.endsWith('.dropbox.com') || host === 'dl.dropboxusercontent.com') {
    const dbUrl = new URL(currentUrl.toString());
    dbUrl.searchParams.delete('raw');
    dbUrl.searchParams.set('dl', '1');
    const fileName = decodeURIComponent(path.basename(dbUrl.pathname) || '') || undefined;
    return {
      ok: true,
      expandedUrl,
      providerLabel: 'Dropbox',
      mediaType: classifyMediaType(undefined, dbUrl.pathname),
      directDownloadUrl: dbUrl.toString(),
      fileName,
      title: fileName,
    };
  }

  // 5. Pixeldrain -> direct download API
  if (host === 'pixeldrain.com') {
    const pMatch = currentUrl.pathname.match(/^\/u\/([a-zA-Z0-9_-]{4,32})/);
    if (pMatch?.[1]) {
      return {
        ok: true,
        expandedUrl,
        providerLabel: 'Pixeldrain',
        mediaType: 'file',
        directDownloadUrl: `https://pixeldrain.com/api/file/${pMatch[1]}?download`,
      };
    }
  }

  // 6. GitHub blob -> raw.githubusercontent.com
  if (host === 'github.com' && currentUrl.pathname.includes('/blob/')) {
    const rawGithubUrl = expandedUrl
      .replace(/^https?:\/\/(?:www\.)?github\.com\//i, 'https://raw.githubusercontent.com/')
      .replace('/blob/', '/');
    const fileName = decodeURIComponent(path.basename(currentUrl.pathname) || '') || undefined;
    return {
      ok: true,
      expandedUrl,
      providerLabel: 'GitHub File',
      mediaType: classifyMediaType(undefined, currentUrl.pathname),
      directDownloadUrl: rawGithubUrl,
      fileName,
      title: fileName,
    };
  }

  // 7. Vimeo -> progressive MP4 config
  if (parsedVideo.embedProvider === 'vimeo' && parsedVideo.embedUrl) {
    try {
      const configBase = parsedVideo.embedUrl.split('?')[0];
      const queryPart = parsedVideo.embedUrl.includes('?')
        ? `?${parsedVideo.embedUrl.split('?')[1]}`
        : '';
      const cfgJson = await fetchJsonSafe<{
        video?: { title?: string; owner?: { name?: string }; thumbs?: Record<string, string> };
        request?: {
          files?: {
            progressive?: Array<{ url?: string; width?: number; quality?: string }>;
            hls?: { cdns?: Record<string, { url?: string }> };
          };
        };
      }>(
        `${configBase}/config${queryPart}`,
        { 'User-Agent': BROWSER_USER_AGENT, Referer: 'https://vimeo.com/' },
        5000
      );
      const progressive = [...(cfgJson?.request?.files?.progressive || [])]
        .filter((item) => typeof item.url === 'string' && isSafeExternalUrl(item.url))
        .sort((a, b) => (b.width || 0) - (a.width || 0));
      const videos: XVideoItem[] = progressive.map((item) => ({
        url: item.url!,
        quality: item.quality || (item.width ? `${item.width}p` : 'MP4'),
        label: item.quality ? `${item.quality} (MP4)` : 'MP4',
        format: 'MP4',
        width: item.width,
      }));
      const hlsMap = cfgJson?.request?.files?.hls?.cdns;
      const firstHls = hlsMap ? Object.values(hlsMap).find((c) => c?.url && isSafeExternalUrl(c.url))?.url : undefined;
      if (firstHls) {
        videos.push({
          url: firstHls,
          quality: 'HLS',
          label: 'HLS (.m3u8 → MP4)',
          format: 'HLS',
          isHls: true,
        });
      }
      const chosen = videos[preferredIndex] || videos[0];
      return {
        ok: true,
        expandedUrl,
        providerLabel: 'Vimeo',
        embedProvider: 'vimeo',
        mediaType: 'video',
        directDownloadUrl: chosen?.url,
        embedUrl: parsedVideo.embedUrl,
        thumbnailUrl: cfgJson?.video?.thumbs?.['640'] || cfgJson?.video?.thumbs?.base,
        title: cfgJson?.video?.title,
        authorName: cfgJson?.video?.owner?.name,
        videos,
      };
    } catch {
      return {
        ok: true,
        expandedUrl,
        providerLabel: 'Vimeo',
        embedProvider: 'vimeo',
        mediaType: 'video',
        embedUrl: parsedVideo.embedUrl,
      };
    }
  }

  // 8. Dailymotion -> metadata API
  if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com') || host === 'dai.ly') {
    const dmId =
      currentUrl.pathname.match(/\/video\/([a-zA-Z0-9]+)/i)?.[1] ||
      (host === 'dai.ly' ? currentUrl.pathname.replace(/^\//, '').split('/')[0] : undefined);
    if (dmId && /^[a-zA-Z0-9]{4,20}$/.test(dmId)) {
      const dmMeta = await fetchJsonSafe<{
        title?: string;
        owner?: { screenname?: string };
        posters?: Record<string, string>;
        qualities?: Record<string, Array<{ type?: string; url?: string }>>;
      }>(
        `https://www.dailymotion.com/player/metadata/video/${dmId}`,
        { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
        6000
      );
      if (dmMeta?.qualities) {
        const videos: XVideoItem[] = [];
        for (const [q, items] of Object.entries(dmMeta.qualities)) {
          for (const item of items || []) {
            if (!item.url || !isSafeExternalUrl(item.url)) continue;
            const isHls = isHlsStreamUrl(item.url, item.type);
            videos.push({
              url: item.url,
              quality: q.toUpperCase(),
              label: isHls ? `${q.toUpperCase()} (HLS → MP4)` : `${q.toUpperCase()} (MP4)`,
              format: isHls ? 'HLS' : 'MP4',
              isHls,
            });
          }
        }
        videos.sort((a, b) => qualityScore(b.quality || '', b.isHls) - qualityScore(a.quality || '', a.isHls));
        const chosen = videos[preferredIndex] || videos[0];
        if (chosen) {
          return {
            ok: true,
            expandedUrl,
            providerLabel: 'Dailymotion',
            mediaType: 'video',
            directDownloadUrl: chosen.url,
            thumbnailUrl: dmMeta.posters?.['720'] || dmMeta.posters?.['480'] || dmMeta.posters?.['240'],
            title: dmMeta.title,
            authorName: dmMeta.owner?.screenname,
            videos,
          };
        }
      }
    }
  }

  // 9. Streamable
  if (host === 'streamable.com') {
    const code = currentUrl.pathname.replace(/^\//, '').split('/')[0];
    if (code && /^[a-zA-Z0-9]{4,16}$/.test(code)) {
      const sJson = await fetchJsonSafe<{
        title?: string;
        thumbnail_url?: string;
        files?: { mp4?: { url?: string }; 'mp4-mobile'?: { url?: string } };
      }>(
        `https://api.streamable.com/videos/${code}`,
        { Accept: 'application/json' },
        5000
      );
      const videos: XVideoItem[] = [];
      const hd = sJson?.files?.mp4?.url;
      const sd = sJson?.files?.['mp4-mobile']?.url;
      if (hd) {
        const u = hd.startsWith('//') ? `https:${hd}` : hd;
        if (isSafeExternalUrl(u)) videos.push({ url: u, quality: 'HD', label: 'HD (MP4)', format: 'MP4' });
      }
      if (sd) {
        const u = sd.startsWith('//') ? `https:${sd}` : sd;
        if (isSafeExternalUrl(u)) videos.push({ url: u, quality: 'SD', label: 'SD (MP4)', format: 'MP4' });
      }
      const chosen = videos[preferredIndex] || videos[0];
      if (chosen) {
        return {
          ok: true,
          expandedUrl,
          providerLabel: 'Streamable',
          mediaType: 'video',
          directDownloadUrl: chosen.url,
          thumbnailUrl: sJson?.thumbnail_url?.startsWith('//')
            ? `https:${sJson.thumbnail_url}`
            : sJson?.thumbnail_url,
          title: sJson?.title,
          videos,
        };
      }
    }
  }

  // 10. Reddit
  if (host === 'reddit.com' || host === 'old.reddit.com' || host.endsWith('.reddit.com')) {
    try {
      const jsonUrl = `${currentUrl.origin}${currentUrl.pathname.replace(/\/+$/, '')}.json`;
      const res = await fetch((await assertSafeOutboundUrl(jsonUrl)).toString(), {
        headers: { 'User-Agent': 'CloudVideo2026/1.0', Accept: 'application/json' },
      });
      if (res.ok) {
        const listing = (await res.json()) as Array<{
          data?: {
            children?: Array<{
              data?: {
                title?: string;
                author?: string;
                thumbnail?: string;
                url_overridden_by_dest?: string;
                secure_media?: { reddit_video?: { fallback_url?: string; hls_url?: string } };
                media?: { reddit_video?: { fallback_url?: string; hls_url?: string } };
              };
            }>;
          };
        }>;
        const post = listing?.[0]?.data?.children?.[0]?.data;
        const rv = post?.secure_media?.reddit_video || post?.media?.reddit_video;
        const videos: XVideoItem[] = [];
        if (rv?.hls_url && isSafeExternalUrl(rv.hls_url)) {
          videos.push({
            url: rv.hls_url.replace(/&amp;/g, '&'),
            quality: 'HD+Audio',
            label: 'HD មានសំឡេង (HLS → MP4)',
            format: 'HLS',
            isHls: true,
          });
        }
        if (rv?.fallback_url && isSafeExternalUrl(rv.fallback_url)) {
          videos.push({
            url: rv.fallback_url.replace(/&amp;/g, '&'),
            quality: 'MP4',
            label: 'MP4 ផ្ទាល់',
            format: 'MP4',
          });
        }
        const candidateUrl = videos[preferredIndex]?.url || videos[0]?.url || post?.url_overridden_by_dest;
        if (candidateUrl && isSafeExternalUrl(candidateUrl)) {
          return {
            ok: true,
            expandedUrl,
            providerLabel: 'Reddit',
            mediaType: classifyMediaType(undefined, candidateUrl),
            directDownloadUrl: candidateUrl.replace(/&amp;/g, '&'),
            thumbnailUrl:
              post?.thumbnail && isSafeExternalUrl(post.thumbnail)
                ? post.thumbnail
                : undefined,
            title: post?.title,
            authorName: post?.author ? `u/${post.author}` : undefined,
            videos,
          };
        }
      }
    } catch {
      // Fall through to generic probe
    }
  }

  // 11. TikTok (HD, SD, and MP3 Audio options)
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    const tikData = await fetchJsonSafe<{
      code?: number;
      data?: {
        title?: string;
        cover?: string;
        play?: string;
        hdplay?: string;
        wmplay?: string;
        music?: string;
        author?: { nickname?: string; unique_id?: string };
      };
    }>(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(expandedUrl)}&hd=1`,
      { Accept: 'application/json', 'User-Agent': 'CloudVideo2026/1.0' },
      7000
    );
    const tk = tikData?.data;
    const videos: XVideoItem[] = [];
    if (tk?.hdplay && isSafeExternalUrl(tk.hdplay)) {
      videos.push({ url: tk.hdplay, quality: 'HD', label: 'HD គ្មានស្លាកទឹក (MP4)', format: 'MP4' });
    }
    if (tk?.play && isSafeExternalUrl(tk.play)) {
      videos.push({ url: tk.play, quality: 'SD', label: 'គ្មានស្លាកទឹក (MP4)', format: 'MP4' });
    }
    if (tk?.wmplay && isSafeExternalUrl(tk.wmplay)) {
      videos.push({ url: tk.wmplay, quality: 'Original', label: 'ដើម (MP4)', format: 'MP4' });
    }
    if (tk?.music && isSafeExternalUrl(tk.music)) {
      videos.push({ url: tk.music, quality: 'MP3', label: 'សំឡេង MP3', format: 'MP3' });
    }
    const chosen = videos[preferredIndex] || videos[0];
    if (chosen) {
      return {
        ok: true,
        expandedUrl,
        providerLabel: 'TikTok',
        mediaType: chosen.format === 'MP3' ? 'audio' : 'video',
        directDownloadUrl: chosen.url,
        thumbnailUrl: tk?.cover && isSafeExternalUrl(tk.cover) ? tk.cover : undefined,
        title: tk?.title,
        authorName: tk?.author?.nickname || (tk?.author?.unique_id ? `@${tk.author.unique_id}` : undefined),
        videos,
      };
    }
  }

  // 12. Imgur .gifv -> .mp4
  if ((host === 'imgur.com' || host.endsWith('.imgur.com')) && /\.gifv$/i.test(currentUrl.pathname)) {
    const mp4Url = expandedUrl.replace(/\.gifv$/i, '.mp4');
    return {
      ok: true,
      expandedUrl,
      providerLabel: 'Imgur',
      mediaType: 'video',
      directDownloadUrl: mp4Url,
    };
  }

  // 13. Generic SSRF-safe probe (supports ANY direct file, HLS m3u8, image, audio, PDF, ZIP, APK, OR HTML pages like Facebook, Instagram, XVideos, Pornhub, etc.)
  try {
    let probeUrl = currentUrl;
    let res: globalThis.Response | null = null;
    for (let hops = 0; hops < 5; hops++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        res = await fetch(probeUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,video/*,audio/*,image/*,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const nextLoc = new URL(res.headers.get('location')!, probeUrl).toString();
        probeUrl = await assertSafeOutboundUrl(nextLoc);
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      return {
        ok: true,
        expandedUrl,
        providerLabel: host,
        mediaType: classifyMediaType(undefined, currentUrl.pathname),
        directDownloadUrl: expandedUrl,
        refererUrl: `${currentUrl.origin}/`,
      };
    }

    const contentType = (res.headers.get('content-type') || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const dispHeader = (res.headers.get('content-disposition') || '').toLowerCase();

    // If not HTML, it is a direct downloadable asset (video, HLS m3u8, audio, image, PDF, ZIP, APK, etc.)
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      try {
        await res.body?.cancel();
      } catch {
        // Ignore stream cancel errors
      }
      const detectedFileName = extractFilenameFromHeadersAndUrl(res.headers, probeUrl);
      return {
        ok: true,
        expandedUrl: probeUrl.toString(),
        providerLabel: host,
        mediaType: classifyMediaType(contentType, probeUrl.pathname),
        directDownloadUrl: probeUrl.toString(),
        refererUrl: `${probeUrl.origin}/`,
        fileName: detectedFileName,
        title: detectedFileName,
        contentType,
      };
    }

    // HTML webpage: read up to 640 KB and extract video/audio/image/file links across all platforms
    const reader = res.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder();
      let totalBytes = 0;
      while (totalBytes < 640 * 1024) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          html += decoder.decode(value, { stream: true });
        }
      }
      try {
        await reader.cancel();
      } catch {
        // Ignore
      }
    }

    // MediaFire direct button URL inside HTML
    if (host === 'mediafire.com' || host.endsWith('.mediafire.com')) {
      const mfMatch = html.match(/href=["'](https?:\/\/download\d*\.mediafire\.com\/[^"']+)["']/i);
      if (mfMatch?.[1] && isSafeExternalUrl(mfMatch[1])) {
        const mfUrl = decodeHtmlEntities(mfMatch[1]);
        const mfName = decodeURIComponent(path.basename(new URL(mfUrl).pathname) || '') || undefined;
        return {
          ok: true,
          expandedUrl: probeUrl.toString(),
          providerLabel: 'MediaFire',
          mediaType: classifyMediaType(undefined, mfUrl),
          directDownloadUrl: mfUrl,
          fileName: mfName,
          title: mfName,
        };
      }
    }

    const title =
      extractMetaContent(html, 'property', ['og:title', 'twitter:title']) ||
      decodeHtmlEntities((html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim()) ||
      undefined;
    const thumbnailUrl = extractMetaContent(html, 'property', [
      'og:image:secure_url',
      'og:image',
      'twitter:image',
    ]);

    const extractedVideos: XVideoItem[] = [];
    const seenUrls = new Set<string>();
    const pageReferer = `${probeUrl.origin}/`;

    const addExtractedMedia = (rawCandidate: string | undefined, quality: string, isHlsHint?: boolean) => {
      if (!rawCandidate) return;
      try {
        const cleaned = decodeHtmlEntities(
          rawCandidate
            .replace(/\\\//g, '/')
            .replace(/\\u002F/gi, '/')
            .replace(/\\u0026/gi, '&')
        ).trim();
        if (!cleaned || cleaned.startsWith('blob:') || cleaned.startsWith('data:')) return;
        const absUrl = new URL(cleaned, probeUrl).toString();
        if (!isSafeExternalUrl(absUrl)) return;
        const key = absUrl.split('?')[0];
        if (seenUrls.has(key)) return;
        seenUrls.add(key);
        const isHls = Boolean(isHlsHint) || isHlsStreamUrl(absUrl);
        extractedVideos.push({
          url: absUrl,
          quality,
          isHls,
          format: isHls ? 'HLS' : undefined,
          label: isHls ? `${quality} (HLS → MP4)` : quality,
          refererUrl: pageReferer,
        });
      } catch {
        // Ignore invalid candidate
      }
    };

    // Facebook / Instagram embedded JSON URLs
    if (host.includes('facebook.com') || host.includes('instagram.com') || host.includes('threads.net')) {
      addExtractedMedia(html.match(/"browser_native_hd_url"\s*:\s*"([^"]+)"/)?.[1], 'HD (MP4)');
      addExtractedMedia(html.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/)?.[1], 'HD (MP4)');
      addExtractedMedia(html.match(/"browser_native_sd_url"\s*:\s*"([^"]+)"/)?.[1], 'SD (MP4)');
      addExtractedMedia(html.match(/"playable_url"\s*:\s*"([^"]+)"/)?.[1], 'SD (MP4)');
      addExtractedMedia(html.match(/"video_url"\s*:\s*"([^"]+)"/)?.[1], 'MP4');
    }

    // XVideos / XNXX inline html5player calls
    if (host.includes('xvideos') || host.includes('xnxx')) {
      addExtractedMedia(html.match(/setVideoUrlHigh\(\s*['"]([^'"]+)['"]\s*\)/i)?.[1], 'HD (MP4)');
      addExtractedMedia(html.match(/setVideoHLS\(\s*['"]([^'"]+)['"]\s*\)/i)?.[1], 'HLS', true);
      addExtractedMedia(html.match(/setVideoUrlLow\(\s*['"]([^'"]+)['"]\s*\)/i)?.[1], 'SD (MP4)');
    }

    // Pornhub mediaDefinitions JSON
    if (host.includes('pornhub')) {
      const phMatches = html.matchAll(/"videoUrl"\s*:\s*"([^"]+)"/gi);
      for (const m of phMatches) {
        const u = m[1];
        const q = u.match(/(1080P|720P|480P|240P)/i)?.[1] || 'MP4';
        addExtractedMedia(u, q.toUpperCase());
      }
    }

    // Standard OG / Twitter / HTML5 / JSON-LD / escaped script media candidates (including .m3u8!)
    addExtractedMedia(
      extractMetaContent(html, 'property', ['og:video:secure_url', 'og:video:url', 'og:video']),
      'MP4'
    );
    addExtractedMedia(extractMetaContent(html, 'name', ['twitter:player:stream']), 'MP4');
    addExtractedMedia(extractMetaContent(html, 'property', ['og:audio:secure_url', 'og:audio']), 'Audio');

    const tagMatches = html.matchAll(
      /<(?:video|source|audio)[^>]+src=["']([^"']+\.(?:mp4|webm|mov|m4v|m3u8|mp3|m4a|wav|ogg)(?:[^"']*)?)["']/gi
    );
    for (const m of tagMatches) {
      addExtractedMedia(m[1], isHlsStreamUrl(m[1]) ? 'HLS' : 'MP4');
    }

    const jsonMediaMatches = html.matchAll(
      /"(?:contentUrl|file|src|videoUrl|streamUrl|mp4Url|hlsUrl)"\s*:\s*"(https?:[^"]+\.(?:mp4|webm|mov|m3u8|mp3|m4a)(?:[^"]*)?)"/gi
    );
    for (const m of jsonMediaMatches) {
      addExtractedMedia(m[1], isHlsStreamUrl(m[1]) ? 'HLS' : 'MP4');
    }

    extractedVideos.sort(
      (a, b) => qualityScore(b.quality || '', b.isHls) - qualityScore(a.quality || '', a.isHls)
    );

    const chosen = extractedVideos[preferredIndex] || extractedVideos[0];
    if (chosen) {
      return {
        ok: true,
        expandedUrl: probeUrl.toString(),
        providerLabel: host,
        mediaType: classifyMediaType(undefined, chosen.url),
        directDownloadUrl: chosen.url,
        refererUrl: pageReferer,
        thumbnailUrl:
          thumbnailUrl && isSafeExternalUrl(thumbnailUrl) ? thumbnailUrl : undefined,
        title,
        videos: extractedVideos,
      };
    }

    if (dispHeader.includes('attachment')) {
      return {
        ok: true,
        expandedUrl: probeUrl.toString(),
        providerLabel: host,
        mediaType: 'file',
        directDownloadUrl: probeUrl.toString(),
        refererUrl: pageReferer,
        title,
      };
    }

    return {
      ok: true,
      expandedUrl: probeUrl.toString(),
      providerLabel: host,
      mediaType: 'webpage',
      refererUrl: pageReferer,
      thumbnailUrl:
        thumbnailUrl && isSafeExternalUrl(thumbnailUrl) ? thumbnailUrl : undefined,
      title,
      contentType,
    };
  } catch {
    return {
      ok: true,
      expandedUrl,
      providerLabel: host,
      mediaType: classifyMediaType(undefined, currentUrl.pathname),
      directDownloadUrl: expandedUrl,
      refererUrl: `${currentUrl.origin}/`,
    };
  }
}

function readJsonVideosFile(filePath: string): StoredVideo[] | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    if (!Array.isArray(parsed.videos)) return null;
    return parsed.videos;
  } catch {
    return null;
  }
}

function readDeletedVideoIds(): Set<string> {
  const ids = new Set<string>();
  for (const p of [DELETED_IDS_UPLOAD_PATH, DELETED_IDS_APP_PATH]) {
    try {
      if (!fs.existsSync(p)) continue;
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) ids.add(item.trim());
        }
      }
    } catch {
      // Ignore corrupt tombstone file
    }
  }
  return ids;
}

const deletedVideoIds = readDeletedVideoIds();

async function persistDeletedVideoIds(): Promise<void> {
  const snapshot = JSON.stringify(Array.from(deletedVideoIds), null, 2);
  for (const p of [DELETED_IDS_UPLOAD_PATH, DELETED_IDS_APP_PATH]) {
    const tmp = `${p}.${crypto.randomUUID()}.tmp`;
    await fs.promises.writeFile(tmp, snapshot, 'utf8');
    await fs.promises.rename(tmp, p);
  }
}

function resolveUploadFilePath(filename?: string): string | null {
  if (!filename) return null;
  const safeBase = path.basename(filename);
  if (!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]{2,6}$/.test(safeBase)) return null;
  const resolved = path.resolve(UPLOADS_DIR, safeBase);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
  return resolved;
}

function hasServerUploadFile(video: Pick<StoredVideo, 'sourceType' | 'videoUrl' | 'videoFilename'>): boolean {
  const candidateName =
    video.videoFilename ||
    (video.videoUrl?.startsWith('/uploads/') ? video.videoUrl.slice('/uploads/'.length) : undefined);
  if (!candidateName) return video.sourceType === 'link';
  const resolved = resolveUploadFilePath(candidateName);
  return Boolean(resolved && fs.existsSync(resolved));
}

function computeFastFileSignature(filePath: string, size: number): string {
  const fh = fs.openSync(filePath, 'r');
  try {
    const headLen = Math.min(size, 65536);
    const head = Buffer.alloc(headLen);
    fs.readSync(fh, head, 0, headLen, 0);
    const hash = crypto.createHash('sha256');
    hash.update(String(size));
    hash.update(head);
    if (size > headLen) {
      const tailLen = Math.min(size - headLen, 65536);
      const tail = Buffer.alloc(tailLen);
      fs.readSync(fh, tail, 0, tailLen, size - tailLen);
      hash.update(tail);
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fh);
  }
}

function recoverOrphanedUploads(videos: StoredVideo[]): boolean {
  let changed = false;
  try {
    const referencedFiles = new Set<string>();
    for (const v of videos) {
      if (v.videoFilename) referencedFiles.add(path.basename(v.videoFilename));
      if (v.thumbnailFilename) referencedFiles.add(path.basename(v.thumbnailFilename));
      if (v.videoUrl?.startsWith('/uploads/')) {
        referencedFiles.add(path.basename(v.videoUrl.slice('/uploads/'.length)));
      }
      if (v.thumbnailUrl?.startsWith('/uploads/')) {
        referencedFiles.add(path.basename(v.thumbnailUrl.slice('/uploads/'.length)));
      }
    }

    const entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true });
    const orphanVideos: Array<{ filename: string; fullPath: string; size: number; mtimeMs: number; sig: string }> = [];
    const orphanThumbs: Array<{ filename: string; mtimeMs: number }> = [];

    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const name = ent.name;
      if (name.startsWith('.') || name.startsWith('avatar-') || referencedFiles.has(name)) continue;
      const fullPath = path.resolve(UPLOADS_DIR, name);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (stat.size < 2048) continue;
      if (/\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(name)) {
        orphanVideos.push({
          filename: name,
          fullPath,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          sig: computeFastFileSignature(fullPath, stat.size),
        });
      } else if (/\.(jpg|jpeg|png|webp)$/i.test(name)) {
        orphanThumbs.push({ filename: name, mtimeMs: stat.mtimeMs });
      }
    }

    if (orphanVideos.length === 0) return false;

    // Group duplicate orphan files by content signature and keep the newest file per signature
    orphanVideos.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const seenSigs = new Set<string>();

    for (const ov of orphanVideos) {
      if (seenSigs.has(ov.sig)) continue;
      seenSigs.add(ov.sig);

      const syntheticId = `srv-${ov.sig.slice(0, 20)}`;
      if (deletedVideoIds.has(syntheticId) || videos.some((v) => v.id === syntheticId)) {
        continue;
      }

      // Pair with closest unreferenced thumbnail uploaded near the same time
      let pairedThumb: string | undefined;
      let bestDelta = 45_000;
      for (const th of orphanThumbs) {
        const delta = Math.abs(th.mtimeMs - ov.mtimeMs);
        if (delta < bestDelta) {
          bestDelta = delta;
          pairedThumb = th.filename;
        }
      }

      const ext = path.extname(ov.filename).toLowerCase();
      const mimeType =
        ext === '.webm'
          ? 'video/webm'
          : ext === '.mov'
            ? 'video/quicktime'
            : ext === '.ogv'
              ? 'video/ogg'
              : 'video/mp4';
      const isoTime = new Date(ov.mtimeMs).toISOString();

      videos.push({
        id: syntheticId,
        title: `វីដេអូរក្សាទុកក្នុងម៉ាស៊ីនមេ (${(ov.size / (1024 * 1024)).toFixed(1)} MB)`,
        description: 'បានស្ដារដោយស្វ័យប្រវត្តិពីឯកសារលើម៉ាស៊ីនមេ',
        category: 'កម្សាន្ត',
        authorName: 'អ្នកបង្កើតវីដេអូ',
        sourceType: 'upload',
        videoUrl: `/uploads/${ov.filename}`,
        videoFilename: ov.filename,
        ...(pairedThumb
          ? {
              thumbnailUrl: `/uploads/${pairedThumb}`,
              thumbnailFilename: pairedThumb,
            }
          : {}),
        mimeType,
        fileSize: ov.size,
        views: 0,
        likes: 0,
        likedBy: [],
        comments: [],
        ownerTokenHash: '',
        createdAt: isoTime,
        updatedAt: isoTime,
      });
      changed = true;
    }
  } catch (err) {
    console.error('Orphan recovery warning:', err);
  }
  return changed;
}

function mergeVideoLists(lists: StoredVideo[][]): StoredVideo[] {
  const byId = new Map<string, StoredVideo>();
  for (const list of lists) {
    for (const item of list) {
      if (!item || typeof item.id !== 'string' || deletedVideoIds.has(item.id)) continue;
      const existing = byId.get(item.id);
      if (!existing) {
        byId.set(item.id, item);
        continue;
      }
      const existingHasFile = hasServerUploadFile(existing);
      const itemHasFile = hasServerUploadFile(item);
      const existingUpdated = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
      const itemUpdated = new Date(item.updatedAt || item.createdAt || 0).getTime();
      const preferItem =
        (itemHasFile && !existingHasFile) ||
        (itemHasFile === existingHasFile && itemUpdated > existingUpdated);

      const base = preferItem ? item : existing;
      const other = preferItem ? existing : item;

      const commentMap = new Map<string, StoredComment>();
      for (const c of [...(base.comments || []), ...(other.comments || [])]) {
        if (c?.id && !commentMap.has(c.id)) commentMap.set(c.id, c);
      }
      const likedBy = Array.from(new Set([...(base.likedBy || []), ...(other.likedBy || [])]));

      byId.set(item.id, {
        ...base,
        ownerTokenHash: base.ownerTokenHash || other.ownerTokenHash || '',
        views: Math.max(base.views || 0, other.views || 0),
        likedBy,
        likes: Math.max(base.likes || 0, other.likes || 0, likedBy.length),
        comments: Array.from(commentMap.values()),
      });
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

function writeDbSnapshotsSync(data: DatabaseSchema) {
  const snapshot = JSON.stringify(data, null, 2);
  for (const p of [DB_PATH, DB_BACKUP_PATH, DB_UPLOAD_MIRROR_PATH, DB_APP_MIRROR_PATH]) {
    try {
      const tmp = `${p}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(tmp, snapshot, 'utf8');
      fs.renameSync(tmp, p);
    } catch {
      // Ignore individual mirror error
    }
  }
}

function loadDb(): DatabaseSchema {
  try {
    const sources = [
      readJsonVideosFile(DB_PATH),
      readJsonVideosFile(DB_BACKUP_PATH),
      readJsonVideosFile(DB_UPLOAD_MIRROR_PATH),
      readJsonVideosFile(DB_APP_MIRROR_PATH),
    ].filter((x): x is StoredVideo[] => Array.isArray(x));

    const merged = mergeVideoLists(sources);
    const recovered = recoverOrphanedUploads(merged);
    if (recovered) {
      merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    const result: DatabaseSchema = { videos: merged };
    writeDbSnapshotsSync(result);
    return result;
  } catch (err) {
    console.error('Failed to load database:', err);
    return { videos: [] };
  }
}

let dbState: DatabaseSchema = loadDb();
let writeQueue: Promise<void> = Promise.resolve();

function persistDb(): Promise<void> {
  const snapshot = JSON.stringify(dbState, null, 2);
  writeQueue = writeQueue.then(async () => {
    for (const p of [DB_PATH, DB_BACKUP_PATH, DB_UPLOAD_MIRROR_PATH, DB_APP_MIRROR_PATH]) {
      const tmpPath = `${p}.${crypto.randomUUID()}.tmp`;
      await fs.promises.writeFile(tmpPath, snapshot, 'utf8');
      await fs.promises.rename(tmpPath, p);
    }
  });
  return writeQueue;
}

function readJsonMessagesFile(filePath: string): StoredMessage[] | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<MessagesDatabaseSchema>;
    if (!Array.isArray(parsed.messages)) return null;
    return parsed.messages;
  } catch {
    return null;
  }
}

function loadMessagesDb(): MessagesDatabaseSchema {
  try {
    const sources = [
      readJsonMessagesFile(MESSAGES_DB_PATH),
      readJsonMessagesFile(MESSAGES_BACKUP_PATH),
      readJsonMessagesFile(MESSAGES_UPLOAD_MIRROR_PATH),
      readJsonMessagesFile(MESSAGES_APP_MIRROR_PATH),
    ].filter((x): x is StoredMessage[] => Array.isArray(x));

    const byId = new Map<string, StoredMessage>();
    for (const list of sources) {
      for (const msg of list) {
        if (!msg?.id) continue;
        const existing = byId.get(msg.id);
        if (!existing || (msg.likes || 0) >= (existing.likes || 0)) {
          byId.set(msg.id, msg);
        }
      }
    }
    const merged = Array.from(byId.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const snapshot = JSON.stringify({ messages: merged }, null, 2);
    for (const p of [
      MESSAGES_DB_PATH,
      MESSAGES_BACKUP_PATH,
      MESSAGES_UPLOAD_MIRROR_PATH,
      MESSAGES_APP_MIRROR_PATH,
    ]) {
      try {
        const tmp = `${p}.${crypto.randomUUID()}.tmp`;
        fs.writeFileSync(tmp, snapshot, 'utf8');
        fs.renameSync(tmp, p);
      } catch {
        // Ignore individual mirror error
      }
    }
    return { messages: merged };
  } catch (err) {
    console.error('Failed to load messages database:', err);
    return { messages: [] };
  }
}

let messagesState: MessagesDatabaseSchema = loadMessagesDb();
let messagesWriteQueue: Promise<void> = Promise.resolve();

function persistMessagesDb(): Promise<void> {
  const snapshot = JSON.stringify(messagesState, null, 2);
  messagesWriteQueue = messagesWriteQueue.then(async () => {
    for (const p of [
      MESSAGES_DB_PATH,
      MESSAGES_BACKUP_PATH,
      MESSAGES_UPLOAD_MIRROR_PATH,
      MESSAGES_APP_MIRROR_PATH,
    ]) {
      const tmpPath = `${p}.${crypto.randomUUID()}.tmp`;
      await fs.promises.writeFile(tmpPath, snapshot, 'utf8');
      await fs.promises.rename(tmpPath, p);
    }
  });
  return messagesWriteQueue;
}

function toPublicMessage(msg: StoredMessage, requesterToken?: string) {
  const isOwner =
    Boolean(requesterToken) &&
    Boolean(msg.ownerTokenHash) &&
    hashToken(requesterToken!) === msg.ownerTokenHash;
  const { ownerTokenHash: _omit, ...rest } = msg;
  return {
    ...rest,
    isOwner,
  };
}

function looksLikeHtmlOrErrorBuffer(buf: Uint8Array): boolean {
  const head = Buffer.from(buf.slice(0, 256))
    .toString('utf8')
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<script')
  );
}

async function archiveExternalMediaInBackground(
  videoId: string,
  sourceVideoUrl: string,
  sourceThumbUrl?: string,
  refererUrl?: string
): Promise<void> {
  try {
    if (!isSafeExternalUrl(sourceVideoUrl)) return;
    let currentUrl = await assertSafeOutboundUrl(sourceVideoUrl);
    let res: globalThis.Response | null = null;
    for (let hops = 0; hops < 4; hops++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      try {
        res = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'video/*,*/*;q=0.8',
            ...(refererUrl ? { Referer: refererUrl } : {}),
          },
        });
      } finally {
        clearTimeout(timer);
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        currentUrl = await assertSafeOutboundUrl(
          new URL(res.headers.get('location')!, currentUrl).toString()
        );
        continue;
      }
      break;
    }

    if (!res || !res.ok || !res.body) return;
    const ctype = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ctype.startsWith('video/') && ctype !== 'application/mp4' && !/\.(mp4|webm|mov|m4v)(\?|$)/i.test(currentUrl.pathname)) {
      await res.body.cancel().catch(() => {});
      return;
    }
    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > 145 * 1024 * 1024) {
      await res.body.cancel().catch(() => {});
      return;
    }

    const ext = VIDEO_MIME_TO_EXT[ctype] || '.mp4';
    const filename = `${crypto.randomUUID()}${ext}`;
    const destPath = path.resolve(UPLOADS_DIR, filename);
    const reader = res.body.getReader();
    const outStream = fs.createWriteStream(destPath);
    let total = 0;
    let checkedHead = false;
    let aborted = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (!checkedHead) {
          checkedHead = true;
          if (looksLikeHtmlOrErrorBuffer(value)) {
            aborted = true;
            break;
          }
        }
        total += value.byteLength;
        if (total > 145 * 1024 * 1024) {
          aborted = true;
          break;
        }
        if (!outStream.write(value)) {
          await new Promise<void>((resolve) => outStream.once('drain', resolve));
        }
      }
    } catch {
      aborted = true;
    } finally {
      await reader.cancel().catch(() => {});
      await new Promise<void>((resolve) => outStream.end(resolve));
    }

    if (aborted || total < 2048 || (contentLen > 0 && total < contentLen)) {
      safeDeleteUpload(filename);
      return;
    }

    // Archive thumbnail too if available
    let localThumbFilename: string | undefined;
    if (sourceThumbUrl && isSafeExternalUrl(sourceThumbUrl)) {
      try {
        const safeThumb = await assertSafeOutboundUrl(sourceThumbUrl);
        const tRes = await fetch(safeThumb.toString(), {
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
        if (tRes.ok) {
          const tType = (tRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
          const tExt = IMAGE_MIME_TO_EXT[tType] || '.jpg';
          const tBuf = Buffer.from(await tRes.arrayBuffer());
          if (tBuf.length > 256 && tBuf.length < 10 * 1024 * 1024 && !looksLikeHtmlOrErrorBuffer(tBuf)) {
            localThumbFilename = `${crypto.randomUUID()}${tExt}`;
            await fs.promises.writeFile(path.resolve(UPLOADS_DIR, localThumbFilename), tBuf);
          }
        }
      } catch {
        // Non-blocking thumbnail archive
      }
    }

    const target = dbState.videos.find((v) => v.id === videoId);
    if (!target) {
      safeDeleteUpload(filename);
      safeDeleteUpload(localThumbFilename);
      return;
    }
    target.videoUrl = `/uploads/${filename}`;
    target.videoFilename = filename;
    target.mimeType = ctype.startsWith('video/') ? ctype : 'video/mp4';
    target.fileSize = total;
    if (localThumbFilename) {
      target.thumbnailUrl = `/uploads/${localThumbFilename}`;
      target.thumbnailFilename = localThumbFilename;
    }
    target.updatedAt = new Date().toISOString();
    await persistDb();
  } catch {
    // Keep external link working even if archival fails
  }
}

function safeDeleteUpload(filename?: string) {
  if (!filename) return;
  const safeBase = path.basename(filename);
  const target = path.resolve(UPLOADS_DIR, safeBase);
  if (!target.startsWith(UPLOADS_DIR + path.sep)) return;
  try {
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  } catch (err) {
    console.error('Failed to remove upload file:', err);
  }
}

function toPublicVideo(video: StoredVideo, requesterToken?: string) {
  const isOwner = Boolean(
    requesterToken &&
      video.ownerTokenHash &&
      hashToken(requesterToken) === video.ownerTokenHash
  );
  const needsFileRestore = !hasServerUploadFile(video);
  const { ownerTokenHash: _hidden, videoFilename: _vf, thumbnailFilename: _tf, ...rest } =
    video;
  return {
    ...rest,
    isOwner,
    ...(needsFileRestore ? { needsFileRestore: true } : {}),
  };
}

const CHUNK_UPLOAD_DIR = path.resolve(UPLOADS_DIR, '.chunks');
fs.mkdirSync(CHUNK_UPLOAD_DIR, { recursive: true });

interface ChunkUploadSession {
  uploadId: string;
  tempFilePath: string;
  targetExt: string;
  title: string;
  description: string;
  category: string;
  authorName: string;
  sourceType: 'upload' | 'record';
  creatorToken: string;
  customId: string | null;
  durationSeconds?: number;
  mimeType: string;
  expectedSize: number;
  createdAtMs: number;
  lastActivityMs: number;
}

const chunkUploadSessions = new Map<string, ChunkUploadSession>();

function pruneStaleChunkSessions(): void {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [id, session] of chunkUploadSessions.entries()) {
    if (session.lastActivityMs < cutoff) {
      chunkUploadSessions.delete(id);
      try {
        if (fs.existsSync(session.tempFilePath)) {
          fs.unlinkSync(session.tempFilePath);
        }
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

function resolveVideoUploadExt(mimetype: string, originalname: string): string | null {
  const baseMime = (mimetype || '').split(';')[0].trim().toLowerCase();
  if (VIDEO_MIME_TO_EXT[baseMime]) {
    return VIDEO_MIME_TO_EXT[baseMime];
  }
  const origExt = path.extname(originalname || '').toLowerCase();
  if (SUPPORTED_VIDEO_EXTS.has(origExt)) {
    return origExt;
  }
  if (baseMime.startsWith('video/')) {
    return '.mp4';
  }
  return null;
}

function resolveImageUploadExt(mimetype: string, originalname: string): string | null {
  const baseMime = (mimetype || '').split(';')[0].trim().toLowerCase();
  if (IMAGE_MIME_TO_EXT[baseMime]) {
    return IMAGE_MIME_TO_EXT[baseMime];
  }
  const origExt = path.extname(originalname || '').toLowerCase();
  if (SUPPORTED_IMAGE_EXTS.has(origExt)) {
    return origExt === '.jpeg' ? '.jpg' : origExt;
  }
  if (baseMime.startsWith('image/')) {
    return '.jpg';
  }
  return null;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext =
      file.fieldname === 'video'
        ? resolveVideoUploadExt(file.mimetype, file.originalname) || '.mp4'
        : resolveImageUploadExt(file.mimetype, file.originalname) || '.jpg';
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_UPLOAD_VIDEO_BYTES, // 1000 GB max per video file
    files: 2,
  },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'video') {
      if (resolveVideoUploadExt(file.mimetype, file.originalname)) {
        cb(null, true);
        return;
      }
      cb(new Error('ប្រភេទឯកសារវីដេអូមិនត្រឹមត្រូវ (គាំទ្រ MP4, WebM, MOV, MKV, AVI, WMV, FLV, TS, 3GP, OGG)'));
      return;
    }
    if (file.fieldname === 'thumbnail') {
      if (resolveImageUploadExt(file.mimetype, file.originalname)) {
        cb(null, true);
        return;
      }
      cb(new Error('ប្រភេទរូបភាពគម្របមិនត្រឹមត្រូវ (គាំទ្រ JPG, PNG, WebP)'));
      return;
    }
    cb(new Error('Unexpected upload field'));
  },
});

interface ApkMetadata {
  fileName: string;
  version: string;
  size: number;
  uploadedAt: string;
  ownerTokenHash: string;
  minSdk?: number;
  targetSdk?: number;
  originUrl?: string;
  builtIn?: boolean;
}

function resolveExistingApkPath(): string | null {
  if (fs.existsSync(APK_FILE_PATH)) return APK_FILE_PATH;
  return null;
}

function readApkMeta(): ApkMetadata | null {
  try {
    const existingPath = resolveExistingApkPath();
    if (!existingPath || !fs.existsSync(APK_META_PATH)) {
      return null;
    }
    const raw = fs.readFileSync(APK_META_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ApkMetadata>;
    if (!parsed || typeof parsed.size !== 'number') return null;
    return {
      fileName: parsed.fileName || 'Cloud-Video-2026.apk',
      version: parsed.version || APK_VERSION_NAME,
      size: parsed.size,
      uploadedAt: parsed.uploadedAt || new Date().toISOString(),
      ownerTokenHash: parsed.ownerTokenHash || '',
      minSdk: typeof parsed.minSdk === 'number' ? parsed.minSdk : APK_MIN_SDK,
      targetSdk: typeof parsed.targetSdk === 'number' ? parsed.targetSdk : APK_TARGET_SDK,
      originUrl: typeof parsed.originUrl === 'string' ? parsed.originUrl : undefined,
      builtIn: typeof parsed.builtIn === 'boolean' ? parsed.builtIn : !parsed.ownerTokenHash,
    };
  } catch {
    return null;
  }
}

function isLocalhostOrigin(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
  } catch {
    return true;
  }
}

let builtInApkBuildPromise: Promise<ApkMetadata | null> | null = null;

async function ensureBuiltInApk(_preferredOrigin?: string): Promise<ApkMetadata | null> {
  const existingMeta = readApkMeta();
  // Preserve manually uploaded custom APKs
  if (existingMeta && existingMeta.ownerTokenHash && !existingMeta.builtIn) {
    return existingMeta;
  }

  const candidateOrigin = STANDALONE_APK_ORIGIN;
  const distIndexPath = path.resolve(__dirname, 'dist', 'index.html');
  const distMtimeMs = fs.existsSync(distIndexPath) ? fs.statSync(distIndexPath).mtimeMs : 0;
  const metaUploadedMs = existingMeta?.uploadedAt ? Date.parse(existingMeta.uploadedAt) : 0;

  const isUpToDate =
    Boolean(existingMeta && fs.existsSync(APK_FILE_PATH)) &&
    existingMeta?.version === APK_VERSION_NAME &&
    existingMeta?.minSdk === APK_MIN_SDK &&
    existingMeta?.originUrl === candidateOrigin &&
    (distMtimeMs === 0 || metaUploadedMs >= distMtimeMs);

  if (isUpToDate && existingMeta) {
    return existingMeta;
  }

  if (!canBuildOrRepackAndroidApk(APK_FILE_PATH, APK_KEYSTORE_PATH)) {
    return existingMeta;
  }

  if (!builtInApkBuildPromise) {
    builtInApkBuildPromise = (async () => {
      try {
        const result = await buildSignedAndroidApk({
          rawOriginUrl: candidateOrigin,
          outputApkPath: APK_FILE_PATH,
          keystorePath: APK_KEYSTORE_PATH,
          webAppDistDir: path.resolve(__dirname, 'dist'),
        });
        const meta: ApkMetadata = {
          fileName: 'Cloud-Video-2026.apk',
          version: result.version,
          size: result.size,
          uploadedAt: new Date().toISOString(),
          ownerTokenHash: '',
          minSdk: result.minSdk,
          targetSdk: result.targetSdk,
          originUrl: result.originUrl,
          builtIn: true,
        };
        await fs.promises.writeFile(APK_META_PATH, JSON.stringify(meta, null, 2), 'utf8');
        return meta;
      } catch (err) {
        console.error('Failed to auto-build Android 7/8 APK:', err);
        return readApkMeta();
      } finally {
        builtInApkBuildPromise = null;
      }
    })();
  }

  return builtInApkBuildPromise;
}

async function isValidApkBinary(filePath: string): Promise<boolean> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const stat = await fh.stat();
    if (stat.size < 1024) return false;
    const header = Buffer.alloc(4);
    await fh.read(header, 0, 4, 0);
    // ZIP/APK local file header magic: PK\x03\x04
    if (
      header[0] !== 0x50 ||
      header[1] !== 0x4b ||
      header[2] !== 0x03 ||
      header[3] !== 0x04
    ) {
      return false;
    }
    const manifestMarker = Buffer.from('AndroidManifest.xml', 'utf8');
    const headSize = Math.min(stat.size, 2 * 1024 * 1024);
    const headBuf = Buffer.alloc(headSize);
    await fh.read(headBuf, 0, headSize, 0);
    if (headBuf.includes(manifestMarker)) return true;

    if (stat.size > headSize) {
      const tailSize = Math.min(stat.size, 2 * 1024 * 1024);
      const tailBuf = Buffer.alloc(tailSize);
      await fh.read(tailBuf, 0, tailSize, stat.size - tailSize);
      if (tailBuf.includes(manifestMarker)) return true;
    }
    return false;
  } finally {
    await fh.close();
  }
}

const apkUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, APP_DIST_DIR),
    filename: (_req, _file, cb) => cb(null, `tmp-${crypto.randomUUID()}.apk`),
  }),
  limits: {
    fileSize: 150 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const lowerName = file.originalname.toLowerCase();
    const mime = file.mimetype.toLowerCase();
    if (
      lowerName.endsWith('.apk') ||
      mime === 'application/vnd.android.package-archive' ||
      mime === 'application/octet-stream'
    ) {
      cb(null, true);
      return;
    }
    cb(new Error('សូមជ្រើសរើសឯកសារ .apk ត្រឹមត្រូវ'));
  },
});

async function startServer() {
  const app = express();
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // Safely serve uploaded media with Range streaming support & immutable browser caching
  app.get('/uploads/:filename', (req: Request, res: Response) => {
    const rawName = req.params.filename;
    if (typeof rawName !== 'string' || !/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]{2,6}$/.test(rawName)) {
      res.status(400).json({ error: 'ឈ្មោះឯកសារមិនត្រឹមត្រូវ' });
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(403).json({ error: 'មិនមានសិទ្ធិចូលប្រើ' });
      return;
    }
    if (!fs.existsSync(resolved)) {
      res.status(404).json({ error: 'រកមិនឃើញឯកសារ' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolved);
  });

  app.get('/robots.txt', (req: Request, res: Response) => {
    const origin = getRequestOrigin(req);
    res.type('text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        '',
        `Sitemap: ${origin}/sitemap.xml`,
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const origin = getRequestOrigin(req);
    const nowIso = new Date().toISOString();
    const escapeXml = (str: string) =>
      str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const entries: Array<{ loc: string; lastmod?: string; priority: string; changefreq: string }> = [
      { loc: `${origin}/`, lastmod: nowIso, priority: '1.0', changefreq: 'daily' },
      { loc: `${origin}/download`, lastmod: nowIso, priority: '0.9', changefreq: 'daily' },
    ];

    if (resolveExistingApkPath()) {
      const apkMeta = readApkMeta();
      entries.push({
        loc: `${origin}/download/cloud-video-2026.apk`,
        lastmod: apkMeta?.uploadedAt || nowIso,
        priority: '0.8',
        changefreq: 'weekly',
      });
    }

    for (const v of dbState.videos.slice(0, 500)) {
      entries.push({
        loc: `${origin}/?v=${encodeURIComponent(v.id)}`,
        lastmod: v.updatedAt || v.createdAt || nowIso,
        priority: '0.7',
        changefreq: 'weekly',
      });
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    ${entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : ''}
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>`;

    res.type('application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.send(xml);
  });

  // Warm up built-in standalone Android 7 & 8+ APK in the background on startup
  void ensureBuiltInApk(STANDALONE_APK_ORIGIN);

  app.get('/api/app/public-info', async (req: Request, res: Response) => {
    const origin = getRequestOrigin(req);
    await ensureBuiltInApk(origin);
    const apkAvailable = Boolean(resolveExistingApkPath());
    res.json({
      publicUrl: origin,
      downloadUrl: `${origin}/?view=download`,
      apkDownloadUrl: `${origin}/download/cloud-video-2026.apk`,
      apkAvailable,
      sitemapUrl: `${origin}/sitemap.xml`,
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, count: dbState.videos.length });
  });

  app.get('/api/app/apk', async (req: Request, res: Response) => {
    const meta = (await ensureBuiltInApk(getRequestOrigin(req))) || readApkMeta();
    const token = sanitizeText(req.header('x-creator-token'), 128);
    if (!meta) {
      res.json({ available: false });
      return;
    }
    const isOwner = Boolean(
      token && meta.ownerTokenHash && hashToken(token) === meta.ownerTokenHash
    );
    res.json({
      available: true,
      fileName: meta.fileName,
      version: meta.version,
      size: meta.size,
      uploadedAt: meta.uploadedAt,
      downloadUrl: '/api/app/apk/download',
      isOwner,
      minSdk: meta.minSdk ?? APK_MIN_SDK,
      targetSdk: meta.targetSdk ?? APK_TARGET_SDK,
      builtIn: Boolean(meta.builtIn),
    });
  });

  const serveApkFile = async (req: Request, res: Response) => {
    await ensureBuiltInApk(getRequestOrigin(req));
    const apkPath = resolveExistingApkPath();
    if (!apkPath) {
      res.status(404).json({ error: 'មិនទាន់មានឯកសារ APK ត្រូវបានបង្ហោះនៅឡើយទេ' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Disposition', 'attachment; filename="Cloud-Video-2026.apk"');
    res.sendFile(apkPath);
  };

  app.get('/api/app/apk/download', serveApkFile);
  app.get('/download/cloud-video-2026.apk', serveApkFile);

  app.post(
    '/api/app/apk',
    apkUpload.single('apk'),
    async (req: Request, res: Response) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'សូមជ្រើសរើសឯកសារ .apk ជាមុនសិន' });
        return;
      }
      const cleanupTemp = () => {
        try {
          if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
      };

      try {
        if (!file.originalname.toLowerCase().endsWith('.apk')) {
          cleanupTemp();
          res.status(400).json({ error: 'ឯកសារត្រូវតែមានកន្ទុយ .apk' });
          return;
        }
        const valid = await isValidApkBinary(file.path);
        if (!valid) {
          cleanupTemp();
          res.status(400).json({
            error: 'ឯកសារនេះមិនមែនជា Android APK ត្រឹមត្រូវទេ (ខ្វះ AndroidManifest.xml)',
          });
          return;
        }

        const existingMeta = readApkMeta();
        const token =
          sanitizeText(req.header('x-creator-token'), 128) ||
          sanitizeText(req.body?.creatorToken, 128);
        if (
          existingMeta &&
          existingMeta.ownerTokenHash &&
          (!token || hashToken(token) !== existingMeta.ownerTokenHash)
        ) {
          cleanupTemp();
          res.status(403).json({
            error: 'មានតែអ្នកដែលបានបង្ហោះ APK ដំបូងប៉ុណ្ណោះដែលអាចជំនួសបាន',
          });
          return;
        }

        const version = sanitizeText(req.body?.version, 24) || '1.0.0';
        const effectiveToken = token || crypto.randomUUID();
        const meta: ApkMetadata = {
          fileName: 'Cloud-Video-2026.apk',
          version,
          size: file.size,
          uploadedAt: new Date().toISOString(),
          ownerTokenHash: hashToken(effectiveToken),
        };

        await fs.promises.rename(file.path, APK_FILE_PATH);
        await fs.promises.writeFile(
          APK_META_PATH,
          JSON.stringify(meta, null, 2),
          'utf8'
        );

        res.status(201).json({
          available: true,
          fileName: meta.fileName,
          version: meta.version,
          size: meta.size,
          uploadedAt: meta.uploadedAt,
          downloadUrl: '/api/app/apk/download',
          isOwner: true,
        });
      } catch (err) {
        cleanupTemp();
        res.status(500).json({
          error:
            err instanceof Error ? err.message : 'មិនអាចរក្សាទុកឯកសារ APK បានទេ',
        });
      }
    }
  );

  app.delete('/api/app/apk', async (req: Request, res: Response) => {
    const meta = readApkMeta();
    if (!meta) {
      res.status(404).json({ error: 'រកមិនឃើញឯកសារ APK' });
      return;
    }
    const token = sanitizeText(req.header('x-creator-token'), 128);
    if (!token || !meta.ownerTokenHash || hashToken(token) !== meta.ownerTokenHash) {
      res.status(403).json({ error: 'អ្នកមិនមានសិទ្ធិលុបឯកសារ APK នេះទេ' });
      return;
    }
    try {
      if (fs.existsSync(APK_FILE_PATH)) await fs.promises.unlink(APK_FILE_PATH);
      if (fs.existsSync(APK_META_PATH)) await fs.promises.unlink(APK_META_PATH);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'មិនអាចលុបឯកសារ APK បានទេ' });
    }
  });

  app.get('/api/videos', (req: Request, res: Response) => {
    const tokenHeader = req.header('x-creator-token') || undefined;
    const videos = dbState.videos.map((v) => toPublicVideo(v, tokenHeader));
    res.json({ videos });
  });

  async function finalizeUploadedVideoRecord(params: {
    videoFilename: string;
    videoMimeType: string;
    videoSize: number;
    thumbFilename?: string;
    title: string;
    description: string;
    category: string;
    authorName: string;
    sourceType: 'upload' | 'record';
    rawCreatorToken: string;
    customId: string | null;
    durationSeconds?: number;
  }): Promise<{ status: number; body: Record<string, unknown> }> {
    const {
      videoFilename,
      videoMimeType,
      videoSize,
      thumbFilename,
      title,
      description,
      category,
      authorName,
      sourceType,
      rawCreatorToken,
      customId,
      durationSeconds,
    } = params;

    const cleanupFiles = () => {
      safeDeleteUpload(videoFilename);
      if (thumbFilename) safeDeleteUpload(thumbFilename);
    };

    if (customId) {
      deletedVideoIds.delete(customId);
      const existing = dbState.videos.find((v) => v.id === customId);
      if (existing) {
        if (!hasServerUploadFile(existing)) {
          existing.videoUrl = `/uploads/${videoFilename}`;
          existing.videoFilename = videoFilename;
          existing.mimeType = videoMimeType;
          existing.fileSize = videoSize;
          if (
            thumbFilename &&
            (!existing.thumbnailFilename ||
              !fs.existsSync(resolveUploadFilePath(existing.thumbnailFilename) || ''))
          ) {
            existing.thumbnailUrl = `/uploads/${thumbFilename}`;
            existing.thumbnailFilename = thumbFilename;
          } else if (thumbFilename) {
            safeDeleteUpload(thumbFilename);
          }
          if (!existing.ownerTokenHash) {
            existing.ownerTokenHash = hashToken(rawCreatorToken);
          }
          existing.updatedAt = new Date().toISOString();
          await persistDb();
          return {
            status: 200,
            body: {
              video: toPublicVideo(existing, rawCreatorToken),
              creatorToken: rawCreatorToken,
              healed: true,
            },
          };
        }
        cleanupFiles();
        return {
          status: 200,
          body: {
            video: toPublicVideo(existing, rawCreatorToken),
            creatorToken: rawCreatorToken,
          },
        };
      }
    }

    const uploadedPath = resolveUploadFilePath(videoFilename);
    const uploadedSig = uploadedPath
      ? computeFastFileSignature(uploadedPath, videoSize)
      : undefined;
    const recoveredMatch = uploadedSig
      ? dbState.videos.find((v) => v.id === `srv-${uploadedSig.slice(0, 20)}`)
      : undefined;
    if (recoveredMatch && hasServerUploadFile(recoveredMatch)) {
      recoveredMatch.title = title;
      recoveredMatch.description = description;
      recoveredMatch.category = category;
      recoveredMatch.authorName = authorName;
      recoveredMatch.sourceType = sourceType;
      if (!recoveredMatch.ownerTokenHash) {
        recoveredMatch.ownerTokenHash = hashToken(rawCreatorToken);
      }
      recoveredMatch.updatedAt = new Date().toISOString();
      cleanupFiles();
      await persistDb();
      return {
        status: 200,
        body: {
          video: toPublicVideo(recoveredMatch, rawCreatorToken),
          creatorToken: rawCreatorToken,
        },
      };
    }

    const id = customId || crypto.randomUUID();
    deletedVideoIds.delete(id);

    const now = new Date().toISOString();
    const newVideo: StoredVideo = {
      id,
      title,
      description,
      category,
      authorName,
      sourceType,
      videoUrl: `/uploads/${videoFilename}`,
      videoFilename,
      thumbnailUrl: thumbFilename ? `/uploads/${thumbFilename}` : undefined,
      thumbnailFilename: thumbFilename,
      mimeType: videoMimeType,
      fileSize: videoSize,
      durationSeconds,
      views: 0,
      likes: 0,
      likedBy: [],
      comments: [],
      ownerTokenHash: hashToken(rawCreatorToken),
      createdAt: now,
      updatedAt: now,
    };

    dbState.videos.unshift(newVideo);
    await persistDb();

    return {
      status: 201,
      body: {
        video: toPublicVideo(newVideo, rawCreatorToken),
        creatorToken: rawCreatorToken,
      },
    };
  }

  app.post(
    '/api/videos/upload',
    upload.fields([
      { name: 'video', maxCount: 1 },
      { name: 'thumbnail', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const videoFile = files?.video?.[0];
      const thumbFile = files?.thumbnail?.[0];

      const cleanupUploadedFiles = () => {
        if (videoFile) safeDeleteUpload(videoFile.filename);
        if (thumbFile) safeDeleteUpload(thumbFile.filename);
      };

      try {
        if (!videoFile) {
          cleanupUploadedFiles();
          res.status(400).json({ error: 'សូមជ្រើសរើសឯកសារវីដេអូជាមុនសិន' });
          return;
        }

        const title = sanitizeText(req.body?.title, 140);
        if (!title) {
          cleanupUploadedFiles();
          res.status(400).json({ error: 'សូមបញ្ចូលចំណងជើងវីដេអូ' });
          return;
        }

        const description = sanitizeText(req.body?.description, 1200);
        const rawCategory = sanitizeText(req.body?.category, 40);
        const category = ALLOWED_CATEGORIES.has(rawCategory)
          ? rawCategory
          : 'កម្សាន្ត';
        const authorName =
          sanitizeText(req.body?.authorName, 60) || 'អ្នកបង្កើតវីដេអូ';
        const sourceType =
          req.body?.sourceType === 'record' ? 'record' : 'upload';
        const rawCreatorToken =
          sanitizeText(req.body?.creatorToken, 128) ||
          sanitizeText(req.header('x-creator-token'), 128) ||
          crypto.randomUUID();
        const customId = sanitizeId(req.body?.id);
        const durationNum = Number(req.body?.durationSeconds);
        const durationSeconds =
          Number.isFinite(durationNum) && durationNum >= 0 && durationNum <= 86400
            ? Math.round(durationNum)
            : undefined;

        const result = await finalizeUploadedVideoRecord({
          videoFilename: videoFile.filename,
          videoMimeType: videoFile.mimetype || 'video/mp4',
          videoSize: videoFile.size,
          thumbFilename: thumbFile?.filename,
          title,
          description,
          category,
          authorName,
          sourceType,
          rawCreatorToken,
          customId,
          durationSeconds,
        });

        res.status(result.status).json(result.body);
      } catch (err) {
        cleanupUploadedFiles();
        console.error('Upload error:', err);
        res.status(500).json({ error: 'មិនអាចរក្សាទុកវីដេអូបានទេ' });
      }
    }
  );

  // Chunked upload session init (avoids proxy 32MB HTTP/1.1 body limit for large videos)
  app.post('/api/videos/upload/init', (req: Request, res: Response) => {
    try {
      pruneStaleChunkSessions();
      const title = sanitizeText(req.body?.title, 140);
      if (!title) {
        res.status(400).json({ error: 'សូមបញ្ចូលចំណងជើងវីដេអូ' });
        return;
      }

      const fileName = sanitizeText(req.body?.fileName, 200) || 'video.mp4';
      const mimeType = sanitizeText(req.body?.mimeType, 100) || 'video/mp4';
      const targetExt = resolveVideoUploadExt(mimeType, fileName);
      if (!targetExt) {
        res.status(400).json({
          error: 'ប្រភេទឯកសារវីដេអូមិនត្រឹមត្រូវ (គាំទ្រ MP4, WebM, MOV, MKV, AVI, WMV, FLV, TS, 3GP, OGG)',
        });
        return;
      }

      const fileSize = Number(req.body?.fileSize);
      if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_UPLOAD_VIDEO_BYTES) {
        res.status(413).json({ error: 'ទំហំវីដេអូធំពេក (អតិបរមា 1000GB)' });
        return;
      }

      const description = sanitizeText(req.body?.description, 1200);
      const rawCategory = sanitizeText(req.body?.category, 40);
      const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : 'កម្សាន្ត';
      const authorName = sanitizeText(req.body?.authorName, 60) || 'អ្នកបង្កើតវីដេអូ';
      const sourceType = req.body?.sourceType === 'record' ? 'record' : 'upload';
      const rawCreatorToken =
        sanitizeText(req.body?.creatorToken, 128) ||
        sanitizeText(req.header('x-creator-token'), 128) ||
        crypto.randomUUID();
      const customId = sanitizeId(req.body?.id);
      const durationNum = Number(req.body?.durationSeconds);
      const durationSeconds =
        Number.isFinite(durationNum) && durationNum >= 0 && durationNum <= 86400
          ? Math.round(durationNum)
          : undefined;

      const uploadId = crypto.randomUUID();
      const tempFilePath = path.resolve(CHUNK_UPLOAD_DIR, `${uploadId}.part`);
      if (!tempFilePath.startsWith(CHUNK_UPLOAD_DIR + path.sep)) {
        res.status(400).json({ error: 'ទីតាំងឯកសារបណ្តោះអាសន្នមិនត្រឹមត្រូវ' });
        return;
      }
      fs.writeFileSync(tempFilePath, Buffer.alloc(0));

      const nowMs = Date.now();
      chunkUploadSessions.set(uploadId, {
        uploadId,
        tempFilePath,
        targetExt,
        title,
        description,
        category,
        authorName,
        sourceType,
        creatorToken: rawCreatorToken,
        customId,
        durationSeconds,
        mimeType,
        expectedSize: Math.round(fileSize),
        createdAtMs: nowMs,
        lastActivityMs: nowMs,
      });

      res.status(201).json({ uploadId });
    } catch (err) {
      console.error('Chunk upload init error:', err);
      res.status(500).json({ error: 'មិនអាចចាប់ផ្តើមការបង្ហោះវីដេអូបានទេ' });
    }
  });

  app.post(
    '/api/videos/upload/chunk/:uploadId',
    express.raw({ type: 'application/octet-stream', limit: '20mb' }),
    async (req: Request, res: Response) => {
      try {
        const uploadId = sanitizeId(req.params.uploadId);
        const session = uploadId ? chunkUploadSessions.get(uploadId) : undefined;
        if (!session) {
          res.status(404).json({ error: 'រកមិនឃើញវគ្គបង្ហោះនេះទេ (សូមសាកល្បងម្តងទៀត)' });
          return;
        }

        const callerToken = sanitizeText(req.header('x-creator-token'), 128);
        if (!callerToken || hashToken(callerToken) !== hashToken(session.creatorToken)) {
          res.status(403).json({ error: 'គ្មានសិទ្ធិបញ្ជូនផ្នែកនៃវគ្គបង្ហោះនេះទេ' });
          return;
        }

        const chunk = req.body;
        if (!Buffer.isBuffer(chunk) || chunk.length === 0) {
          res.status(400).json({ error: 'ទិន្នន័យផ្នែកវីដេអូទទេ' });
          return;
        }

        const rawOffset = req.header('x-chunk-offset');
        const offset = Number(rawOffset);
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          offset + chunk.length > session.expectedSize ||
          offset + chunk.length > MAX_UPLOAD_VIDEO_BYTES
        ) {
          res.status(400).json({ error: 'ទីតាំងទិន្នន័យផ្នែកវីដេអូមិនត្រឹមត្រូវ' });
          return;
        }

        if (!session.tempFilePath.startsWith(CHUNK_UPLOAD_DIR + path.sep)) {
          res.status(400).json({ error: 'ទីតាំងឯកសារបណ្តោះអាសន្នមិនត្រឹមត្រូវ' });
          return;
        }

        session.lastActivityMs = Date.now();
        const fh = await fs.promises.open(session.tempFilePath, 'r+');
        try {
          await fh.write(chunk, 0, chunk.length, offset);
        } finally {
          await fh.close();
        }

        res.json({ ok: true, receivedEnd: offset + chunk.length });
      } catch (err) {
        console.error('Chunk upload write error:', err);
        res.status(500).json({ error: 'មិនអាចរក្សាទុកផ្នែកនៃវីដេអូបានទេ' });
      }
    }
  );

  app.post(
    '/api/videos/upload/complete/:uploadId',
    upload.fields([{ name: 'thumbnail', maxCount: 1 }]),
    async (req: Request, res: Response) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const thumbFile = files?.thumbnail?.[0];
      const uploadId = sanitizeId(req.params.uploadId);
      const session = uploadId ? chunkUploadSessions.get(uploadId) : undefined;

      if (!session) {
        if (thumbFile) safeDeleteUpload(thumbFile.filename);
        res.status(404).json({ error: 'រកមិនឃើញវគ្គបង្ហោះនេះទេ' });
        return;
      }

      const callerToken =
        sanitizeText(req.header('x-creator-token'), 128) ||
        sanitizeText(req.body?.creatorToken, 128);
      if (!callerToken || hashToken(callerToken) !== hashToken(session.creatorToken)) {
        if (thumbFile) safeDeleteUpload(thumbFile.filename);
        res.status(403).json({ error: 'គ្មានសិទ្ធិបញ្ចប់វគ្គបង្ហោះនេះទេ' });
        return;
      }

      chunkUploadSessions.delete(session.uploadId);
      let finalFilename: string | null = null;

      try {
        if (
          !session.tempFilePath.startsWith(CHUNK_UPLOAD_DIR + path.sep) ||
          !fs.existsSync(session.tempFilePath)
        ) {
          throw new Error('បាត់បង់ឯកសារបណ្តោះអាសន្ន');
        }
        const stat = fs.statSync(session.tempFilePath);
        if (stat.size <= 0) {
          throw new Error('ឯកសារវីដេអូទទេ');
        }

        finalFilename = `${crypto.randomUUID()}${session.targetExt}`;
        const finalPath = path.resolve(UPLOADS_DIR, finalFilename);
        fs.renameSync(session.tempFilePath, finalPath);

        const result = await finalizeUploadedVideoRecord({
          videoFilename: finalFilename,
          videoMimeType: session.mimeType || 'video/mp4',
          videoSize: stat.size,
          thumbFilename: thumbFile?.filename,
          title: session.title,
          description: session.description,
          category: session.category,
          authorName: session.authorName,
          sourceType: session.sourceType,
          rawCreatorToken: session.creatorToken,
          customId: session.customId,
          durationSeconds: session.durationSeconds,
        });

        res.status(result.status).json(result.body);
      } catch (err) {
        if (finalFilename) safeDeleteUpload(finalFilename);
        if (thumbFile) safeDeleteUpload(thumbFile.filename);
        try {
          if (fs.existsSync(session.tempFilePath)) {
            fs.unlinkSync(session.tempFilePath);
          }
        } catch {
          // Ignore cleanup failure
        }
        console.error('Chunk upload complete error:', err);
        res.status(500).json({ error: 'មិនអាចបញ្ចប់ការរក្សាទុកវីដេអូបានទេ' });
      }
    }
  );

  app.delete('/api/videos/upload/abort/:uploadId', (req: Request, res: Response) => {
    const uploadId = sanitizeId(req.params.uploadId);
    const session = uploadId ? chunkUploadSessions.get(uploadId) : undefined;
    if (session) {
      const callerToken = sanitizeText(req.header('x-creator-token'), 128);
      if (!callerToken || hashToken(callerToken) !== hashToken(session.creatorToken)) {
        res.status(403).json({ error: 'គ្មានសិទ្ធិបោះបង់វគ្គបង្ហោះនេះទេ' });
        return;
      }
      chunkUploadSessions.delete(session.uploadId);
      try {
        if (
          session.tempFilePath.startsWith(CHUNK_UPLOAD_DIR + path.sep) &&
          fs.existsSync(session.tempFilePath)
        ) {
          fs.unlinkSync(session.tempFilePath);
        }
      } catch {
        // Ignore cleanup failure
      }
    }
    res.json({ ok: true });
  });

  // Sync missing DB metadata back to server when files or links exist without re-uploading blobs
  app.post('/api/videos/sync-metadata', async (req: Request, res: Response) => {
    try {
      const id = sanitizeId(req.body?.id);
      const title = sanitizeText(req.body?.title, 140);
      const rawUrl = sanitizeText(req.body?.videoUrl, 1200);
      if (!id || !title || !rawUrl) {
        res.status(400).json({ error: 'ទិន្នន័យវីដេអូមិនគ្រប់គ្រាន់' });
        return;
      }
      if (deletedVideoIds.has(id)) {
        res.status(410).json({ deleted: true });
        return;
      }
      const rawCreatorToken =
        sanitizeText(req.body?.creatorToken, 128) ||
        sanitizeText(req.header('x-creator-token'), 128) ||
        '';

      const existing = dbState.videos.find((v) => v.id === id);
      if (existing) {
        if (!existing.ownerTokenHash && rawCreatorToken && rawCreatorToken !== 'saved-vault-copy') {
          existing.ownerTokenHash = hashToken(rawCreatorToken);
          await persistDb();
        }
        res.json({
          video: toPublicVideo(existing, rawCreatorToken),
          needsFileRestore: !hasServerUploadFile(existing),
        });
        return;
      }

      const description = sanitizeText(req.body?.description, 1200);
      const rawCategory = sanitizeText(req.body?.category, 40);
      const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : 'កម្សាន្ត';
      const authorName = sanitizeText(req.body?.authorName, 60) || 'អ្នកបង្កើតវីដេអូ';
      const rawSource = req.body?.sourceType;
      const sourceType: StoredVideo['sourceType'] =
        rawSource === 'record' ? 'record' : rawSource === 'link' ? 'link' : 'upload';

      if (rawUrl.startsWith('/uploads/')) {
        const fname = rawUrl.slice('/uploads/'.length);
        const resolved = resolveUploadFilePath(fname);
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(409).json({ needsFileRestore: true });
          return;
        }
        // Check if an auto-recovered orphan already points to this exact file
        const recovered = dbState.videos.find((v) => v.videoFilename === path.basename(fname));
        if (recovered) {
          recovered.title = title;
          recovered.description = description;
          recovered.category = category;
          recovered.authorName = authorName;
          if (rawCreatorToken && rawCreatorToken !== 'saved-vault-copy' && !recovered.ownerTokenHash) {
            recovered.ownerTokenHash = hashToken(rawCreatorToken);
          }
          recovered.updatedAt = new Date().toISOString();
          await persistDb();
          res.json({ video: toPublicVideo(recovered, rawCreatorToken), healed: true });
          return;
        }

        const stat = fs.statSync(resolved);
        const rawThumb = sanitizeText(req.body?.thumbnailUrl, 500);
        const thumbName =
          rawThumb.startsWith('/uploads/') &&
          fs.existsSync(resolveUploadFilePath(rawThumb.slice('/uploads/'.length)) || '')
            ? path.basename(rawThumb.slice('/uploads/'.length))
            : undefined;
        const now = new Date().toISOString();
        const restored: StoredVideo = {
          id,
          title,
          description,
          category,
          authorName,
          sourceType,
          videoUrl: `/uploads/${path.basename(fname)}`,
          videoFilename: path.basename(fname),
          ...(thumbName
            ? { thumbnailUrl: `/uploads/${thumbName}`, thumbnailFilename: thumbName }
            : {}),
          mimeType: sanitizeText(req.body?.mimeType, 80) || 'video/mp4',
          fileSize: stat.size,
          durationSeconds:
            typeof req.body?.durationSeconds === 'number' && Number.isFinite(req.body.durationSeconds)
              ? Math.round(req.body.durationSeconds)
              : undefined,
          views: typeof req.body?.views === 'number' ? Math.max(0, Math.round(req.body.views)) : 0,
          likes: Array.isArray(req.body?.likedBy) ? req.body.likedBy.length : 0,
          likedBy: Array.isArray(req.body?.likedBy)
            ? req.body.likedBy.filter((x: unknown): x is string => typeof x === 'string').slice(0, 500)
            : [],
          comments: [],
          ownerTokenHash:
            rawCreatorToken && rawCreatorToken !== 'saved-vault-copy'
              ? hashToken(rawCreatorToken)
              : '',
          createdAt: sanitizeText(req.body?.createdAt, 64) || now,
          updatedAt: now,
        };
        dbState.videos.unshift(restored);
        await persistDb();
        res.status(201).json({ video: toPublicVideo(restored, rawCreatorToken), restored: true });
        return;
      }

      if (!isSafeExternalUrl(rawUrl)) {
        res.status(409).json({ needsFileRestore: true });
        return;
      }

      const rawThumb = sanitizeText(req.body?.thumbnailUrl, 1000);
      const rawEmbed = sanitizeText(req.body?.embedUrl, 1000);
      const now = new Date().toISOString();
      const restoredLink: StoredVideo = {
        id,
        title,
        description,
        category,
        authorName,
        sourceType: 'link',
        videoUrl: rawUrl,
        ...(rawThumb && isSafeExternalUrl(rawThumb) ? { thumbnailUrl: rawThumb } : {}),
        ...(rawEmbed && isSafeExternalUrl(rawEmbed) ? { embedUrl: rawEmbed } : {}),
        embedProvider: req.body?.embedProvider || parseVideoLink(rawUrl).embedProvider,
        durationSeconds:
          typeof req.body?.durationSeconds === 'number' && Number.isFinite(req.body.durationSeconds)
            ? Math.round(req.body.durationSeconds)
            : undefined,
        views: typeof req.body?.views === 'number' ? Math.max(0, Math.round(req.body.views)) : 0,
        likes: Array.isArray(req.body?.likedBy) ? req.body.likedBy.length : 0,
        likedBy: Array.isArray(req.body?.likedBy)
          ? req.body.likedBy.filter((x: unknown): x is string => typeof x === 'string').slice(0, 500)
          : [],
        comments: [],
        ownerTokenHash:
          rawCreatorToken && rawCreatorToken !== 'saved-vault-copy'
            ? hashToken(rawCreatorToken)
            : '',
        createdAt: sanitizeText(req.body?.createdAt, 64) || now,
        updatedAt: now,
      };
      dbState.videos.unshift(restoredLink);
      await persistDb();
      res.status(201).json({ video: toPublicVideo(restoredLink, rawCreatorToken), restored: true });
    } catch (err) {
      console.error('Metadata sync error:', err);
      res.status(500).json({ error: 'មិនអាចស្ដារទិន្នន័យវីដេអូបានទេ' });
    }
  });

  app.get('/api/links/inspect', async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.query?.url, 2000);
    if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
      res.status(400).json({ error: 'សូមបញ្ចូលតំណភ្ជាប់ត្រឹមត្រូវ (https:// ឬ http://)' });
      return;
    }
    const indexParam = Number(req.query?.index);
    const preferredIdx =
      Number.isFinite(indexParam) && indexParam >= 0 ? indexParam : 0;
    const result = await resolveUniversalLink(rawUrl, preferredIdx);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'មិនអាចវិភាគតំណនេះបានទេ' });
      return;
    }
    res.json(result);
  });

  app.get('/api/videos/resolve-x', async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.query?.url, 1000);
    if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
      res.status(400).json({ error: 'សូមបញ្ចូលតំណភ្ជាប់ Twitter / X ត្រឹមត្រូវ' });
      return;
    }
    const expandedUrl = await expandShortUrlIfNeeded(rawUrl);
    const parsed = parseVideoLink(expandedUrl);

    if (parsed.embedProvider === 'direct' && isMp4VideoUrl(expandedUrl)) {
      res.json({
        ok: true,
        expandedUrl,
        directVideoUrl: expandedUrl,
        videos: [{ url: expandedUrl }],
      });
      return;
    }

    if (parsed.embedProvider !== 'x' || !parsed.tweetId) {
      res.status(400).json({
        error: 'សូមបញ្ចូលតំណភ្ជាប់ twitter.com, x.com ឬ t.co ត្រឹមត្រូវ',
      });
      return;
    }
    const meta = await resolveXVideoMetadata(parsed.tweetId, parsed.videoIndex ?? 0);
    res.json({
      ok: true,
      tweetId: parsed.tweetId,
      expandedUrl,
      embedUrl: parsed.embedUrl,
      directVideoUrl: meta?.directVideoUrl,
      thumbnailUrl: meta?.thumbnailUrl,
      durationSeconds: meta?.durationSeconds,
      title: meta?.title,
      authorName: meta?.authorName,
      videos: meta?.videos || [],
    });
  });

  app.post('/api/videos/link', async (req: Request, res: Response) => {
    try {
      const title = sanitizeText(req.body?.title, 140);
      const rawUrl = sanitizeText(req.body?.videoUrl, 2000);
      if (!title) {
        res.status(400).json({ error: 'សូមបញ្ចូលចំណងជើងវីដេអូ' });
        return;
      }
      if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
        res.status(400).json({
          error: 'សូមបញ្ចូលតំណភ្ជាប់វីដេអូត្រឹមត្រូវ (ចាប់ផ្តើមដោយ https:// ឬ http://)',
        });
        return;
      }

      const rawThumb = sanitizeText(req.body?.thumbnailUrl, 1500);
      let thumbnailUrl =
        rawThumb && isSafeExternalUrl(rawThumb) ? rawThumb : undefined;

      const description = sanitizeText(req.body?.description, 1200);
      const rawCategory = sanitizeText(req.body?.category, 40);
      const category = ALLOWED_CATEGORIES.has(rawCategory)
        ? rawCategory
        : 'កម្សាន្ត';
      let authorName =
        sanitizeText(req.body?.authorName, 60) || 'អ្នកបង្កើតវីដេអូ';
      const rawCreatorToken =
        sanitizeText(req.body?.creatorToken, 128) ||
        sanitizeText(req.header('x-creator-token'), 128) ||
        crypto.randomUUID();

      const expandedUrl = await expandShortUrlIfNeeded(rawUrl);
      const parsedLink = parseVideoLink(expandedUrl);
      let finalVideoUrl = expandedUrl;
      let embedProvider = parsedLink.embedProvider;
      let embedUrl = parsedLink.embedUrl;
      let durationSeconds: number | undefined;
      let archiveDirectUrl: string | undefined;

      const bodyIdx = Number(req.body?.videoIndex);
      const preferredIdx =
        Number.isFinite(bodyIdx) && bodyIdx >= 0
          ? bodyIdx
          : (parsedLink.videoIndex ?? 0);

      let archiveRefererUrl: string | undefined;
      if (parsedLink.embedProvider === 'x' && parsedLink.tweetId) {
        const xMeta = await resolveXVideoMetadata(parsedLink.tweetId, preferredIdx);
        if (xMeta?.directVideoUrl) {
          finalVideoUrl = xMeta.directVideoUrl;
          archiveDirectUrl = xMeta.directVideoUrl;
          embedProvider = 'direct';
          embedUrl = parsedLink.embedUrl;
        }
        if (!thumbnailUrl && xMeta?.thumbnailUrl) {
          thumbnailUrl = xMeta.thumbnailUrl;
        }
        if (typeof xMeta?.durationSeconds === 'number') {
          durationSeconds = xMeta.durationSeconds;
        }
        if (authorName === 'អ្នកបង្កើតវីដេអូ' && xMeta?.authorName) {
          authorName = xMeta.authorName;
        }
      } else if (
        parsedLink.embedProvider === 'direct' ||
        parsedLink.embedProvider === 'spankbang' ||
        parsedLink.embedProvider === 'pornhub'
      ) {
        const universal = await resolveUniversalLink(expandedUrl, preferredIdx);
        archiveRefererUrl = universal.refererUrl;
        if (universal.directDownloadUrl) {
          finalVideoUrl = universal.directDownloadUrl;
          if (!isHlsStreamUrl(universal.directDownloadUrl)) {
            archiveDirectUrl = universal.directDownloadUrl;
            embedProvider = 'direct';
          }
        }
        if (!embedUrl && universal.embedUrl) {
          embedUrl = universal.embedUrl;
        }
        if (!thumbnailUrl && universal.thumbnailUrl) {
          thumbnailUrl = universal.thumbnailUrl;
        }
        if (typeof universal.durationSeconds === 'number') {
          durationSeconds = universal.durationSeconds;
        }
        if (authorName === 'អ្នកបង្កើតវីដេអូ' && universal.authorName) {
          authorName = universal.authorName;
        }
      }

      const customId = sanitizeId(req.body?.id);
      if (customId) {
        const existing = dbState.videos.find((v) => v.id === customId);
        if (existing) {
          res.status(200).json({
            video: toPublicVideo(existing, rawCreatorToken),
            creatorToken: rawCreatorToken,
          });
          return;
        }
      }
      const id = customId || crypto.randomUUID();
      const now = new Date().toISOString();

      const newVideo: StoredVideo = {
        id,
        title,
        description,
        category,
        authorName,
        sourceType: 'link',
        videoUrl: finalVideoUrl,
        embedProvider,
        embedUrl,
        thumbnailUrl,
        durationSeconds,
        views: 0,
        likes: 0,
        likedBy: [],
        comments: [],
        ownerTokenHash: hashToken(rawCreatorToken),
        createdAt: now,
        updatedAt: now,
      };

      dbState.videos.unshift(newVideo);
      await persistDb();

      if (archiveDirectUrl && embedProvider === 'direct') {
        void archiveExternalMediaInBackground(
          newVideo.id,
          archiveDirectUrl,
          thumbnailUrl,
          archiveRefererUrl
        );
      }

      res.status(201).json({
        video: toPublicVideo(newVideo, rawCreatorToken),
        creatorToken: rawCreatorToken,
      });
    } catch (err) {
      console.error('Link post error:', err);
      res.status(500).json({ error: 'មិនអាចរក្សាទុកតំណវីដេអូបានទេ' });
    }
  });

  app.get('/api/videos/:id/download', (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'លេខសម្គាល់មិនត្រឹមត្រូវ' });
      return;
    }
    const video = dbState.videos.find((v) => v.id === id);
    if (!video || !video.videoFilename) {
      res.status(404).json({ error: 'រកមិនឃើញឯកសារវីដេអូ' });
      return;
    }
    const safeBase = path.basename(video.videoFilename);
    const resolved = path.resolve(UPLOADS_DIR, safeBase);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'រកមិនឃើញឯកសារ' });
      return;
    }
    const ext = path.extname(safeBase) || '.mp4';
    const cleanTitle =
      video.title
        .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
        .trim()
        .slice(0, 60) || 'cloud-video-2026-video';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Disposition, Content-Length'
    );
    res.download(resolved, `${cleanTitle}${ext}`);
  });

  interface HlsPreparationResult {
    finalPlaylistUrl: URL;
    totalDurationSeconds: number;
  }

  interface HlsDownloadJob {
    id: string;
    status: 'processing' | 'ready' | 'error';
    progress: number;
    filePath: string;
    filename: string;
    asciiFallback: string;
    size: number;
    totalDurationSeconds: number;
    error?: string;
    createdAt: number;
    updatedAt: number;
  }

  const hlsDownloadJobs = new Map<string, HlsDownloadJob>();
  const HLS_JOB_TTL_MS = 10 * 60 * 1000;
  const HLS_MAX_OUTPUT_BYTES = 1024 * 1024 * 1024; // 1GB
  const DIRECT_MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024; // 1GB

  function cleanupExpiredHlsJobs() {
    const now = Date.now();
    for (const [id, job] of hlsDownloadJobs.entries()) {
      const age = now - job.updatedAt;
      if (job.status !== 'processing' && age > HLS_JOB_TTL_MS) {
        fs.promises.unlink(job.filePath).catch(() => {});
        hlsDownloadJobs.delete(id);
      } else if (job.status === 'processing' && age > 15 * 60 * 1000) {
        fs.promises.unlink(job.filePath).catch(() => {});
        hlsDownloadJobs.delete(id);
      }
    }
  }

  async function fetchHlsPlaylistWithRedirects(
    startUrl: URL,
    refererHeader?: string
  ): Promise<{ finalUrl: URL; text: string }> {
    const reqHeaders: Record<string, string> = {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: '*/*',
    };
    if (refererHeader) {
      reqHeaders.Referer = refererHeader;
      try {
        reqHeaders.Origin = new URL(refererHeader).origin;
      } catch {
        // Ignore
      }
    }

    let currentUrl = startUrl;
    let playlistRes: globalThis.Response | null = null;

    for (let hops = 0; hops < 5; hops++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        playlistRes = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: reqHeaders,
        });
      } finally {
        clearTimeout(timer);
      }

      if (
        playlistRes.status >= 300 &&
        playlistRes.status < 400 &&
        playlistRes.headers.get('location')
      ) {
        const nextResolved = new URL(
          playlistRes.headers.get('location')!,
          currentUrl
        ).toString();
        currentUrl = await assertSafeOutboundUrl(nextResolved);
        continue;
      }
      break;
    }

    if (!playlistRes || !playlistRes.ok) {
      throw new Error('មិនអាចទាញយកបញ្ជី HLS (.m3u8) ពីប្រភពដើមបានទេ');
    }

    const playlistText = (await playlistRes.text()).slice(0, 2 * 1024 * 1024);
    if (!playlistText.trimStart().startsWith('#EXTM3U')) {
      throw new Error('តំណភ្ជាប់ HLS មិនត្រឹមត្រូវ ឬត្រូវបានការពារដោយប្រភពដើម');
    }

    return { finalUrl: currentUrl, text: playlistText };
  }

  async function validateAndResolveHlsPlaylist(
    m3u8Url: URL,
    refererHeader?: string
  ): Promise<HlsPreparationResult> {
    let { finalUrl, text } = await fetchHlsPlaylistWithRedirects(
      m3u8Url,
      refererHeader
    );

    for (let depth = 0; depth < 3; depth++) {
      const lines = text.split(/\r?\n/);
      const embeddedUris = new Set<string>();
      const variants: Array<{ url: string; bandwidth: number; isHevc: boolean }> = [];
      let totalDuration = 0;

      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (!trimmed) continue;

        if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
          const bwMatch = trimmed.match(/BANDWIDTH=(\d+)/i);
          const bandwidth = bwMatch ? Number(bwMatch[1]) : 0;
          const codecsMatch = trimmed.match(/CODECS=["']([^"']+)["']/i);
          const codecs = (codecsMatch?.[1] || '').toLowerCase();
          const isHevc = codecs.includes('hev1') || codecs.includes('hvc1');
          for (let j = i + 1; j < lines.length; j++) {
            const nextTrim = lines[j].trim();
            if (!nextTrim) continue;
            if (!nextTrim.startsWith('#')) {
              const absVar = new URL(nextTrim, finalUrl).toString();
              embeddedUris.add(absVar);
              variants.push({ url: absVar, bandwidth, isHevc });
              break;
            }
          }
          continue;
        }

        if (trimmed.startsWith('#EXTINF:')) {
          const dur = parseFloat(trimmed.slice(8).split(',')[0]);
          if (Number.isFinite(dur) && dur > 0) totalDuration += dur;
          continue;
        }

        if (trimmed.startsWith('#')) {
          const uriMatch = trimmed.match(/URI=["']([^"']+)["']/i);
          if (uriMatch?.[1]) {
            embeddedUris.add(new URL(uriMatch[1], finalUrl).toString());
          }
        } else {
          embeddedUris.add(new URL(trimmed, finalUrl).toString());
        }
      }

      // SSRF defense: validate URIs referenced inside playlist
      let checked = 0;
      for (const abs of embeddedUris) {
        if (checked >= 24) break;
        await assertSafeOutboundUrl(abs);
        checked += 1;
      }

      if (variants.length > 0) {
        const h264 = variants.filter((v) => !v.isHevc);
        const pool = h264.length > 0 ? h264 : variants;
        pool.sort((a, b) => b.bandwidth - a.bandwidth);
        const nextVariantUrl = await assertSafeOutboundUrl(pool[0].url);
        const nextFetched = await fetchHlsPlaylistWithRedirects(
          nextVariantUrl,
          refererHeader
        );
        finalUrl = nextFetched.finalUrl;
        text = nextFetched.text;
        continue;
      }

      return {
        finalPlaylistUrl: finalUrl,
        totalDurationSeconds: totalDuration,
      };
    }

    return {
      finalPlaylistUrl: finalUrl,
      totalDurationSeconds: 0,
    };
  }

  function spawnFfmpegHlsPass(
    playlistUrl: string,
    ffmpegHeaders: string,
    tmpOut: string,
    mode: 'aac_bsf' | 'copy' | 'transcode_audio',
    totalDurationSeconds: number,
    onProgress?: (pct: number) => void
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const codecArgs =
        mode === 'aac_bsf'
          ? ['-c', 'copy', '-bsf:a', 'aac_adtstoasc']
          : mode === 'copy'
            ? ['-c', 'copy']
            : ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k'];

      const args = [
        '-y',
        '-loglevel',
        'error',
        '-progress',
        'pipe:1',
        '-nostats',
        '-protocol_whitelist',
        'http,https,tcp,tls,crypto',
        '-headers',
        ffmpegHeaders,
        '-i',
        playlistUrl,
        ...codecArgs,
        '-movflags',
        '+faststart',
        '-fs',
        String(HLS_MAX_OUTPUT_BYTES),
        '-t',
        '10800',
        tmpOut,
      ];

      const child = spawn('/usr/bin/ffmpeg', args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stderr = '';
      let stdoutBuf = '';
      child.stdout?.on('data', (d: Buffer) => {
        stdoutBuf += d.toString('utf8');
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() || '';
        for (const line of lines) {
          if (line.startsWith('out_time_ms=') && totalDurationSeconds > 0 && onProgress) {
            const outMs = Number(line.slice(12).trim());
            if (Number.isFinite(outMs) && outMs >= 0) {
              const outSec = outMs / 1_000_000;
              const pct = Math.min(
                96,
                Math.max(10, Math.round((outSec / totalDurationSeconds) * 90) + 6)
              );
              onProgress(pct);
            }
          }
        }
      });

      child.stderr?.on('data', (d: Buffer) => {
        if (stderr.length < 2000) stderr += d.toString('utf8');
      });

      const killTimer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('អស់ពេលកំណត់ក្នុងការបម្លែងវីដេអូ HLS'));
      }, 600_000);

      child.on('error', (err) => {
        clearTimeout(killTimer);
        reject(err);
      });

      child.on('close', (code) => {
        clearTimeout(killTimer);
        if (code === 0 && fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 1024) {
          resolve();
        } else {
          reject(new Error(stderr.trim() || 'មិនអាចបម្លែង HLS ទៅជា MP4 បានទេ'));
        }
      });
    });
  }

  async function runFfmpegHlsToMp4File(
    m3u8Url: URL,
    refererHeader: string | undefined,
    tmpOut: string,
    onProgress?: (pct: number) => void
  ): Promise<{ totalDurationSeconds: number; size: number }> {
    const resolvedDir = path.resolve(os.tmpdir());
    if (!path.resolve(tmpOut).startsWith(resolvedDir + path.sep)) {
      throw new Error('Invalid temp path');
    }

    const prep = await validateAndResolveHlsPlaylist(m3u8Url, refererHeader);
    if (onProgress) onProgress(8);

    const cleanReferer = (refererHeader || '').replace(/[\r\n]+/g, '').trim();
    let originHeader = '';
    if (cleanReferer) {
      try {
        originHeader = new URL(cleanReferer).origin;
      } catch {
        originHeader = '';
      }
    }
    const ffmpegHeaders = [
      `User-Agent: ${BROWSER_USER_AGENT}`,
      cleanReferer ? `Referer: ${cleanReferer}` : '',
      originHeader ? `Origin: ${originHeader}` : '',
    ]
      .filter(Boolean)
      .join('\r\n') + '\r\n';

    const modes: Array<'aac_bsf' | 'copy' | 'transcode_audio'> = [
      'aac_bsf',
      'copy',
      'transcode_audio',
    ];
    let lastError: unknown;
    for (const mode of modes) {
      try {
        await spawnFfmpegHlsPass(
          prep.finalPlaylistUrl.toString(),
          ffmpegHeaders,
          tmpOut,
          mode,
          prep.totalDurationSeconds,
          onProgress
        );
        const stat = fs.statSync(tmpOut);
        if (onProgress) onProgress(100);
        return {
          totalDurationSeconds: prep.totalDurationSeconds,
          size: stat.size,
        };
      } catch (err) {
        lastError = err;
        await fs.promises.unlink(tmpOut).catch(() => {});
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('មិនអាចបម្លែង HLS ទៅជា MP4 បានទេ');
  }

  async function verifyAndRemuxHlsToMp4(
    m3u8Url: URL,
    refererHeader: string | undefined,
    safeName: string,
    asciiFallback: string,
    res: Response
  ): Promise<void> {
    const tmpOut = path.resolve(os.tmpdir(), `cv2026-hls-${crypto.randomUUID()}.mp4`);
    try {
      const { size } = await runFfmpegHlsToMp4File(m3u8Url, refererHeader, tmpOut);
      const finalFilename = `${safeName}.mp4`;
      const finalAscii = `${asciiFallback}.mp4`;
      const encodedName = encodeURIComponent(finalFilename);

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Disposition, Content-Length'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${finalAscii}"; filename*=UTF-8''${encodedName}`
      );
      res.setHeader('Content-Length', String(size));

      await new Promise<void>((resolve, reject) => {
        const readStream = fs.createReadStream(tmpOut);
        readStream.on('error', reject);
        res.on('close', () => {
          readStream.destroy();
          resolve();
        });
        readStream.on('end', resolve);
        readStream.pipe(res);
      });
    } finally {
      fs.promises.unlink(tmpOut).catch(() => {});
    }
  }

  app.post('/api/download/prepare', async (req: Request, res: Response) => {
    cleanupExpiredHlsJobs();
    const rawUrl = sanitizeText(req.body?.url, 2000);
    const rawName = sanitizeText(req.body?.name, 80);
    const rawReferer = sanitizeText(req.body?.referer, 1000);
    const indexParam = Number(req.body?.index);
    const preferredIdx =
      Number.isFinite(indexParam) && indexParam >= 0 ? indexParam : 0;

    if (!rawUrl) {
      res.status(400).json({ error: 'សូមបញ្ចូលតំណសម្រាប់ទាញយក' });
      return;
    }

    try {
      let validatedExplicitReferer: string | undefined;
      if (rawReferer && isSafeExternalUrl(rawReferer)) {
        try {
          validatedExplicitReferer = (await assertSafeOutboundUrl(rawReferer)).toString();
        } catch {
          validatedExplicitReferer = undefined;
        }
      }

      const resolved = await resolveUniversalLink(rawUrl, preferredIdx);
      if (!resolved.ok) {
        res.status(400).json({ error: resolved.error || 'តំណភ្ជាប់មិនត្រឹមត្រូវ' });
        return;
      }

      const expandedInputUrl = resolved.expandedUrl || rawUrl;
      const targetUrl = resolved.directDownloadUrl || expandedInputUrl;
      const safeTarget = await assertSafeOutboundUrl(targetUrl);
      const effectiveReferer =
        validatedExplicitReferer ||
        resolved.refererUrl ||
        (() => {
          try {
            return `${new URL(expandedInputUrl).origin}/`;
          } catch {
            return undefined;
          }
        })();

      const baseCandidate =
        rawName || resolved.title || 'cloud-video-2026-file';
      const safeBaseName =
        baseCandidate
          .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
          .trim()
          .slice(0, 60) || 'cloud-video-2026-file';
      const asciiFallback =
        safeBaseName.replace(/[^\x20-\x7E]/g, '').trim() || 'cloud-video-2026-file';

      let looksHls = isHlsStreamUrl(safeTarget.toString());
      if (!looksHls) {
        try {
          const probe = await fetch(safeTarget.toString(), {
            method: 'HEAD',
            headers: {
              'User-Agent': BROWSER_USER_AGENT,
              ...(effectiveReferer ? { Referer: effectiveReferer } : {}),
            },
          });
          const ctype = (probe.headers.get('content-type') || '').toLowerCase();
          if (isHlsStreamUrl(safeTarget.toString(), ctype)) {
            looksHls = true;
          }
        } catch {
          // Ignore HEAD failures
        }
      }

      if (!looksHls) {
        const directDownloadApiUrl = `/api/download?url=${encodeURIComponent(safeTarget.toString())}&name=${encodeURIComponent(safeBaseName)}${
          effectiveReferer ? `&referer=${encodeURIComponent(effectiveReferer)}` : ''
        }`;
        res.json({
          ok: true,
          mode: 'direct',
          downloadUrl: directDownloadApiUrl,
          filename: `${safeBaseName}`,
        });
        return;
      }

      const activeJobs = Array.from(hlsDownloadJobs.values()).filter(
        (j) => j.status === 'processing'
      ).length;
      if (activeJobs >= 4) {
        res.status(429).json({
          error: 'ម៉ាស៊ីនកំពុងទាញយកវីដេអូច្រើនក្នុងពេលតែមួយ។ សូមរង់ចាំបន្តិចរួចសាកល្បងម្ដងទៀត។',
        });
        return;
      }

      const jobId = crypto.randomUUID();
      const tmpOut = path.resolve(os.tmpdir(), `cv2026-hls-job-${jobId}.mp4`);
      const job: HlsDownloadJob = {
        id: jobId,
        status: 'processing',
        progress: 6,
        filePath: tmpOut,
        filename: `${safeBaseName}.mp4`,
        asciiFallback: `${asciiFallback}.mp4`,
        size: 0,
        totalDurationSeconds: resolved.durationSeconds || 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      hlsDownloadJobs.set(jobId, job);

      void (async () => {
        try {
          const { totalDurationSeconds, size } = await runFfmpegHlsToMp4File(
            safeTarget,
            effectiveReferer,
            tmpOut,
            (pct) => {
              job.progress = pct;
              job.updatedAt = Date.now();
            }
          );
          if (totalDurationSeconds > 0) {
            job.totalDurationSeconds = totalDurationSeconds;
          }
          job.size = size;
          job.progress = 100;
          job.status = 'ready';
          job.updatedAt = Date.now();
        } catch (err) {
          job.status = 'error';
          job.error =
            err instanceof Error
              ? err.message
              : 'មិនអាចទាញយកវីដេអូ HLS បានទេ';
          job.updatedAt = Date.now();
          fs.promises.unlink(tmpOut).catch(() => {});
        }
      })();

      res.status(202).json({
        ok: true,
        mode: 'job',
        jobId,
        filename: job.filename,
        totalDurationSeconds: job.totalDurationSeconds,
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'មិនអាចរៀបចំការទាញយកវីដេអូបានទេ',
      });
    }
  });

  app.get('/api/download/status/:jobId', (req: Request, res: Response) => {
    cleanupExpiredHlsJobs();
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) {
      res.status(400).json({ error: 'Invalid job id' });
      return;
    }
    const job = hlsDownloadJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'រកមិនឃើញកិច្ចការទាញយក ឬផុតកំណត់ហើយ' });
      return;
    }
    res.json({
      ok: true,
      status: job.status,
      progress: job.progress,
      size: job.size,
      filename: job.filename,
      error: job.error,
      downloadUrl:
        job.status === 'ready' ? `/api/download/file/${job.id}` : undefined,
    });
  });

  app.get('/api/download/file/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) {
      res.status(400).json({ error: 'Invalid job id' });
      return;
    }
    const job = hlsDownloadJobs.get(jobId);
    if (!job || job.status !== 'ready') {
      res.status(404).json({ error: 'ឯកសារមិនទាន់រួចរាល់ ឬត្រូវបានលុប' });
      return;
    }
    const tmpBase = path.resolve(os.tmpdir());
    const resolvedFile = path.resolve(job.filePath);
    if (!resolvedFile.startsWith(tmpBase + path.sep) || !fs.existsSync(resolvedFile)) {
      res.status(404).json({ error: 'រកមិនឃើញឯកសារ' });
      return;
    }

    const stat = fs.statSync(resolvedFile);
    const encodedName = encodeURIComponent(job.filename);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Disposition, Content-Length'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${job.asciiFallback}"; filename*=UTF-8''${encodedName}`
    );

    const range = req.headers.range;
    if (range) {
      const m = range.match(/^bytes=(\d*)-(\d*)$/);
      if (!m) {
        res.status(416).end();
        return;
      }
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.status(416).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(resolvedFile, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(stat.size));
    job.updatedAt = Date.now();
    const stream = fs.createReadStream(resolvedFile);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    stream.pipe(res);
  });

  app.get('/api/download', async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.query?.url, 2000);
    const rawName = sanitizeText(req.query?.name, 80);
    const rawReferer = sanitizeText(req.query?.referer, 1000);
    const indexParam = Number(req.query?.index);
    const preferredIdx =
      Number.isFinite(indexParam) && indexParam >= 0 ? indexParam : 0;

    if (!rawUrl) {
      res.status(400).json({ error: 'សូមបញ្ចូលតំណសម្រាប់ទាញយក' });
      return;
    }

    try {
      let validatedExplicitReferer: string | undefined;
      if (rawReferer && isSafeExternalUrl(rawReferer)) {
        try {
          validatedExplicitReferer = (await assertSafeOutboundUrl(rawReferer)).toString();
        } catch {
          validatedExplicitReferer = undefined;
        }
      }

      const resolved = await resolveUniversalLink(rawUrl, preferredIdx);
      if (!resolved.ok) {
        res.status(400).json({
          error: resolved.error || 'តំណភ្ជាប់មិនត្រឹមត្រូវ',
          fallbackUrl: rawUrl,
        });
        return;
      }

      const expandedInputUrl = resolved.expandedUrl || rawUrl;
      const parsedInput = parseVideoLink(expandedInputUrl);

      if (parsedInput.embedProvider === 'youtube' && !resolved.directDownloadUrl) {
        res.status(422).json({
          error:
            'តំណ YouTube ត្រូវបានការពារមិនឱ្យទាញយកឯកសារដោយផ្ទាល់ទេ។ អ្នកអាចរក្សាទុកទស្សនាក្នុងគេហទំព័រ ឬទាញយកតំណ 18mh.net, Pornhub, SpankBang, TikTok, Twitter / X, Reddit, Dropbox, Google Drive, MP4, M3U8, MP3, PDF, ZIP, APK។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      if (parsedInput.embedProvider === 'pornhub' && !resolved.directDownloadUrl) {
        res.status(422).json({
          error:
            'គេហទំព័រ Pornhub បានការពារការទាញយកស្វ័យប្រវត្តិសម្រាប់តំណនេះបណ្តោះអាសន្ន។ សូមសាកល្បងបើកប្រភពដើម ឬបង្ហោះ/រក្សាទុកទស្សនាក្នុងគេហទំព័រ។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      if (parsedInput.embedProvider === 'spankbang' && !resolved.directDownloadUrl) {
        res.status(422).json({
          error:
            'គេហទំព័រ SpankBang បានបិទការទាញយកស្វ័យប្រវត្តិសម្រាប់តំណនេះបណ្តោះអាសន្ន។ សូមសាកល្បងបើកប្រភពដើម ឬបង្ហោះ/រក្សាទុកទស្សនាក្នុងគេហទំព័រ។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      if (parsedInput.embedProvider === 'x' && !resolved.directDownloadUrl) {
        res.status(422).json({
          error:
            'មិនអាចទាញយកឯកសារ MP4 ពីការបង្ហោះ Twitter / X នេះបានទេ (សូមពិនិត្យថាការបង្ហោះជាសាធារណៈ និងមានវីដេអូ)។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      if (parsedInput.embedProvider === 'vimeo' && !resolved.directDownloadUrl) {
        res.status(422).json({
          error:
            'វីដេអូ Vimeo នេះមិនអនុញ្ញាតឱ្យទាញយកឯកសារ MP4 ដោយផ្ទាល់ទេ (អាចរក្សាទុកទស្សនាក្នុងគេហទំព័របាន)។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      const targetUrl = resolved.directDownloadUrl || expandedInputUrl;
      const effectiveReferer =
        validatedExplicitReferer ||
        resolved.refererUrl ||
        (() => {
          try {
            return `${new URL(expandedInputUrl).origin}/`;
          } catch {
            return undefined;
          }
        })();

      const browserHeaders: Record<string, string> = {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: '*/*',
        ...(effectiveReferer ? { Referer: effectiveReferer } : {}),
      };

      const baseCandidate =
        rawName || resolved.title || 'cloud-video-2026-file';
      const safeBaseName =
        baseCandidate
          .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
          .trim()
          .slice(0, 60) || 'cloud-video-2026-file';
      const asciiBaseFallback =
        safeBaseName.replace(/[^\x20-\x7E]/g, '').trim() || 'cloud-video-2026-file';

      let currentUrl = await assertSafeOutboundUrl(targetUrl);

      // Handle direct HLS .m3u8 playlists via SSRF-safe ffmpeg remuxing
      if (isHlsStreamUrl(currentUrl.toString())) {
        await verifyAndRemuxHlsToMp4(
          currentUrl,
          effectiveReferer,
          safeBaseName,
          asciiBaseFallback,
          res
        );
        return;
      }

      let upstream: globalThis.Response | null = null;

      for (let hops = 0; hops < 5; hops++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        try {
          upstream = await fetch(currentUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: browserHeaders,
          });
        } finally {
          clearTimeout(timer);
        }

        if (
          upstream.status >= 300 &&
          upstream.status < 400 &&
          upstream.headers.get('location')
        ) {
          const nextLocation = upstream.headers.get('location')!;
          const resolvedNext = new URL(nextLocation, currentUrl).toString();
          currentUrl = await assertSafeOutboundUrl(resolvedNext);
          continue;
        }
        break;
      }

      if (!upstream || !upstream.ok || !upstream.body) {
        res.status(400).json({
          error:
            'មិនអាចទាញយកឯកសារពីតំណនេះបានទេ។ សូមពិនិត្យថាឯកសារបើកជាសាធារណៈ ឬសាកល្បងបើកប្រភពដើម។',
          fallbackUrl: rawUrl,
        });
        return;
      }

      const contentType = (
        upstream.headers.get('content-type') || 'application/octet-stream'
      )
        .split(';')[0]
        .trim()
        .toLowerCase();

      // If upstream returned an HLS playlist Content-Type (without .m3u8 extension)
      if (isHlsStreamUrl(currentUrl.toString(), contentType)) {
        await upstream.body.cancel().catch(() => {});
        await verifyAndRemuxHlsToMp4(
          currentUrl,
          effectiveReferer,
          safeBaseName,
          asciiBaseFallback,
          res
        );
        return;
      }

      const dispHeader = upstream.headers.get('content-disposition') || '';
      const isAttachment = dispHeader.toLowerCase().includes('attachment');

      if (
        !isAttachment &&
        (contentType.startsWith('text/html') || contentType === 'application/xhtml+xml')
      ) {
        try {
          await upstream.body.cancel();
        } catch {
          // Ignore
        }
        res.status(400).json({
          error:
            parsedInput.embedProvider === 'google_drive'
              ? 'ឯកសារ Google Drive នេះអាចជាឯកសារឯកជន (Private) ឬត្រូវការបញ្ជាក់ការទាញយកដោយផ្ទាល់។'
              : 'ទំព័រនេះមិនមានឯកសារទាញយកផ្ទាល់ ឬត្រូវបានការពារ។ សូមសាកល្បងបើកប្រភពដើម។',
          fallbackUrl:
            parsedInput.embedProvider === 'google_drive' ? targetUrl : expandedInputUrl,
        });
        return;
      }

      const hasKnownExt = DOWNLOADABLE_EXT_RE.test(currentUrl.pathname);
      const allowedDownloadMime =
        isAttachment ||
        contentType.startsWith('video/') ||
        contentType.startsWith('audio/') ||
        contentType.startsWith('image/') ||
        Boolean(ANY_MIME_TO_EXT[contentType]) ||
        contentType === 'application/octet-stream' ||
        contentType === 'binary/octet-stream' ||
        hasKnownExt;

      if (!allowedDownloadMime) {
        try {
          await upstream.body.cancel();
        } catch {
          // Ignore
        }
        res.status(400).json({
          error: 'ប្រភេទឯកសារពីតំណនេះមិនអាចទាញយកដោយផ្ទាល់បានទេ។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      const contentLength = Number(upstream.headers.get('content-length') || 0);
      if (contentLength > DIRECT_MAX_DOWNLOAD_BYTES) {
        try {
          await upstream.body.cancel();
        } catch {
          // Ignore
        }
        res.status(413).json({
          error: 'ទំហំឯកសារធំពេក (អតិបរមា 1GB)។',
          fallbackUrl: targetUrl,
        });
        return;
      }

      // Peek first chunk before committing 200 OK so HTML error pages never corrupt downloaded videos/files
      const reader = upstream.body.getReader();
      let firstChunk: Uint8Array | undefined;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          firstChunk = value;
          break;
        }
      }

      if (!firstChunk) {
        res.status(400).json({
          error: 'ឯកសារពីតំណនេះទទេ ឬមិនអាចទាញយកបានទេ។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      const expectsMediaOrBinary =
        contentType.startsWith('video/') ||
        contentType.startsWith('audio/') ||
        contentType.startsWith('image/') ||
        contentType === 'application/octet-stream' ||
        contentType === 'binary/octet-stream';
      if (expectsMediaOrBinary && looksLikeHtmlOrErrorBuffer(firstChunk)) {
        await reader.cancel().catch(() => {});
        res.status(400).json({
          error: 'ប្រភពដើមបានបញ្ជូនទំព័រ HTML ជំនួសឱ្យឯកសារវីដេអូពិត (ដើម្បីកុំឱ្យខូចឯកសារ)។ សូមសាកល្បងបើកប្រភពដើម។',
          fallbackUrl: expandedInputUrl,
        });
        return;
      }

      const upstreamFileName = extractFilenameFromHeadersAndUrl(
        upstream.headers,
        currentUrl
      );
      const extFromUpstream = upstreamFileName?.match(DOWNLOADABLE_EXT_RE)?.[0]?.toLowerCase();
      const extFromUrl = currentUrl.pathname.match(DOWNLOADABLE_EXT_RE)?.[0]?.toLowerCase();
      const ext = extFromUpstream || extFromUrl || ANY_MIME_TO_EXT[contentType] || '';

      const finalBaseCandidate =
        rawName ||
        (upstreamFileName ? upstreamFileName.replace(/\.[^.]+$/, '') : '') ||
        resolved.title ||
        'cloud-video-2026-file';
      const safeName =
        finalBaseCandidate
          .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
          .trim()
          .slice(0, 60) || 'cloud-video-2026-file';
      const asciiFallback =
        safeName.replace(/[^\x20-\x7E]/g, '').trim() || 'cloud-video-2026-file';
      const finalFilename = ext ? `${safeName}${ext}` : safeName;
      const finalAscii = ext ? `${asciiFallback}${ext}` : asciiFallback;
      const encodedName = encodeURIComponent(finalFilename);

      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Disposition, Content-Length'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${finalAscii}"; filename*=UTF-8''${encodedName}`
      );
      if (contentLength > 0) {
        res.setHeader('Content-Length', String(contentLength));
      }

      let transferred = firstChunk.byteLength;
      if (transferred > DIRECT_MAX_DOWNLOAD_BYTES) {
        await reader.cancel().catch(() => {});
        res.status(413).json({
          error: 'ទំហំឯកសារធំពេក (អតិបរមា 1GB)។',
          fallbackUrl: targetUrl,
        });
        return;
      }

      try {
        res.write(Buffer.from(firstChunk));
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          transferred += value.byteLength;
          if (transferred > DIRECT_MAX_DOWNLOAD_BYTES) {
            throw new Error('File too large');
          }
          if (!res.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => res.once('drain', resolve));
          }
        }
        res.end();
      } catch {
        await reader.cancel().catch(() => {});
        if (!res.headersSent) {
          res.status(502).json({ error: 'ការទាញយកត្រូវបានផ្អាក' });
        } else {
          res.end();
        }
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'មិនអាចទាញយកឯកសារពីតំណនេះបានទេ',
          fallbackUrl: rawUrl,
        });
      }
    }
  });

  function inferMediaReferer(targetUrl: string): string | undefined {
    try {
      const host = new URL(targetUrl).hostname.toLowerCase();
      if (
        host === '18mh.net' ||
        host.endsWith('.18mh.net') ||
        host === 'dzuxta.cn' ||
        host.endsWith('.dzuxta.cn')
      ) {
        return 'https://18mh.net/';
      }
      if (host.includes('phncdn.com') || host.includes('pornhub.com')) {
        return 'https://www.pornhub.com/';
      }
      if (host.includes('sb-cd.com') || host.includes('spankbang.com')) {
        return 'https://spankbang.com/';
      }
      if (host.includes('twimg.com')) {
        return 'https://x.com/';
      }
      if (host.includes('tiktokcdn') || host.includes('tiktokv') || host.includes('tiktok.com')) {
        return 'https://www.tiktok.com/';
      }
      if (host.includes('fbcdn.net') || host.includes('facebook.com')) {
        return 'https://www.facebook.com/';
      }
      if (host.includes('vimeocdn.com') || host.includes('vimeo.com')) {
        return 'https://vimeo.com/';
      }
    } catch {
      // Ignore invalid URL
    }
    return undefined;
  }

  // Safe HTTP Range proxy for remote media playback when external CDNs restrict Referer/CORS
  app.get('/api/media-proxy', async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.query?.url, 2000);
    const rawReferer = sanitizeText(req.query?.referer, 1000);
    if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
      res.status(400).json({ error: 'តំណភ្ជាប់មិនត្រឹមត្រូវ' });
      return;
    }
    try {
      const looksDirectMedia =
        /\.(mp4|webm|m4v|mov|ogv|mp3|m4a|wav|ogg|aac)(?:[?#]|$)/i.test(rawUrl);
      let target = rawUrl;
      let resolvedReferer: string | undefined =
        rawReferer && isSafeExternalUrl(rawReferer) ? rawReferer : undefined;

      if (!looksDirectMedia && !isHlsStreamUrl(rawUrl)) {
        const resolved = await resolveUniversalLink(rawUrl, 0);
        target = resolved.directDownloadUrl || resolved.expandedUrl || rawUrl;
        resolvedReferer = resolvedReferer || resolved.refererUrl;
      }

      if (isHlsStreamUrl(target)) {
        res.status(422).json({
          error: 'តំណនេះជាស្ទ្រីម HLS (.m3u8)',
          isHls: true,
          streamUrl: target,
        });
        return;
      }

      let currentUrl = await assertSafeOutboundUrl(target);
      resolvedReferer = resolvedReferer || inferMediaReferer(currentUrl.toString());

      const rangeHeader = req.header('range');
      const headers: Record<string, string> = {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'video/*,audio/*,*/*;q=0.8',
      };
      if (resolvedReferer) {
        headers.Referer = resolvedReferer;
        try {
          headers.Origin = new URL(resolvedReferer).origin;
        } catch {
          // Ignore invalid origin
        }
      }
      if (rangeHeader) headers.Range = rangeHeader;

      let upstream: globalThis.Response | null = null;
      for (let hops = 0; hops < 4; hops++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
          upstream = await fetch(currentUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers,
          });
        } finally {
          clearTimeout(timer);
        }
        if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.get('location')) {
          currentUrl = await assertSafeOutboundUrl(
            new URL(upstream.headers.get('location')!, currentUrl).toString()
          );
          continue;
        }
        break;
      }

      if (!upstream || (!upstream.ok && upstream.status !== 206) || !upstream.body) {
        res.status(400).json({ error: 'មិនអាចចាក់វីដេអូពីតំណនេះបានទេ' });
        return;
      }

      const ctype = upstream.headers.get('content-type') || 'video/mp4';
      const lowerType = ctype.toLowerCase();
      if (lowerType.includes('text/html')) {
        await upstream.body.cancel().catch(() => {});
        res.status(400).json({ error: 'តំណនេះមិនមែនជាឯកសារវីដេអូផ្ទាល់ទេ' });
        return;
      }
      if (lowerType.includes('mpegurl')) {
        await upstream.body.cancel().catch(() => {});
        res.status(422).json({
          error: 'តំណនេះជាស្ទ្រីម HLS (.m3u8)',
          isHls: true,
          streamUrl: currentUrl.toString(),
        });
        return;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', ctype);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const clen = upstream.headers.get('content-length');
      if (clen) res.setHeader('Content-Length', clen);
      const crange = upstream.headers.get('content-range');
      if (crange) res.setHeader('Content-Range', crange);
      const aranges = upstream.headers.get('accept-ranges');
      if (aranges) res.setHeader('Accept-Ranges', aranges);
      else res.setHeader('Accept-Ranges', 'bytes');

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('node:stream/web').ReadableStream
      );
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(400).json({ error: 'មិនអាចចាក់វីដេអូពីតំណនេះបានទេ' });
      }
    }
  });

  // Safe HLS (.m3u8 + .ts/.m4s/.mp4 segments & Range) proxy for direct in-app playback via hls.js
  app.get('/api/hls-proxy', async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.query?.url, 2000);
    const rawReferer = sanitizeText(req.query?.referer, 1000);
    if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
      res.status(400).json({ error: 'តំណ HLS មិនត្រឹមត្រូវ' });
      return;
    }

    const safeReferer =
      rawReferer && isSafeExternalUrl(rawReferer)
        ? rawReferer
        : inferMediaReferer(rawUrl);

    try {
      let currentUrl = await assertSafeOutboundUrl(rawUrl);
      const rangeHeader = req.header('range');
      const headers: Record<string, string> = {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: '*/*',
      };
      const effectiveInferredReferer =
        safeReferer || inferMediaReferer(currentUrl.toString());
      if (effectiveInferredReferer) {
        headers.Referer = effectiveInferredReferer;
        try {
          headers.Origin = new URL(effectiveInferredReferer).origin;
        } catch {
          // Ignore invalid origin
        }
      }
      if (rangeHeader) {
        headers.Range = rangeHeader;
      }

      let upstream: globalThis.Response | null = null;
      for (let hops = 0; hops < 4; hops++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20000);
        try {
          upstream = await fetch(currentUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers,
          });
        } finally {
          clearTimeout(timer);
        }
        if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.get('location')) {
          currentUrl = await assertSafeOutboundUrl(
            new URL(upstream.headers.get('location')!, currentUrl).toString()
          );
          continue;
        }
        break;
      }

      if (!upstream || (!upstream.ok && upstream.status !== 206) || !upstream.body) {
        res.status(400).json({ error: 'មិនអាចទាញយកស្ទ្រីម HLS បានទេ' });
        return;
      }

      const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('text/html')) {
        await upstream.body.cancel().catch(() => {});
        res.status(400).json({ error: 'តំណនេះមិនមែនជាស្ទ្រីម HLS ទេ' });
        return;
      }

      const isPlaylist =
        !rangeHeader &&
        (ctype.includes('mpegurl') ||
          ctype.includes('m3u8') ||
          isHlsStreamUrl(currentUrl.toString()) ||
          currentUrl.pathname.toLowerCase().endsWith('.m3u8'));

      if (isPlaylist) {
        const rawText = await upstream.text();
        const text = rawText.replace(/^\uFEFF/, '');
        if (text.length > 2 * 1024 * 1024 || !text.trimStart().startsWith('#EXTM3U')) {
          res.status(400).json({ error: 'ទម្រង់បញ្ជី HLS មិនត្រឹមត្រូវ' });
          return;
        }
        const effectiveReferer =
          effectiveInferredReferer || `${currentUrl.origin}/`;
        const refSuffix = `&referer=${encodeURIComponent(effectiveReferer)}`;
        const toProxyUrl = (rawRef: string): string => {
          try {
            const abs = new URL(rawRef.trim(), currentUrl).toString();
            if (!isSafeExternalUrl(abs)) return rawRef;
            return `/api/hls-proxy?url=${encodeURIComponent(abs)}${refSuffix}`;
          } catch {
            return rawRef;
          }
        };

        const rewritten = text
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI=(?:"([^"]+)"|'([^']+)')/gi, (_m, q1: string, q2: string) => {
                const uriVal = q1 || q2 || '';
                return `URI="${toProxyUrl(uriVal)}"`;
              });
            }
            return toProxyUrl(trimmed);
          })
          .join('\n');

        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(rewritten);
        return;
      }

      const clen = Number(upstream.headers.get('content-length') || '0');
      if (clen > 50 * 1024 * 1024) {
        await upstream.body.cancel().catch(() => {});
        res.status(413).json({ error: 'ទំហំផ្នែក HLS ធំពេក' });
        return;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', ctype || 'video/mp2t');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (clen > 0) res.setHeader('Content-Length', String(clen));
      const crange = upstream.headers.get('content-range');
      if (crange) res.setHeader('Content-Range', crange);
      const aranges = upstream.headers.get('accept-ranges');
      if (aranges) res.setHeader('Accept-Ranges', aranges);

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('node:stream/web').ReadableStream
      );
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(400).json({ error: 'មិនអាចចាក់ស្ទ្រីម HLS បានទេ' });
      }
    }
  });

  app.post('/api/videos/:id/view', async (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'លេខសម្គាល់មិនត្រឹមត្រូវ' });
      return;
    }
    const video = dbState.videos.find((v) => v.id === id);
    if (!video) {
      res.status(404).json({ error: 'រកមិនឃើញវីដេអូ' });
      return;
    }
    video.views += 1;
    await persistDb();
    res.json({ views: video.views });
  });

  app.post('/api/videos/:id/like', async (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    const voterId = sanitizeText(req.body?.voterId, 128);
    if (!id || !voterId) {
      res.status(400).json({ error: 'ទិន្នន័យមិនត្រឹមត្រូវ' });
      return;
    }
    const video = dbState.videos.find((v) => v.id === id);
    if (!video) {
      res.status(404).json({ error: 'រកមិនឃើញវីដេអូ' });
      return;
    }
    const idx = video.likedBy.indexOf(voterId);
    if (idx === -1) {
      video.likedBy.push(voterId);
    } else {
      video.likedBy.splice(idx, 1);
    }
    video.likes = video.likedBy.length;
    await persistDb();
    res.json({ likes: video.likes, likedBy: video.likedBy });
  });

  app.post('/api/profile/avatar', async (req: Request, res: Response) => {
    const raw = typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl.trim() : '';
    const match = raw.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'ទម្រង់រូបភាពមិនត្រឹមត្រូវ (គាំទ្រ JPG, PNG, WebP)' });
      return;
    }

    const imgType = match[1].toLowerCase();
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.byteLength < 64 || buffer.byteLength > 750 * 1024) {
      res.status(400).json({ error: 'ទំហំរូបភាពត្រូវតែតូចជាង 750 KB' });
      return;
    }

    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng =
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    const isWebp =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    if (
      ((imgType === 'jpeg' || imgType === 'jpg') && !isJpeg) ||
      (imgType === 'png' && !isPng) ||
      (imgType === 'webp' && !isWebp)
    ) {
      res.status(400).json({ error: 'ឯកសាររូបភាពមិនត្រឹមត្រូវទេ' });
      return;
    }

    const ext = imgType === 'png' ? '.png' : imgType === 'webp' ? '.webp' : '.jpg';
    const filename = `avatar-${crypto.randomUUID()}${ext}`;
    const targetPath = path.join(UPLOADS_DIR, filename);
    await fs.promises.writeFile(targetPath, buffer);
    res.status(201).json({ avatarUrl: `/uploads/${filename}` });
  });

  app.post('/api/videos/:id/comments', async (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'លេខសម្គាល់មិនត្រឹមត្រូវ' });
      return;
    }
    const video = dbState.videos.find((v) => v.id === id);
    if (!video) {
      res.status(404).json({ error: 'រកមិនឃើញវីដេអូ' });
      return;
    }
    const text = sanitizeText(req.body?.text, 500);
    if (!text) {
      res.status(400).json({ error: 'សូមសរសេរមតិយោបល់ជាមុនសិន' });
      return;
    }
    const authorName =
      sanitizeText(req.body?.authorName, 60) || 'ទស្សនិកជន';
    const rawAvatar =
      typeof req.body?.authorAvatar === 'string'
        ? req.body.authorAvatar.trim().slice(0, 300)
        : '';
    const authorAvatar =
      rawAvatar &&
      (/^\/uploads\/avatar-[a-zA-Z0-9-]+\.(jpg|png|webp)$/.test(rawAvatar) ||
        isSafeExternalUrl(rawAvatar))
        ? rawAvatar
        : undefined;
    const comment: StoredComment = {
      id: crypto.randomUUID(),
      authorName,
      ...(authorAvatar ? { authorAvatar } : {}),
      text,
      createdAt: new Date().toISOString(),
    };
    video.comments.unshift(comment);
    await persistDb();
    res.status(201).json({ comment });
  });

  app.patch('/api/videos/:id', async (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    const token =
      sanitizeText(req.header('x-creator-token'), 128) ||
      sanitizeText(req.body?.creatorToken, 128);
    if (!id || !token) {
      res.status(401).json({ error: 'មិនមានសិទ្ធិកែប្រែវីដេអូនេះ' });
      return;
    }
    const video = dbState.videos.find((v) => v.id === id);
    if (!video) {
      res.status(404).json({ error: 'រកមិនឃើញវីដេអូ' });
      return;
    }
    if (hashToken(token) !== video.ownerTokenHash) {
      res.status(403).json({ error: 'អ្នកមិនមែនជាម្ចាស់វីដេអូនេះទេ' });
      return;
    }
    const nextTitle = sanitizeText(req.body?.title, 140);
    if (nextTitle) video.title = nextTitle;
    if (typeof req.body?.description === 'string') {
      video.description = sanitizeText(req.body.description, 1200);
    }
    const nextCat = sanitizeText(req.body?.category, 40);
    if (ALLOWED_CATEGORIES.has(nextCat)) {
      video.category = nextCat;
    }
    video.updatedAt = new Date().toISOString();
    await persistDb();
    res.json({ video: toPublicVideo(video, token) });
  });

  app.delete('/api/videos/:id', async (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'លេខសម្គាល់វីដេអូមិនត្រឹមត្រូវ' });
      return;
    }
    const idx = dbState.videos.findIndex((v) => v.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'រកមិនឃើញវីដេអូ' });
      return;
    }
    const video = dbState.videos[idx];
    const token =
      sanitizeText(req.header('x-creator-token'), 128) ||
      sanitizeText(req.body?.creatorToken, 128) ||
      sanitizeText(req.query?.creatorToken, 128);
    if (
      video.ownerTokenHash &&
      (!token || hashToken(token) !== video.ownerTokenHash)
    ) {
      res.status(403).json({
        error: 'មានតែម្ចាស់វីដេអូប៉ុណ្ណោះដែលអាចលុបវីដេអូនេះបាន (ការពារកុំឱ្យបាត់វីដេអូ)។',
      });
      return;
    }
    dbState.videos.splice(idx, 1);
    deletedVideoIds.add(id);
    safeDeleteUpload(video.videoFilename);
    safeDeleteUpload(video.thumbnailFilename);
    await persistDeletedVideoIds();
    await persistDb();
    res.json({ ok: true });
  });

  // Video Messages & Sharing Hub Endpoints
  app.get('/api/messages', (req: Request, res: Response) => {
    const tokenHeader = sanitizeText(req.header('x-creator-token'), 128);
    const messages = messagesState.messages.map((m) =>
      toPublicMessage(m, tokenHeader)
    );
    res.json({ messages });
  });

  app.post('/api/messages', async (req: Request, res: Response) => {
    try {
      const text = sanitizeText(req.body?.text, 1500);
      const rawVideoId = sanitizeId(req.body?.videoId);
      const rawVideoUrl = sanitizeText(req.body?.videoUrl, 2000);

      if (!text && !rawVideoId && !rawVideoUrl) {
        res.status(400).json({
          error: 'សូមសរសេរសារ ឬភ្ជាប់វីដេអូជាមុនសិន',
        });
        return;
      }

      const senderName =
        sanitizeText(req.body?.senderName, 60) || 'អ្នកប្រើប្រាស់';
      const recipientName = sanitizeText(req.body?.recipientName, 60) || undefined;

      const rawAvatar =
        typeof req.body?.senderAvatar === 'string'
          ? req.body.senderAvatar.trim().slice(0, 300)
          : '';
      const senderAvatar =
        rawAvatar &&
        (/^\/uploads\/avatar-[a-zA-Z0-9-]+\.(jpg|png|webp)$/.test(rawAvatar) ||
          isSafeExternalUrl(rawAvatar))
          ? rawAvatar
          : undefined;

      const rawCreatorToken =
        sanitizeText(req.body?.creatorToken, 128) ||
        sanitizeText(req.header('x-creator-token'), 128) ||
        crypto.randomUUID();

      let videoId: string | undefined;
      let videoTitle: string | undefined = sanitizeText(req.body?.videoTitle, 140) || undefined;
      let videoUrl: string | undefined;
      let thumbnailUrl: string | undefined;
      let embedUrl: string | undefined;
      let embedProvider: StoredVideo['embedProvider'] | undefined;

      if (rawVideoId) {
        const linked = dbState.videos.find((v) => v.id === rawVideoId);
        if (linked) {
          videoId = linked.id;
          videoTitle = linked.title;
          videoUrl = linked.videoUrl;
          thumbnailUrl = linked.thumbnailUrl;
          embedUrl = linked.embedUrl;
          embedProvider = linked.embedProvider;
        }
      }

      if (!videoUrl && rawVideoUrl) {
        if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(rawVideoUrl)) {
          videoUrl = rawVideoUrl;
        } else if (isSafeExternalUrl(rawVideoUrl)) {
          const expanded = await expandShortUrlIfNeeded(rawVideoUrl);
          const parsedLink = parseVideoLink(expanded);
          videoUrl = expanded;
          embedProvider = parsedLink.embedProvider;
          embedUrl = parsedLink.embedUrl;
          if (
            parsedLink.embedProvider === 'direct' ||
            parsedLink.embedProvider === 'spankbang' ||
            parsedLink.embedProvider === 'pornhub'
          ) {
            try {
              const inspected = await resolveUniversalLink(expanded, 0);
              if (inspected.ok) {
                videoTitle = videoTitle || inspected.title || inspected.providerLabel;
                thumbnailUrl = inspected.thumbnailUrl;
                embedUrl = embedUrl || inspected.embedUrl;
              }
            } catch {
              // Keep base link metadata if inspection fails
            }
          }
          if (!videoTitle) {
            videoTitle = parsedLink.embedProvider === 'pornhub'
              ? 'Pornhub Video'
              : parsedLink.embedProvider === 'spankbang'
                ? 'SpankBang Video'
                : 'តំណវីដេអូ';
          }
        } else {
          res.status(400).json({
            error: 'តំណភ្ជាប់វីដេអូមិនត្រឹមត្រូវ ឬមិនត្រូវបានអនុញ្ញាត',
          });
          return;
        }
      }

      const rawThumb = sanitizeText(req.body?.thumbnailUrl, 1000);
      if (!thumbnailUrl && rawThumb && (isSafeExternalUrl(rawThumb) || /^\/uploads\/[a-zA-Z0-9._-]+$/.test(rawThumb))) {
        thumbnailUrl = rawThumb;
      }

      let replyToId: string | undefined;
      let replyToSender: string | undefined;
      let replyToText: string | undefined;
      const reqReplyId = sanitizeId(req.body?.replyToId);
      if (reqReplyId) {
        const parentMsg = messagesState.messages.find((m) => m.id === reqReplyId);
        if (parentMsg) {
          replyToId = parentMsg.id;
          replyToSender = parentMsg.senderName;
          replyToText = (parentMsg.text || parentMsg.videoTitle || 'វីដេអូ').slice(0, 120);
        }
      }

      const message: StoredMessage = {
        id: crypto.randomUUID(),
        senderName,
        ...(senderAvatar ? { senderAvatar } : {}),
        ...(recipientName ? { recipientName } : {}),
        text,
        ...(videoId ? { videoId } : {}),
        ...(videoTitle ? { videoTitle } : {}),
        ...(videoUrl ? { videoUrl } : {}),
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        ...(embedUrl ? { embedUrl } : {}),
        ...(embedProvider ? { embedProvider } : {}),
        ...(replyToId ? { replyToId, replyToSender, replyToText } : {}),
        likes: 0,
        likedBy: [],
        ownerTokenHash: hashToken(rawCreatorToken),
        createdAt: new Date().toISOString(),
      };

      messagesState.messages.unshift(message);
      if (messagesState.messages.length > 500) {
        messagesState.messages = messagesState.messages.slice(0, 500);
      }
      await persistMessagesDb();

      res.status(201).json({
        message: toPublicMessage(message, rawCreatorToken),
        creatorToken: rawCreatorToken,
      });
    } catch (err) {
      console.error('Message post error:', err);
      res.status(500).json({ error: 'មិនអាចផ្ញើសារវីដេអូបានទេ' });
    }
  });

  app.post('/api/messages/:id/like', async (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    const voterId = sanitizeId(req.body?.voterId) || 'anonymous';
    if (!id) {
      res.status(400).json({ error: 'លេខសម្គាល់សារមិនត្រឹមត្រូវ' });
      return;
    }
    const msg = messagesState.messages.find((m) => m.id === id);
    if (!msg) {
      res.status(404).json({ error: 'រកមិនឃើញសារ' });
      return;
    }
    const idx = msg.likedBy.indexOf(voterId);
    if (idx === -1) {
      msg.likedBy.push(voterId);
    } else {
      msg.likedBy.splice(idx, 1);
    }
    msg.likes = msg.likedBy.length;
    await persistMessagesDb();
    res.json({ likes: msg.likes, likedBy: msg.likedBy });
  });

  app.delete('/api/messages/:id', async (req: Request, res: Response) => {
    const id = sanitizeId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'លេខសម្គាល់សារមិនត្រឹមត្រូវ' });
      return;
    }
    const idx = messagesState.messages.findIndex((m) => m.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'រកមិនឃើញសារ' });
      return;
    }
    const msg = messagesState.messages[idx];
    const token =
      sanitizeText(req.header('x-creator-token'), 128) ||
      sanitizeText(req.body?.creatorToken, 128) ||
      sanitizeText(req.query?.creatorToken, 128);
    if (
      msg.ownerTokenHash &&
      (!token || hashToken(token) !== msg.ownerTokenHash)
    ) {
      res.status(403).json({ error: 'អ្នកមិនមែនជាម្ចាស់សារនេះទេ' });
      return;
    }
    messagesState.messages.splice(idx, 1);
    await persistMessagesDb();
    res.json({ ok: true });
  });

  // Multer & API error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'ទំហំវីដេអូធំពេក (អតិបរមា 1000GB)' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err.message || 'មានបញ្ហាបច្ចេកទេស' });
  });

  const httpServer = http.createServer(app);

  if (IS_PRODUCTION) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Cloud Video 2026 server listening on http://0.0.0.0:${PORT}`);
  });
  httpServer.requestTimeout = 30 * 60 * 1000;
  httpServer.headersTimeout = 65 * 1000;
  httpServer.keepAliveTimeout = 60 * 1000;

  const flushAndExit = async () => {
    try {
      await Promise.allSettled([writeQueue, messagesWriteQueue, persistDb(), persistMessagesDb()]);
    } finally {
      httpServer.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    }
  };
  process.once('SIGINT', () => void flushAndExit());
  process.once('SIGTERM', () => void flushAndExit());
}

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
