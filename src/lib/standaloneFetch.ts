import { VideoMessage, VideoPost } from '../types';
import {
  getAllLocalVaultEntries,
  getCreatorToken,
  getLocalVaultEntry,
  isRunningInAndroidApk,
  parseVideoLinkInfo,
  saveToLocalVault,
  saveVideoPostToVault,
  UniversalLinkInspectResponse,
  vaultEntryToVideoPost,
} from './vault';

const STANDALONE_VIDEOS_KEY = 'cloudvideo2026_standalone_videos';
const STANDALONE_MESSAGES_KEY = 'cloudvideo2026_standalone_messages';
const CUSTOM_SERVER_ORIGIN_KEY = 'cloudvideo2026_custom_server_origin';

function safeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function getCustomServerOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = (localStorage.getItem(CUSTOM_SERVER_ORIGIN_KEY) || '').trim();
    if (!raw) return '';
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
  } catch {
    // Ignore invalid stored custom URL
  }
  return '';
}

export function setCustomServerOrigin(rawUrl: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      localStorage.removeItem(CUSTOM_SERVER_ORIGIN_KEY);
      return;
    }
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      localStorage.setItem(CUSTOM_SERVER_ORIGIN_KEY, parsed.origin);
    }
  } catch {
    // Ignore invalid URL
  }
}

function readStandaloneVideos(): VideoPost[] {
  try {
    const raw = localStorage.getItem(STANDALONE_VIDEOS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VideoPost[]) : [];
  } catch {
    return [];
  }
}

