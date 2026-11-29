import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import { buildAndroidProjectZip } from './androidProjectZip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const APP_DIST_DIR = path.resolve(DATA_DIR, 'app');
const APK_FILE_PATH = path.resolve(APP_DIST_DIR, 'MekongReel.apk');
const APK_META_PATH = path.resolve(APP_DIST_DIR, 'apk-meta.json');
const DB_PATH = path.resolve(DATA_DIR, 'videos.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(APP_DIST_DIR, { recursive: true });

interface StoredComment {
  id: string;
  authorName: string;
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
  embedProvider?: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'direct';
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

const ALLOWED_CATEGORIES = new Set([
  'វីដេអូខ្លី',
  'តន្ត្រី',
  'អប់រំ',
  'កម្សាន្ត',
  'បច្ចេកវិទ្យា',
  'ទេសចរណ៍',
]);

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
  'video/x-matroska': '.mkv',
  'video/x-m4v': '.m4v',
};

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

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
    host === 'goo.gl'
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

function parseVideoLink(rawUrl: string): {
  embedProvider: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'direct';
  embedUrl?: string;
  tweetId?: string;
  videoIndex?: number;
} {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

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
          embedUrl: `https://www.youtube.com/embed/${id}`,
        };
      }
    }

    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0]?.trim();
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return {
          embedProvider: 'youtube',
          embedUrl: `https://www.youtube.com/embed/${id}`,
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
}

interface XResolvedMedia {
  directVideoUrl?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  title?: string;
  authorName?: string;
  videos: XVideoItem[];
}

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
      { 'User-Agent': 'MekongReel/1.0', Accept: 'application/json' },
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
  mediaType: UniversalMediaType;
  directDownloadUrl?: string;
  embedUrl?: string;
  thumbnailUrl?: string;
  title?: string;
  authorName?: string;
  videos?: XVideoItem[];
  fileName?: string;
  contentType?: string;
  error?: string;
}

