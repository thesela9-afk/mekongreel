import { VideoCategory, VideoPost, VideoSourceType } from '../types';
import { getCustomServerOrigin, saveStandaloneUploadedVideo } from './standaloneFetch';
import { isRunningInAndroidApk } from './vault';

export const MAX_VIDEO_UPLOAD_BYTES = 1000 * 1024 * 1024 * 1024; // 1000 GB
const SINGLE_UPLOAD_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB (safe under proxy 32MB limit)
const MIN_CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB fallback floor
const DEFAULT_CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB
const MEDIUM_CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB
const LARGE_CHUNK_SIZE_BYTES = 16 * 1024 * 1024; // 16 MB (stays safely under 32MB HTTP limits for up to 1000GB uploads)
const MAX_CHUNK_RETRIES = 6;
const CHUNK_TIMEOUT_MS = 120_000;

function getInitialChunkSizeBytes(totalBytes: number): number {
  if (totalBytes > 8 * 1024 * 1024 * 1024) {
    return LARGE_CHUNK_SIZE_BYTES;
  }
  if (totalBytes > 512 * 1024 * 1024) {
    return MEDIUM_CHUNK_SIZE_BYTES;
  }
  return DEFAULT_CHUNK_SIZE_BYTES;
}

const VIDEO_EXT_RE =
  /\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|3g2|ts|mts|m2ts|flv|wmv|mpg|mpeg|vob|divx)$/i;

export function isSupportedVideoFile(file: File): boolean {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (
    mime.startsWith('video/') ||
    mime === 'application/mp4' ||
    mime === 'application/x-matroska'
  ) {
    return true;
  }
  return VIDEO_EXT_RE.test(file.name || '');
}

export interface ResilientVideoUploadParams {
  id?: string;
  file: Blob;
  fileName: string;
  thumbnailBlob?: Blob;
  title: string;
  description: string;
  category: Exclude<VideoCategory, 'ទាំងអស់'>;
  authorName: string;
  sourceType?: VideoSourceType;
  creatorToken: string;
  durationSeconds?: number;
  onProgress?: (percent: number) => void;
}

class RetryChunkFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryChunkFallbackError';
  }
}

function formatHttpUploadError(status: number, fallback: string): string {
  if (status === 413) {
    return 'ទំហំវីដេអូធំពេក (អតិបរមា 1000GB)';
  }
  if (status === 502 || status === 503 || status === 504) {
    return 'ម៉ាស៊ីនមេកំពុងមមាញឹក ឬដាច់ការតភ្ជាប់បណ្តោះអាសន្ន។ សូមសាកល្បងម្តងទៀត។';
  }
  if (status >= 500) {
    return 'មានបញ្ហានៅលើម៉ាស៊ីនមេ (500)។ សូមសាកល្បងម្តងទៀត។';
  }
  return fallback;
}

function parseJsonSafe(rawText: string): { error?: string; video?: VideoPost } | null {
  try {
    return JSON.parse(rawText) as { error?: string; video?: VideoPost };
  } catch {
    return null;
  }
}