function writeStandaloneVideos(videos: VideoPost[]): void {
  try {
    const sanitized = videos.map((v) => ({
      ...v,
      videoUrl: v.videoUrl && v.videoUrl.startsWith('blob:') ? '' : v.videoUrl,
      thumbnailUrl:
        v.thumbnailUrl && v.thumbnailUrl.startsWith('blob:') ? undefined : v.thumbnailUrl,
    }));
    localStorage.setItem(STANDALONE_VIDEOS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

function readStandaloneMessages(): VideoMessage[] {
  try {
    const raw = localStorage.getItem(STANDALONE_MESSAGES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VideoMessage[]) : [];
  } catch {
    return [];
  }
}

function writeStandaloneMessages(messages: VideoMessage[]): void {
  try {
    localStorage.setItem(STANDALONE_MESSAGES_KEY, JSON.stringify(messages));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeUrlToHttps(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.toString();
  } catch {
    return url;
  }
}

function parseLinkMetaClient(rawUrl: string): {
  embedUrl: string;
  embedProvider: VideoPost['embedProvider'];
} {
  const safeUrl = normalizeUrlToHttps(rawUrl.trim());
  try {
    const u = new URL(safeUrl);
    const host = u.hostname.toLowerCase();
    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      let id = '';
      if (host.includes('youtu.be')) {
        id = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
      } else if (u.pathname.startsWith('/shorts/')) {
        id = u.pathname.split('/shorts/')[1]?.split('/')[0] || '';
      } else {
        id = u.searchParams.get('v') || '';
      }
      return {
        embedUrl: id ? `https://www.youtube.com/embed/${id}` : safeUrl,
        embedProvider: 'youtube',
      };
    }
    if (host.includes('vimeo.com')) {
      const m = u.pathname.match(/\/(\d+)/);
      return {
        embedUrl: m ? `https://player.vimeo.com/video/${m[1]}` : safeUrl,
        embedProvider: 'vimeo',
      };
    }
    if (host.includes('drive.google.com')) {
      const m = u.pathname.match(/\/d\/([^/]+)/);
      return {
        embedUrl: m ? `https://drive.google.com/file/d/${m[1]}/preview` : safeUrl,
        embedProvider: 'google_drive',
      };
    }
  } catch {
    // Ignore parse errors
  }
  return { embedUrl: safeUrl, embedProvider: 'direct' };
}

function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}

export async function saveStandaloneUploadedVideo(params: {
  id?: string;
  file: Blob;
  fileName?: string;
  thumbnailBlob?: Blob | null;
  title: string;
  description: string;
  category: VideoPost['category'];
  authorName: string;
  sourceType?: VideoPost['sourceType'];
  creatorToken: string;
  durationSeconds?: number;
  onProgress?: (percent: number) => void;
}): Promise<VideoPost> {
  params.onProgress?.(25);
  const nowIso = new Date().toISOString();
  const id = params.id || safeUuid();
  let thumbnailUrl = '';
  if (params.thumbnailBlob) {
    try {
      thumbnailUrl = await fileToDataUrl(params.thumbnailBlob);
    } catch {
      thumbnailUrl = '';
    }
  }

  params.onProgress?.(60);
  const creatorToken = params.creatorToken || getCreatorToken();
  const entry = {
    id,
    title: params.title.trim() || 'វីដេអូថ្មី',
    description: params.description.trim(),
    category: params.category || 'វីដេអូខ្លី',
    authorName: params.authorName.trim() || 'អ្នកប្រើប្រាស់',
    sourceType: params.sourceType || 'upload',
    videoUrl: '',
    thumbnailUrl,
    durationSeconds: params.durationSeconds,
    mimeType: params.file.type || 'video/mp4',
    fileSize: params.file.size,
    videoBlob: params.file,
    thumbnailBlob: params.thumbnailBlob || undefined,
    views: 0,
    likes: 0,
    likedBy: [],
    comments: [],
    savedToVault: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    creatorToken,
  };

  await saveToLocalVault(entry);
  const post = vaultEntryToVideoPost(entry, creatorToken);
  const list = readStandaloneVideos().filter((v) => v.id !== id);
  list.unshift({ ...post, isOwner: true });
  writeStandaloneVideos(list);
  params.onProgress?.(100);
  return { ...post, isOwner: true };
}

async function parseJsonBody(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init?.body) return {};
  if (typeof init.body === 'string') {
    try {
      const parsed = JSON.parse(init.body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

async function getMergedStandaloneVideos(): Promise<VideoPost[]> {
  const stored = readStandaloneVideos();
  const vaultEntries = await getAllLocalVaultEntries();
  const map = new Map<string, VideoPost>();
  for (const v of stored) {
    map.set(v.id, { ...v, isOwner: true });
  }
  const creatorToken = getCreatorToken();
  for (const entry of vaultEntries) {
    if (!map.has(entry.id) || entry.videoBlob || entry.thumbnailBlob) {
      const fromVault = vaultEntryToVideoPost(entry, creatorToken);
      const prev = map.get(entry.id);
      map.set(entry.id, {
        ...(prev || fromVault),
        videoUrl: fromVault.videoUrl || prev?.videoUrl || '',
        thumbnailUrl: fromVault.thumbnailUrl || prev?.thumbnailUrl || '',
        isOwner: true,
      });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

let fetchInitialized = false;

export function initStandaloneFetch(): void {
  if (fetchInitialized || typeof window === 'undefined') return;
  if (!isRunningInAndroidApk()) return;
  fetchInitialized = true;

  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, window.location.origin);
    } catch {
      return nativeFetch(input, init);
    }

    const customOrigin = getCustomServerOrigin();
    if (
      customOrigin &&
      parsedUrl.origin === window.location.origin &&
      (parsedUrl.pathname.startsWith('/api/') || parsedUrl.pathname.startsWith('/uploads/'))
    ) {
      const rewritten = `${customOrigin}${parsedUrl.pathname}${parsedUrl.search}`;
      return nativeFetch(rewritten, init);
    }

    // Intercept relative/same-origin API calls for 100% standalone APK operation
    if (parsedUrl.origin !== window.location.origin || !parsedUrl.pathname.startsWith('/api/')) {
      return nativeFetch(input, init);
    }

    const pathname = parsedUrl.pathname;
    const method = (
      init?.method ||
      (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') ||
      'GET'
    ).toUpperCase();

    // Forward link inspection & media/HLS proxy requests to the native Android APK HTTP bridge
    if (
      pathname === '/api/links/inspect' ||
      pathname === '/api/download' ||
      pathname === '/api/hls-proxy' ||
      pathname === '/api/media-proxy'
    ) {
      return nativeFetch(input, init);
    }

    const videoDownloadMatch = pathname.match(/^\/api\/videos\/([^/]+)\/download$/);
    if (videoDownloadMatch && method === 'GET') {
      const videoId = decodeURIComponent(videoDownloadMatch[1]);
      const vaultEntry = await getLocalVaultEntry(videoId);
      if (vaultEntry?.videoBlob) {
        return new Response(vaultEntry.videoBlob, {
          status: 200,
          headers: {
            'Content-Type': vaultEntry.mimeType || 'video/mp4',
            'Content-Length': String(vaultEntry.videoBlob.size),
          },
        });
      }
      return jsonResponse({ error: 'រកមិនឃើញឯកសារវីដេអូក្នុងឧបករណ៍' }, 404);
    }

    if (pathname === '/api/health') {
      const list = await getMergedStandaloneVideos();
      return jsonResponse({ ok: true, count: list.length, standalone: true });
    }

    if (pathname === '/api/app/public-info') {
      return jsonResponse({
        publicUrl: window.location.origin,
        downloadUrl: `${window.location.origin}/?view=download`,
        apkDownloadUrl: '',
        apkAvailable: false,
        standalone: true,
      });
    }

    if (pathname === '/api/app/apk') {
      return jsonResponse({ available: false, standalone: true });
    }

    if (pathname === '/api/profile/avatar' && method === 'POST') {
      const formData = init?.body instanceof FormData ? init.body : null;
      const avatarFile = formData?.get('avatar');
      if (avatarFile instanceof Blob) {
        const dataUrl = await fileToDataUrl(avatarFile);
        return jsonResponse({ ok: true, avatarUrl: dataUrl }, 201);
      }
      const body = await parseJsonBody(init);
      const imageDataUrl =
        typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
      if (imageDataUrl.startsWith('data:image/')) {
        return jsonResponse({ ok: true, avatarUrl: imageDataUrl }, 201);
      }
      return jsonResponse({ error: 'សូមជ្រើសរើសរូបភាពជាមុនសិន' }, 400);
    }

    // Videos endpoints
    if (pathname === '/api/videos' && method === 'GET') {
      const videos = await getMergedStandaloneVideos();
      return jsonResponse({ videos });
    }

    if (pathname === '/api/videos/link' && method === 'POST') {
      const body = await parseJsonBody(init);
      const rawLink = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
      if (!rawLink) {
        return jsonResponse({ error: 'តំណវីដេអូមិនត្រឹមត្រូវ' }, 400);
      }

      const linkParsed = parseVideoLinkInfo(rawLink);
      const fallbackMeta = parseLinkMetaClient(rawLink);
      let finalVideoUrl = normalizeUrlToHttps(rawLink);
      let embedProvider: VideoPost['embedProvider'] =
        (body.embedProvider as VideoPost['embedProvider']) ||
        (linkParsed.valid ? linkParsed.provider : fallbackMeta.embedProvider);
      let embedUrl: string | undefined =
        (typeof body.embedUrl === 'string' && body.embedUrl) ||
        linkParsed.embedUrl ||
        fallbackMeta.embedUrl;
      let thumbnailUrl: string | undefined =
        (typeof body.thumbnailUrl === 'string' && body.thumbnailUrl) ||
        linkParsed.thumbnailUrl;
      let authorName =
        (typeof body.authorName === 'string' ? body.authorName.trim() : '') || 'អ្នកប្រើប្រាស់';
      let title =
        (typeof body.title === 'string' ? body.title.trim() : '') || '';
      const durationSeconds =
        typeof body.durationSeconds === 'number' && Number.isFinite(body.durationSeconds)
          ? Math.round(body.durationSeconds)
          : undefined;

      const bodyIdx = Number(body.videoIndex);
      const preferredIdx =
        Number.isFinite(bodyIdx) && bodyIdx >= 0
          ? bodyIdx
          : (linkParsed.videoIndex ?? 0);

      if (
        embedProvider === 'x' ||
        embedProvider === 'spankbang' ||
        embedProvider === 'pornhub' ||
        embedProvider === 'direct'
      ) {
        try {
          const inspectRes = await nativeFetch(
            `${window.location.origin}/api/links/inspect?url=${encodeURIComponent(rawLink)}&index=${preferredIdx}`
          );
          if (inspectRes.ok) {
            const inspected = (await inspectRes.json()) as UniversalLinkInspectResponse;
            const chosen = inspected.videos?.[preferredIdx] || inspected.videos?.[0];
            const directUrl = chosen?.url || inspected.directDownloadUrl;
            if (directUrl) {
              finalVideoUrl = directUrl;
              if (!/\.m3u8(?:[?#]|$)/i.test(directUrl) && !/\/media\/m3u8(?:[/?#]|$)/i.test(directUrl)) {
                embedProvider = 'direct';
              }
            }
            if (!embedUrl && inspected.embedUrl) {
              embedUrl = inspected.embedUrl;
            }
            if (!thumbnailUrl && (chosen?.thumbnailUrl || inspected.thumbnailUrl)) {
              thumbnailUrl = chosen?.thumbnailUrl || inspected.thumbnailUrl;
            }
            if (!title && (inspected.title || inspected.fileName)) {
              title = inspected.title || inspected.fileName || '';
            }
            if (authorName === 'អ្នកប្រើប្រាស់' && inspected.authorName) {
              authorName = inspected.authorName;
            }
          }
        } catch {
          // Proceed with client-parsed metadata if offline or inspect fails
        }
      }

      const nowIso = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim() ? body.id.trim() : safeUuid();
      const post: VideoPost = {
        id,
        title: title || 'វីដេអូតាមតំណ',
        description: typeof body.description === 'string' ? body.description.trim() : '',
        category: ((typeof body.category === 'string' ? body.category : '') ||
          'វីដេអូខ្លី') as VideoPost['category'],
        authorName,
        sourceType: 'link',
        videoUrl: finalVideoUrl,
        embedUrl,
        embedProvider,
        thumbnailUrl,
        durationSeconds,
        views: 0,
        likes: 0,
        likedBy: [],
        comments: [],
        createdAt:
          typeof body.createdAt === 'string' && body.createdAt ? body.createdAt : nowIso,
        updatedAt: nowIso,
        isOwner: true,
      };
      const list = readStandaloneVideos().filter((v) => v.id !== id);
      list.unshift(post);
      writeStandaloneVideos(list);
      void saveVideoPostToVault(post);
      return jsonResponse({ video: post }, 201);
    }

    if (pathname === '/api/videos/sync-metadata' && method === 'POST') {
      const body = await parseJsonBody(init);
      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : '';
      if (!id) {
        return jsonResponse({ error: 'Invalid id' }, 400);
      }
      const existingVault = await getLocalVaultEntry(id);
      const list = readStandaloneVideos();
      const found = list.find((v) => v.id === id);
      if (found) {
        return jsonResponse({ video: { ...found, isOwner: true } });
      }
      if (existingVault) {
        const post = vaultEntryToVideoPost(existingVault, getCreatorToken());
        list.unshift(post);
        writeStandaloneVideos(list);
        return jsonResponse({ video: { ...post, isOwner: true } });
      }
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const rawUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
      if (title && rawUrl && !rawUrl.startsWith('blob:')) {
        const nowIso = new Date().toISOString();
        const syncedPost: VideoPost = {
          id,
          title,
          description: typeof body.description === 'string' ? body.description.trim() : '',
          category: ((typeof body.category === 'string' ? body.category : '') ||
            'កម្សាន្ត') as VideoPost['category'],
          authorName:
            (typeof body.authorName === 'string' ? body.authorName.trim() : '') ||
            'អ្នកបង្កើតវីដេអូ',
          sourceType: body.sourceType === 'record' ? 'record' : body.sourceType === 'upload' ? 'upload' : 'link',
          videoUrl: rawUrl,
          thumbnailUrl:
            typeof body.thumbnailUrl === 'string' && !body.thumbnailUrl.startsWith('blob:')
              ? body.thumbnailUrl
              : undefined,
          embedUrl: typeof body.embedUrl === 'string' ? body.embedUrl : undefined,
          embedProvider: body.embedProvider as VideoPost['embedProvider'],
          durationSeconds:
            typeof body.durationSeconds === 'number' ? Math.round(body.durationSeconds) : undefined,
          views: typeof body.views === 'number' ? Math.max(0, Math.round(body.views)) : 0,
          likes: Array.isArray(body.likedBy) ? body.likedBy.length : 0,
          likedBy: Array.isArray(body.likedBy) ? (body.likedBy as string[]) : [],
          comments: [],
          createdAt: typeof body.createdAt === 'string' && body.createdAt ? body.createdAt : nowIso,
          updatedAt: nowIso,
          isOwner: true,
        };
        list.unshift(syncedPost);
        writeStandaloneVideos(list);
        return jsonResponse({ video: syncedPost, restored: true }, 201);
      }
      return jsonResponse({ error: 'Not found' }, 404);
    }

    const videoCommentMatch = pathname.match(/^\/api\/videos\/([^/]+)\/comments$/);
    if (videoCommentMatch && method === 'POST') {
      const videoId = decodeURIComponent(videoCommentMatch[1]);
      const body = await parseJsonBody(init);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return jsonResponse({ error: 'សូមសរសេរមតិយោបល់' }, 400);
      const comment = {
        id: safeUuid(),
        authorName:
          (typeof body.authorName === 'string' ? body.authorName.trim() : '') || 'អ្នកទស្សនា',
        authorAvatar: typeof body.authorAvatar === 'string' ? body.authorAvatar : undefined,
        text,
        createdAt: new Date().toISOString(),
      };
      const list = readStandaloneVideos();
      const idx = list.findIndex((v) => v.id === videoId);
      if (idx >= 0) {
        list[idx] = {
          ...list[idx],
          comments: [...(list[idx].comments || []), comment],
          updatedAt: new Date().toISOString(),
        };
        writeStandaloneVideos(list);
        return jsonResponse({ comment, video: list[idx] }, 201);
      }
      return jsonResponse({ comment }, 201);
    }

    const videoViewMatch = pathname.match(/^\/api\/videos\/([^/]+)\/view$/);
    if (videoViewMatch && method === 'POST') {
      const videoId = decodeURIComponent(videoViewMatch[1]);
      const list = readStandaloneVideos();
      const idx = list.findIndex((v) => v.id === videoId);
      if (idx >= 0) {
        list[idx] = { ...list[idx], views: (list[idx].views || 0) + 1 };
        writeStandaloneVideos(list);
        return jsonResponse({ views: list[idx].views });
      }
      return jsonResponse({ views: 1 });
    }

    const videoLikeMatch = pathname.match(/^\/api\/videos\/([^/]+)\/like$/);
    if (videoLikeMatch && method === 'POST') {
      const videoId = decodeURIComponent(videoLikeMatch[1]);
      const body = await parseJsonBody(init);
      const voterId = typeof body.voterId === 'string' ? body.voterId : 'local-user';
      const list = readStandaloneVideos();
      const idx = list.findIndex((v) => v.id === videoId);
      if (idx >= 0) {
        const likedBy = new Set(list[idx].likedBy || []);
        let liked = false;
        if (likedBy.has(voterId)) {
          likedBy.delete(voterId);
        } else {
          likedBy.add(voterId);
          liked = true;
        }
        list[idx] = {
          ...list[idx],
          likedBy: Array.from(likedBy),
          likes: likedBy.size,
        };
        writeStandaloneVideos(list);
        return jsonResponse({
          likes: list[idx].likes,
          likedBy: list[idx].likedBy,
          liked,
        });
      }
      return jsonResponse({ likes: 0, likedBy: [], liked: false });
    }

    const videoItemMatch = pathname.match(/^\/api\/videos\/([^/]+)$/);
    if (videoItemMatch) {
      const videoId = decodeURIComponent(videoItemMatch[1]);
      const list = readStandaloneVideos();
      const idx = list.findIndex((v) => v.id === videoId);
      if (method === 'PATCH') {
        const body = await parseJsonBody(init);
        if (idx >= 0) {
          list[idx] = {
            ...list[idx],
            title: typeof body.title === 'string' ? body.title.trim() || list[idx].title : list[idx].title,
            description:
              typeof body.description === 'string' ? body.description.trim() : list[idx].description,
            category: (typeof body.category === 'string'
              ? body.category
              : list[idx].category) as VideoPost['category'],
            updatedAt: new Date().toISOString(),
          };
          writeStandaloneVideos(list);
          return jsonResponse({ video: list[idx] });
        }
        return jsonResponse({ error: 'រកមិនឃើញវីដេអូ' }, 404);
      }
      if (method === 'DELETE') {
        writeStandaloneVideos(list.filter((v) => v.id !== videoId));
        return jsonResponse({ ok: true });
      }
    }

    // Messages endpoints
    if (pathname === '/api/messages' && method === 'GET') {
      return jsonResponse({ messages: readStandaloneMessages() });
    }

    if (pathname === '/api/messages' && method === 'POST') {
      const body = await parseJsonBody(init);
      const msg: VideoMessage = {
        id: safeUuid(),
        senderName:
          (typeof body.senderName === 'string' ? body.senderName.trim() : '') || 'អ្នកប្រើប្រាស់',
        senderAvatar: typeof body.senderAvatar === 'string' ? body.senderAvatar : undefined,
        recipientName:
          typeof body.recipientName === 'string' ? body.recipientName.trim() : undefined,
        text: typeof body.text === 'string' ? body.text.trim() : '',
        videoId: typeof body.videoId === 'string' ? body.videoId : undefined,
        videoTitle: typeof body.videoTitle === 'string' ? body.videoTitle : undefined,
        videoUrl: typeof body.videoUrl === 'string' ? body.videoUrl : undefined,
        thumbnailUrl: typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl : undefined,
        embedUrl: typeof body.embedUrl === 'string' ? body.embedUrl : undefined,
        embedProvider: body.embedProvider as VideoPost['embedProvider'],
        replyToId: typeof body.replyToId === 'string' ? body.replyToId : undefined,
        replyToSender: typeof body.replyToSender === 'string' ? body.replyToSender : undefined,
        replyToText: typeof body.replyToText === 'string' ? body.replyToText : undefined,
        likes: 0,
        likedBy: [],
        isOwner: true,
        createdAt: new Date().toISOString(),
      };
      const messages = readStandaloneMessages();
      messages.push(msg);
      writeStandaloneMessages(messages);
      return jsonResponse({ message: msg }, 201);
    }

    const msgLikeMatch = pathname.match(/^\/api\/messages\/([^/]+)\/like$/);
    if (msgLikeMatch && method === 'POST') {
      const msgId = decodeURIComponent(msgLikeMatch[1]);
      const body = await parseJsonBody(init);
      const voterId = typeof body.voterId === 'string' ? body.voterId : 'local-user';
      const messages = readStandaloneMessages();
      const idx = messages.findIndex((m) => m.id === msgId);
      if (idx >= 0) {
        const likedBy = new Set(messages[idx].likedBy || []);
        if (likedBy.has(voterId)) likedBy.delete(voterId);
        else likedBy.add(voterId);
        messages[idx] = {
          ...messages[idx],
          likedBy: Array.from(likedBy),
          likes: likedBy.size,
        };
        writeStandaloneMessages(messages);
        return jsonResponse({ likes: messages[idx].likes, likedBy: messages[idx].likedBy });
      }
      return jsonResponse({ likes: 0, likedBy: [] });
    }

    const msgDelMatch = pathname.match(/^\/api\/messages\/([^/]+)$/);
    if (msgDelMatch && method === 'DELETE') {
      const msgId = decodeURIComponent(msgDelMatch[1]);
      writeStandaloneMessages(readStandaloneMessages().filter((m) => m.id !== msgId));
      return jsonResponse({ ok: true });
    }

    return nativeFetch(input, init);
  };
}