function classifyMediaType(contentType?: string, urlPath?: string): UniversalMediaType {
  const mime = (contentType || '').split(';')[0].trim().toLowerCase();
  const pathLower = (urlPath || '').toLowerCase();
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp)$/i.test(pathLower)) {
    return 'video';
  }
  if (mime.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|aac|flac)$/i.test(pathLower)) {
    return 'audio';
  }
  if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(pathLower)) {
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

  // 1. Twitter / X
  if (parsedVideo.embedProvider === 'x' && parsedVideo.tweetId) {
    const meta = await resolveXVideoMetadata(parsedVideo.tweetId, preferredIndex);
    return {
      ok: true,
      expandedUrl,
      providerLabel: 'Twitter / X',
      mediaType: 'video',
      directDownloadUrl: meta?.directVideoUrl,
      embedUrl: parsedVideo.embedUrl,
      thumbnailUrl: meta?.thumbnailUrl,
      title: meta?.title,
      authorName: meta?.authorName,
      videos: meta?.videos || [],
    };
  }

  // 2. YouTube (embed only)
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

  // 5. GitHub blob -> raw.githubusercontent.com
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

  // 6. Vimeo -> progressive MP4 config
  if (parsedVideo.embedProvider === 'vimeo' && parsedVideo.embedUrl) {
    try {
      const configBase = parsedVideo.embedUrl.split('?')[0];
      const queryPart = parsedVideo.embedUrl.includes('?')
        ? `?${parsedVideo.embedUrl.split('?')[1]}`
        : '';
      const cfgJson = await fetchJsonSafe<{
        video?: { title?: string; owner?: { name?: string }; thumbs?: Record<string, string> };
        request?: { files?: { progressive?: Array<{ url?: string; width?: number }> } };
      }>(
        `${configBase}/config${queryPart}`,
        {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
        5000
      );
      const progressive = cfgJson?.request?.files?.progressive || [];
      const best = [...progressive]
        .filter((item) => typeof item.url === 'string' && isSafeExternalUrl(item.url))
        .sort((a, b) => (b.width || 0) - (a.width || 0))[0];
      return {
        ok: true,
        expandedUrl,
        providerLabel: 'Vimeo',
        mediaType: 'video',
        directDownloadUrl: best?.url,
        embedUrl: parsedVideo.embedUrl,
        thumbnailUrl: cfgJson?.video?.thumbs?.['640'] || cfgJson?.video?.thumbs?.base,
        title: cfgJson?.video?.title,
        authorName: cfgJson?.video?.owner?.name,
      };
    } catch {
      return {
        ok: true,
        expandedUrl,
        providerLabel: 'Vimeo',
        mediaType: 'video',
        embedUrl: parsedVideo.embedUrl,
      };
    }
  }

  // 7. Streamable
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
      const rawVid = sJson?.files?.mp4?.url || sJson?.files?.['mp4-mobile']?.url;
      const vidUrl = rawVid
        ? rawVid.startsWith('//')
          ? `https:${rawVid}`
          : rawVid
        : undefined;
      if (vidUrl && isSafeExternalUrl(vidUrl)) {
        return {
          ok: true,
          expandedUrl,
          providerLabel: 'Streamable',
          mediaType: 'video',
          directDownloadUrl: vidUrl,
          thumbnailUrl: sJson?.thumbnail_url?.startsWith('//')
            ? `https:${sJson.thumbnail_url}`
            : sJson?.thumbnail_url,
          title: sJson?.title,
        };
      }
    }
  }

  // 8. Reddit
  if (host === 'reddit.com' || host === 'old.reddit.com' || host.endsWith('.reddit.com')) {
    try {
      const jsonUrl = `${currentUrl.origin}${currentUrl.pathname.replace(/\/+$/, '')}.json`;
      const res = await fetch((await assertSafeOutboundUrl(jsonUrl)).toString(), {
        headers: { 'User-Agent': 'MekongReel/1.0', Accept: 'application/json' },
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
                secure_media?: { reddit_video?: { fallback_url?: string } };
                media?: { reddit_video?: { fallback_url?: string } };
              };
            }>;
          };
        }>;
        const post = listing?.[0]?.data?.children?.[0]?.data;
        const videoFallback =
          post?.secure_media?.reddit_video?.fallback_url ||
          post?.media?.reddit_video?.fallback_url;
        const candidateUrl = videoFallback || post?.url_overridden_by_dest;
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
          };
        }
      }
    } catch {
      // Fall through to generic probe
    }
  }

  // 9. TikTok
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    const tikData = await fetchJsonSafe<{
      code?: number;
      data?: {
        title?: string;
        cover?: string;
        play?: string;
        hdplay?: string;
        wmplay?: string;
        author?: { nickname?: string; unique_id?: string };
      };
    }>(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(expandedUrl)}`,
      { Accept: 'application/json', 'User-Agent': 'MekongReel/1.0' },
      6000
    );
    const tk = tikData?.data;
    const directPlay = tk?.hdplay || tk?.play || tk?.wmplay;
    if (directPlay && isSafeExternalUrl(directPlay)) {
      return {
        ok: true,
        expandedUrl,
        providerLabel: 'TikTok',
        mediaType: 'video',
        directDownloadUrl: directPlay,
        thumbnailUrl: tk?.cover && isSafeExternalUrl(tk.cover) ? tk.cover : undefined,
        title: tk?.title,
        authorName: tk?.author?.nickname || (tk?.author?.unique_id ? `@${tk.author.unique_id}` : undefined),
      };
    }
  }

  // 10. Generic SSRF-safe probe (supports ANY direct file, image, audio, PDF, ZIP, APK, OR HTML page with media metadata)
  try {
    let probeUrl = currentUrl;
    let res: globalThis.Response | null = null;
    for (let hops = 0; hops < 5; hops++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        res = await fetch(probeUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,video/*,audio/*,image/*,*/*;q=0.8',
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
      };
    }

    const contentType = (res.headers.get('content-type') || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const dispHeader = (res.headers.get('content-disposition') || '').toLowerCase();

    // If not HTML, it is a direct downloadable asset (video, audio, image, PDF, ZIP, APK, etc.)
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
        fileName: detectedFileName,
        title: detectedFileName,
        contentType,
      };
    }

    // HTML webpage: read up to 512 KB and look for direct download or embedded video/audio/image
    const reader = res.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder();
      let totalBytes = 0;
      while (totalBytes < 512 * 1024) {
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

    const rawMediaCandidate =
      extractMetaContent(html, 'property', [
        'og:video:secure_url',
        'og:video:url',
        'og:video',
      ]) ||
      extractMetaContent(html, 'name', ['twitter:player:stream']) ||
      extractMetaContent(html, 'property', ['og:audio:secure_url', 'og:audio']) ||
      html.match(/<(?:video|source|audio)[^>]+src=["']([^"']+\.(?:mp4|webm|mov|m4v|mp3|m4a|wav|ogg)(?:[^"']*)?)["']/i)?.[1] ||
      html.match(/"contentUrl"\s*:\s*"(https?:[^"]+\.(?:mp4|webm|mov|mp3|m4a)(?:[^"]*)?)"/i)?.[1];

    let resolvedMediaUrl: string | undefined;
    if (rawMediaCandidate) {
      try {
        const absUrl = new URL(decodeHtmlEntities(rawMediaCandidate.replace(/\\\//g, '/')), probeUrl).toString();
        if (isSafeExternalUrl(absUrl) && !absUrl.includes('.m3u8')) {
          resolvedMediaUrl = absUrl;
        }
      } catch {
        // Ignore invalid URL
      }
    }

    if (resolvedMediaUrl) {
      return {
        ok: true,
        expandedUrl: probeUrl.toString(),
        providerLabel: host,
        mediaType: classifyMediaType(undefined, resolvedMediaUrl),
        directDownloadUrl: resolvedMediaUrl,
        thumbnailUrl:
          thumbnailUrl && isSafeExternalUrl(thumbnailUrl) ? thumbnailUrl : undefined,
        title,
      };
    }

    if (dispHeader.includes('attachment')) {
      return {
        ok: true,
        expandedUrl: probeUrl.toString(),
        providerLabel: host,
        mediaType: 'file',
        directDownloadUrl: probeUrl.toString(),
        title,
      };
    }

    return {
      ok: true,
      expandedUrl: probeUrl.toString(),
      providerLabel: host,
      mediaType: 'webpage',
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
    };
  }
}

function loadDb(): DatabaseSchema {
  try {
    if (!fs.existsSync(DB_PATH)) {
      const initial: DatabaseSchema = { videos: [] };
      fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    if (!Array.isArray(parsed.videos)) {
      return { videos: [] };
    }
    return { videos: parsed.videos };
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
    const tmpPath = `${DB_PATH}.${crypto.randomUUID()}.tmp`;
    await fs.promises.writeFile(tmpPath, snapshot, 'utf8');
    await fs.promises.rename(tmpPath, DB_PATH);
  });
  return writeQueue;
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
  const { ownerTokenHash: _hidden, videoFilename: _vf, thumbnailFilename: _tf, ...rest } =
    video;
  return {
    ...rest,
    isOwner,
  };
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const baseMime = file.mimetype.split(';')[0].trim().toLowerCase();
    const ext =
      file.fieldname === 'video'
        ? VIDEO_MIME_TO_EXT[baseMime] || '.mp4'
        : IMAGE_MIME_TO_EXT[baseMime] || '.jpg';
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB max per file
    files: 2,
  },
  fileFilter: (_req, file, cb) => {
    const baseMime = file.mimetype.split(';')[0].trim().toLowerCase();
    if (file.fieldname === 'video') {
      if (VIDEO_MIME_TO_EXT[baseMime] || baseMime.startsWith('video/')) {
        cb(null, true);
        return;
      }
      cb(new Error('ប្រភេទឯកសារវីដេអូមិនត្រឹមត្រូវ (គាំទ្រ MP4, WebM, MOV, OGG)'));
      return;
    }
    if (file.fieldname === 'thumbnail') {
      if (IMAGE_MIME_TO_EXT[baseMime]) {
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
}

function readApkMeta(): ApkMetadata | null {
  try {
    if (!fs.existsSync(APK_FILE_PATH) || !fs.existsSync(APK_META_PATH)) {
      return null;
    }
    const raw = fs.readFileSync(APK_META_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ApkMetadata>;
    if (!parsed || typeof parsed.size !== 'number') return null;
    return {
      fileName: parsed.fileName || 'MekongReel.apk',
      version: parsed.version || '1.0.0',
      size: parsed.size,
      uploadedAt: parsed.uploadedAt || new Date().toISOString(),
      ownerTokenHash: parsed.ownerTokenHash || '',
    };
  } catch {
    return null;
  }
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
  app.use(express.json({ limit: '1mb' }));

  // Safely serve uploaded media with Range streaming support & path confinement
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

    if (fs.existsSync(APK_FILE_PATH)) {
      const apkMeta = readApkMeta();
      entries.push({
        loc: `${origin}/download/mekongreel.apk`,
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

  app.get('/api/app/public-info', (req: Request, res: Response) => {
    const origin = getRequestOrigin(req);
    const apkAvailable = fs.existsSync(APK_FILE_PATH);
    res.json({
      publicUrl: origin,
      downloadUrl: `${origin}/?view=download`,
      apkDownloadUrl: `${origin}/download/mekongreel.apk`,
      apkAvailable,
      sitemapUrl: `${origin}/sitemap.xml`,
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, count: dbState.videos.length });
  });

  app.get('/api/app/apk', (req: Request, res: Response) => {
    const meta = readApkMeta();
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
    });
  });

  const serveApkFile = (_req: Request, res: Response) => {
    if (!fs.existsSync(APK_FILE_PATH)) {
      res.status(404).json({ error: 'មិនទាន់មានឯកសារ APK ត្រូវបានបង្ហោះនៅឡើយទេ' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'attachment; filename="MekongReel.apk"');
    res.sendFile(APK_FILE_PATH);
  };

  app.get('/api/app/apk/download', serveApkFile);
  app.get('/download/mekongreel.apk', serveApkFile);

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
          fileName: 'MekongReel.apk',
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

  app.get('/api/app/android-project.zip', (req: Request, res: Response) => {
    const rawProto = req.header('x-forwarded-proto') || req.protocol || 'https';
    const proto = rawProto.split(',')[0].trim() === 'http' ? 'http' : 'https';
    const rawHost = req.header('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const host = rawHost.split(',')[0].trim();
    const originUrl = `${proto}://${host}`;

    const zipBuffer = buildAndroidProjectZip(originUrl);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="MekongReel-Android-Project.zip"'
    );
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  app.get('/api/videos', (req: Request, res: Response) => {
    const tokenHeader = req.header('x-creator-token') || undefined;
    const videos = dbState.videos.map((v) => toPublicVideo(v, tokenHeader));
    res.json({ videos });
  });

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
          res.status(400).json({ error: 'សូមជ្រើសរើស ឬថតវីដេអូជាមុនសិន' });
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
        const id =
          customId && !dbState.videos.some((v) => v.id === customId)
            ? customId
            : crypto.randomUUID();

        const durationNum = Number(req.body?.durationSeconds);
        const durationSeconds =
          Number.isFinite(durationNum) && durationNum >= 0 && durationNum <= 86400
            ? Math.round(durationNum)
            : undefined;

        const now = new Date().toISOString();
        const newVideo: StoredVideo = {
          id,
          title,
          description,
          category,
          authorName,
          sourceType,
          videoUrl: `/uploads/${videoFile.filename}`,
          videoFilename: videoFile.filename,
          thumbnailUrl: thumbFile ? `/uploads/${thumbFile.filename}` : undefined,
          thumbnailFilename: thumbFile?.filename,
          mimeType: videoFile.mimetype,
          fileSize: videoFile.size,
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

        res.status(201).json({
          video: toPublicVideo(newVideo, rawCreatorToken),
          creatorToken: rawCreatorToken,
        });
      } catch (err) {
        cleanupUploadedFiles();
        console.error('Upload error:', err);
        res.status(500).json({ error: 'មិនអាចរក្សាទុកវីដេអូបានទេ' });
      }
    }
  );

  app.get('/api/links/inspect', async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.query?.url, 1500);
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
      const rawUrl = sanitizeText(req.body?.videoUrl, 1000);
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

      const rawThumb = sanitizeText(req.body?.thumbnailUrl, 1000);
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

      if (parsedLink.embedProvider === 'x' && parsedLink.tweetId) {
        const bodyIdx = Number(req.body?.videoIndex);
        const preferredIdx =
          Number.isFinite(bodyIdx) && bodyIdx >= 0
            ? bodyIdx
            : (parsedLink.videoIndex ?? 0);
        const xMeta = await resolveXVideoMetadata(parsedLink.tweetId, preferredIdx);
        if (xMeta?.directVideoUrl) {
          finalVideoUrl = xMeta.directVideoUrl;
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
      }

      const now = new Date().toISOString();

      const newVideo: StoredVideo = {
        id: crypto.randomUUID(),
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
        .slice(0, 60) || 'mekongreel-video';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Disposition, Content-Length'
    );
    res.download(resolved, `${cleanTitle}${ext}`);
  });

  app.get('/api/download', async (req: Request, res: Response) => {
    const rawUrl = sanitizeText(req.query?.url, 1500);
    const rawName = sanitizeText(req.query?.name, 80);
    const indexParam = Number(req.query?.index);
    const preferredIdx =
      Number.isFinite(indexParam) && indexParam >= 0 ? indexParam : 0;

    if (!rawUrl) {
      res.status(400).json({ error: 'សូមបញ្ចូលតំណសម្រាប់ទាញយក' });
      return;
    }

    const browserHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
    };

    try {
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
            'តំណ YouTube ត្រូវបានការពារមិនឱ្យទាញយកឯកសារដោយផ្ទាល់ទេ។ អ្នកអាចរក្សាទុកទស្សនាក្នុងគេហទំព័រ ឬទាញយកតំណ Twitter / X, TikTok, Reddit, Dropbox, Google Drive, MP4, MP3, PDF, ZIP, APK។',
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
      let currentUrl = await assertSafeOutboundUrl(targetUrl);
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
      if (contentLength > 150 * 1024 * 1024) {
        try {
          await upstream.body.cancel();
        } catch {
          // Ignore
        }
        res.status(413).json({
          error: 'ទំហំឯកសារធំពេក (អតិបរមា 150MB)។ សូមទាញយកដោយផ្ទាល់ពីប្រភពដើម។',
          fallbackUrl: targetUrl,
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

      const baseCandidate =
        rawName ||
        (upstreamFileName ? upstreamFileName.replace(/\.[^.]+$/, '') : '') ||
        resolved.title ||
        'mekongreel-file';
      const safeName =
        baseCandidate
          .replace(/[^\w\u1780-\u17ff .-]+/g, ' ')
          .trim()
          .slice(0, 60) || 'mekongreel-file';
      const asciiFallback =
        safeName.replace(/[^\x20-\x7E]/g, '').trim() || 'mekongreel-file';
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

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('node:stream/web').ReadableStream
      );
      let transferred = 0;
      nodeStream.on('data', (chunk: Buffer) => {
        transferred += chunk.length;
        if (transferred > 150 * 1024 * 1024) {
          nodeStream.destroy(new Error('File too large'));
        }
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).json({ error: 'ការទាញយកត្រូវបានផ្អាក' });
        } else {
          res.end();
        }
      });
      nodeStream.pipe(res);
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
    const comment: StoredComment = {
      id: crypto.randomUUID(),
      authorName,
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
    dbState.videos.splice(idx, 1);
    safeDeleteUpload(video.videoFilename);
    safeDeleteUpload(video.thumbnailFilename);
    await persistDb();
    res.json({ ok: true });
  });

  // Multer & API error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'ទំហំវីដេអូធំពេក (អតិបរមា 150MB)' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(400).json({ error: err.message || 'មានបញ្ហាបច្ចេកទេស' });
  });

  if (IS_PRODUCTION) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MekongReel server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