async function uploadSingleRequest(
  params: ResilientVideoUploadParams
): Promise<VideoPost> {
  const formData = new FormData();
  if (params.id) {
    formData.append('id', params.id);
  }
  formData.append('video', params.file, params.fileName || 'video.mp4');
  if (params.thumbnailBlob) {
    formData.append('thumbnail', params.thumbnailBlob, 'poster.jpg');
  }
  formData.append('title', params.title);
  formData.append('description', params.description);
  formData.append('category', params.category);
  formData.append('authorName', params.authorName);
  formData.append('sourceType', params.sourceType === 'record' ? 'record' : 'upload');
  formData.append('creatorToken', params.creatorToken);
  if (typeof params.durationSeconds === 'number') {
    formData.append('durationSeconds', String(params.durationSeconds));
  }

  return new Promise<VideoPost>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/videos/upload');
    xhr.setRequestHeader('x-creator-token', params.creatorToken);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && params.onProgress) {
        const pct = Math.min(96, Math.round((event.loaded / event.total) * 100));
        params.onProgress(pct);
      }
    };

    xhr.onload = () => {
      const parsed = parseJsonSafe(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300 && parsed?.video) {
        params.onProgress?.(100);
        resolve(parsed.video);
        return;
      }

      // If a proxy rejected payload size / timed out with HTML or non-JSON, allow chunked fallback
      if (
        !parsed &&
        (xhr.status === 413 || xhr.status === 502 || xhr.status === 503 || xhr.status === 504 || xhr.status === 0)
      ) {
        reject(new RetryChunkFallbackError(`HTTP ${xhr.status}`));
        return;
      }

      const message =
        parsed?.error || formatHttpUploadError(xhr.status, 'ការបង្ហោះបានបរាជ័យ');
      reject(new Error(message));
    };

    xhr.onerror = () => reject(new RetryChunkFallbackError('Network error'));
    xhr.ontimeout = () => reject(new RetryChunkFallbackError('Upload timeout'));
    xhr.send(formData);
  });
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function fetchWithTransientRetry(
  url: string,
  initFactory: () => RequestInit,
  attempts = 3
): Promise<Response> {
  let lastError: unknown;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const res = await fetch(url, initFactory());
      if (
        res.status !== 502 &&
        res.status !== 503 &&
        res.status !== 504 &&
        res.status !== 408 &&
        res.status !== 429
      ) {
        return res;
      }
      lastError = new Error(
        formatHttpUploadError(res.status, 'ម៉ាស៊ីនមេកំពុងមមាញឹកបណ្តោះអាសន្ន')
      );
    } catch (err) {
      lastError = err;
    }
    if (i < attempts) {
      await sleepMs(600 * Math.pow(2, i - 1));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('ការតភ្ជាប់អ៊ីនធឺណិតមានបញ្ហាបណ្តោះអាសន្ន');
}

async function uploadViaChunks(
  params: ResilientVideoUploadParams
): Promise<VideoPost> {
  const totalBytes = params.file.size;
  if (totalBytes <= 0) {
    throw new Error('ឯកសារវីដេអូទទេ មិនអាចបង្ហោះបានទេ');
  }

  params.onProgress?.(2);

  const initBody = JSON.stringify({
    id: params.id,
    title: params.title,
    description: params.description,
    category: params.category,
    authorName: params.authorName,
    sourceType: params.sourceType === 'record' ? 'record' : 'upload',
    creatorToken: params.creatorToken,
    durationSeconds: params.durationSeconds,
    fileName: params.fileName || 'video.mp4',
    mimeType: params.file.type || 'video/mp4',
    fileSize: totalBytes,
  });

  const initRes = await fetchWithTransientRetry('/api/videos/upload/init', () => ({
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-creator-token': params.creatorToken,
    },
    body: initBody,
  }));

  const initText = await initRes.text();
  const initData = parseJsonSafe(initText) as {
    uploadId?: string;
    error?: string;
  } | null;

  if (!initRes.ok || !initData?.uploadId) {
    throw new Error(
      initData?.error || formatHttpUploadError(initRes.status, 'មិនអាចចាប់ផ្តើមការបង្ហោះវីដេអូបានទេ')
    );
  }

  const uploadId = initData.uploadId;
  let activeChunkSize = getInitialChunkSizeBytes(totalBytes);

  try {
    let offset = 0;
    while (offset < totalBytes) {
      let uploadedChunk = false;
      let lastChunkError: Error | null = null;
      let chunkEnd = Math.min(totalBytes, offset + activeChunkSize);

      for (let attempt = 1; attempt <= MAX_CHUNK_RETRIES; attempt += 1) {
        chunkEnd = Math.min(totalBytes, offset + activeChunkSize);
        const slice = params.file.slice(offset, chunkEnd);
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), CHUNK_TIMEOUT_MS);
        try {
          const chunkRes = await fetch(
            `/api/videos/upload/chunk/${encodeURIComponent(uploadId)}`,
            {
              method: 'POST',
              signal: controller.signal,
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-chunk-offset': String(offset),
                'x-creator-token': params.creatorToken,
              },
              body: slice,
            }
          );
          if (chunkRes.ok) {
            uploadedChunk = true;
            break;
          }
          const chunkErrData = parseJsonSafe(await chunkRes.text());
          const errMsg =
            chunkErrData?.error ||
            formatHttpUploadError(chunkRes.status, 'មិនអាចបញ្ជូនផ្នែកនៃវីដេអូបានទេ');
          lastChunkError = new Error(errMsg);

          // Automatically shrink chunk size if a proxy rejects payload size or times out
          if (
            (chunkRes.status === 413 || chunkRes.status === 502 || chunkRes.status === 504) &&
            activeChunkSize > MIN_CHUNK_SIZE_BYTES
          ) {
            activeChunkSize = Math.max(
              MIN_CHUNK_SIZE_BYTES,
              Math.floor(activeChunkSize / 2)
            );
          }

          // Do not retry deterministic 4xx errors other than 408/413(when downshifted)/429
          if (
            chunkRes.status >= 400 &&
            chunkRes.status < 500 &&
            chunkRes.status !== 408 &&
            chunkRes.status !== 429 &&
            !(chunkRes.status === 413 && activeChunkSize >= MIN_CHUNK_SIZE_BYTES)
          ) {
            break;
          }
        } catch (err) {
          lastChunkError =
            err instanceof Error ? err : new Error('ការតភ្ជាប់អ៊ីនធឺណិតមានបញ្ហាបណ្តោះអាសន្ន');
          if (activeChunkSize > MIN_CHUNK_SIZE_BYTES) {
            activeChunkSize = Math.max(
              MIN_CHUNK_SIZE_BYTES,
              Math.floor(activeChunkSize / 2)
            );
          }
        } finally {
          window.clearTimeout(timer);
        }
        if (attempt < MAX_CHUNK_RETRIES) {
          const delayMs = Math.min(8000, 600 * Math.pow(2, attempt - 1));
          await sleepMs(delayMs);
        }
      }

      if (!uploadedChunk) {
        throw lastChunkError || new Error('ការបង្ហោះផ្នែកវីដេអូបានបរាជ័យ');
      }

      offset = chunkEnd;
      const pct = Math.min(97, Math.max(3, Math.round((offset / totalBytes) * 95) + 2));
      params.onProgress?.(pct);
    }

    const completeRes = await fetchWithTransientRetry(
      `/api/videos/upload/complete/${encodeURIComponent(uploadId)}`,
      () => {
        const completeForm = new FormData();
        completeForm.append('creatorToken', params.creatorToken);
        if (params.thumbnailBlob) {
          completeForm.append('thumbnail', params.thumbnailBlob, 'poster.jpg');
        }
        return {
          method: 'POST',
          headers: {
            'x-creator-token': params.creatorToken,
          },
          body: completeForm,
        };
      }
    );

    const completeText = await completeRes.text();
    const completeData = parseJsonSafe(completeText);

    if (!completeRes.ok || !completeData?.video) {
      throw new Error(
        completeData?.error ||
          formatHttpUploadError(completeRes.status, 'មិនអាចបញ្ចប់ការរក្សាទុកវីដេអូបានទេ')
      );
    }

    params.onProgress?.(100);
    return completeData.video;
  } catch (err) {
    void fetch(`/api/videos/upload/abort/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
      headers: { 'x-creator-token': params.creatorToken },
    }).catch(() => {});
    throw err;
  }
}

export async function uploadVideoResilient(
  params: ResilientVideoUploadParams
): Promise<VideoPost> {
  if (params.file.size > MAX_VIDEO_UPLOAD_BYTES) {
    throw new Error('ទំហំវីដេអូលើសពី 1000GB។ សូមជ្រើសរើសវីដេអូដែលតូចជាងនេះ។');
  }

  if (isRunningInAndroidApk() && !getCustomServerOrigin()) {
    return saveStandaloneUploadedVideo(params);
  }

  if (params.file.size <= SINGLE_UPLOAD_THRESHOLD_BYTES) {
    try {
      return await uploadSingleRequest(params);
    } catch (err) {
      if (!(err instanceof RetryChunkFallbackError)) {
        throw err;
      }
      // Proxy rejected or dropped single-request upload -> automatically fall back to chunked upload
    }
  }

  return uploadViaChunks(params);
}
