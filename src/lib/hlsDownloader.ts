import muxjs from 'mux.js';

export interface HlsDownloadResult {
  blob: Blob;
  ext: '.mp4' | '.ts';
  mimeType: string;
}

interface HlsKeySpec {
  method: string;
  uri?: string;
  iv?: Uint8Array;
}

interface HlsSegmentItem {
  url: string;
  duration: number;
  sequence: number;
  key?: HlsKeySpec;
  mapUri?: string;
}

function toProxiedHlsUrl(targetUrl: string, refererUrl?: string): string {
  const trimmed = targetUrl.trim();
  if (!trimmed) return trimmed;
  if (
    trimmed.startsWith('/api/hls-proxy') ||
    trimmed.includes('/api/hls-proxy?')
  ) {
    return trimmed;
  }
  const refPart = refererUrl
    ? `&referer=${encodeURIComponent(refererUrl)}`
    : '';
  return `/api/hls-proxy?url=${encodeURIComponent(trimmed)}${refPart}`;
}

function resolvePlaylistTarget(
  line: string,
  basePlaylistUrl: string,
  refererUrl?: string
): string {
  if (
    line.startsWith('/api/hls-proxy?') ||
    line.includes('/api/hls-proxy?url=')
  ) {
    return line;
  }
  try {
    const abs = new URL(line, basePlaylistUrl).toString();
    return toProxiedHlsUrl(abs, refererUrl);
  } catch {
    return toProxiedHlsUrl(line, refererUrl);
  }
}

function extractRealUrlFromProxy(urlOrProxy: string): string {
  try {
    const parsed = new URL(urlOrProxy, window.location.origin);
    if (parsed.pathname === '/api/hls-proxy') {
      const inner = parsed.searchParams.get('url');
      if (inner) return inner;
    }
  } catch {
    // Ignore
  }
  return urlOrProxy;
}

function parseHexIv(rawIv: string): Uint8Array | undefined {
  const hex = rawIv.trim().replace(/^0x/i, '');
  if (!/^[0-9a-f]{1,32}$/i.test(hex)) return undefined;
  const padded = hex.padStart(32, '0');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function sequenceToIv(seq: number): Uint8Array {
  const out = new Uint8Array(16);
  let val = Math.max(0, Math.floor(seq));
  for (let i = 15; i >= 0 && val > 0; i--) {
    out[i] = val & 0xff;
    val = Math.floor(val / 256);
  }
  return out;
}

function parseKeyDirective(
  line: string,
  baseRealUrl: string,
  refererUrl?: string
): HlsKeySpec | undefined {
  const methodMatch = line.match(/METHOD=([^,\s]+)/i);
  const method = (methodMatch?.[1] || 'NONE').toUpperCase();
  if (method === 'NONE') {
    return undefined;
  }
  const uriMatch = line.match(/URI=["']([^"']+)["']/i);
  const ivMatch = line.match(/IV=(0x[0-9a-fA-F]+)/i);
  return {
    method,
    uri: uriMatch?.[1]
      ? resolvePlaylistTarget(uriMatch[1], baseRealUrl, refererUrl)
      : undefined,
    iv: ivMatch?.[1] ? parseHexIv(ivMatch[1]) : undefined,
  };
}

function pickBestVariantPlaylist(
  playlistText: string,
  baseRealUrl: string,
  refererUrl?: string
): string | null {
  const lines = playlistText.split(/\r?\n/);
  interface VariantCandidate {
    url: string;
    bandwidth: number;
    isHevc: boolean;
  }
  const variants: VariantCandidate[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith('#EXT-X-STREAM-INF:')) continue;
    const bwMatch = trimmed.match(/BANDWIDTH=(\d+)/i);
    const bandwidth = bwMatch ? Number(bwMatch[1]) : 0;
    const codecsMatch = trimmed.match(/CODECS=["']([^"']+)["']/i);
    const codecs = (codecsMatch?.[1] || '').toLowerCase();
    const isHevc = codecs.includes('hev1') || codecs.includes('hvc1');
    for (let j = i + 1; j < lines.length; j++) {
      const nextLine = lines[j].trim();
      if (!nextLine) continue;
      if (!nextLine.startsWith('#')) {
        variants.push({
          url: resolvePlaylistTarget(nextLine, baseRealUrl, refererUrl),
          bandwidth,
          isHevc,
        });
        break;
      }
    }
  }
  if (variants.length === 0) return null;
  const h264Variants = variants.filter((v) => !v.isHevc);
  const pool = h264Variants.length > 0 ? h264Variants : variants;
  pool.sort((a, b) => b.bandwidth - a.bandwidth);
  return pool[0].url;
}

function parseMediaPlaylistSegments(
  playlistText: string,
  baseRealUrl: string,
  refererUrl?: string
): { segments: HlsSegmentItem[]; isFmp4: boolean } {
  const lines = playlistText.split(/\r?\n/);
  let mediaSequence = 0;
  let currentKey: HlsKeySpec | undefined;
  let currentMapUri: string | undefined;
  let pendingDuration = 0;
  const segments: HlsSegmentItem[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      const n = Number(line.split(':')[1]);
      if (Number.isFinite(n) && n >= 0) mediaSequence = n;
      continue;
    }

    if (line.startsWith('#EXT-X-KEY:')) {
      currentKey = parseKeyDirective(line, baseRealUrl, refererUrl);
      continue;
    }

    if (line.startsWith('#EXT-X-MAP:')) {
      const uriMatch = line.match(/URI=["']([^"']+)["']/i);
      if (uriMatch?.[1]) {
        currentMapUri = resolvePlaylistTarget(uriMatch[1], baseRealUrl, refererUrl);
      }
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const dur = parseFloat(line.slice(8).split(',')[0]);
      pendingDuration = Number.isFinite(dur) ? dur : 0;
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    const seq = mediaSequence + segments.length;
    segments.push({
      url: resolvePlaylistTarget(line, baseRealUrl, refererUrl),
      duration: pendingDuration,
      sequence: seq,
      key: currentKey,
      mapUri: currentMapUri,
    });
    pendingDuration = 0;
  }

  return {
    segments,
    isFmp4: Boolean(currentMapUri),
  };
}

async function fetchBinaryWithRetry(
  url: string,
  retries = 3
): Promise<Uint8Array> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const buf = await res.arrayBuffer();
      return new Uint8Array(buf);
    } catch (err) {
      lastErr = err;
      if (attempt < retries - 1) {
        await new Promise((r) => window.setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Segment download failed');
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function transmuxTsSegmentsToMp4(tsChunks: Uint8Array[]): Uint8Array | null {
  try {
    const transmuxer = new muxjs.mp4.Transmuxer({
      keepOriginalTimestamps: false,
      remux: true,
    });
    const outParts: Uint8Array[] = [];
    let wroteInit = false;

    transmuxer.on('data', (segment) => {
      if (!wroteInit && segment.initSegment && segment.initSegment.byteLength > 0) {
        outParts.push(new Uint8Array(segment.initSegment));
        wroteInit = true;
      }
      if (segment.data && segment.data.byteLength > 0) {
        outParts.push(new Uint8Array(segment.data));
      }
    });

    for (const chunk of tsChunks) {
      if (chunk.byteLength > 0) {
        transmuxer.push(chunk);
      }
    }
    transmuxer.flush();

    if (!wroteInit || outParts.length === 0) {
      return null;
    }
    const merged = concatUint8Arrays(outParts);
    return merged.byteLength > 1024 ? merged : null;
  } catch {
    return null;
  }
}

export async function downloadHlsStreamToBlob(options: {
  m3u8Url: string;
  refererUrl?: string;
  onProgress?: (percent: number) => void;
}): Promise<HlsDownloadResult> {
  const { m3u8Url, refererUrl, onProgress } = options;
  if (onProgress) onProgress(5);

  let currentPlaylistProxyUrl = toProxiedHlsUrl(m3u8Url, refererUrl);
  let currentRealUrl = extractRealUrlFromProxy(currentPlaylistProxyUrl);
  let playlistText = '';

  for (let depth = 0; depth < 3; depth++) {
    const res = await fetch(currentPlaylistProxyUrl);
    if (!res.ok) {
      throw new Error('មិនអាចទាញយកបញ្ជី HLS (.m3u8) បានទេ');
    }
    playlistText = await res.text();
    if (!playlistText.trimStart().startsWith('#EXTM3U')) {
      throw new Error('តំណភ្ជាប់មិនមែនជាឯកសារវីដេអូ HLS (.m3u8) ត្រឹមត្រូវទេ');
    }
    const nextVariant = pickBestVariantPlaylist(
      playlistText,
      currentRealUrl,
      refererUrl
    );
    if (!nextVariant) break;
    currentPlaylistProxyUrl = nextVariant;
    currentRealUrl = extractRealUrlFromProxy(nextVariant);
  }

  const { segments, isFmp4 } = parseMediaPlaylistSegments(
    playlistText,
    currentRealUrl,
    refererUrl
  );

  if (segments.length === 0) {
    throw new Error('រកមិនឃើញផ្នែកវីដេអូនៅក្នុងបញ្ជី HLS ទេ');
  }

  if (onProgress) onProgress(10);

  // Cache AES-128 keys & optional fMP4 init map
  const keyCache = new Map<string, CryptoKey>();
  const mapCache = new Map<string, Uint8Array>();

  const getCryptoKey = async (keyUri: string): Promise<CryptoKey> => {
    const cached = keyCache.get(keyUri);
    if (cached) return cached;
    if (!window.crypto?.subtle) {
      throw new Error('កម្មវិធីរុករកមិនគាំទ្រការឌីគ្រីប AES-128 ទេ');
    }
    const rawKey = await fetchBinaryWithRetry(keyUri, 3);
    const imported = await window.crypto.subtle.importKey(
      'raw',
      rawKey.buffer.slice(rawKey.byteOffset, rawKey.byteOffset + rawKey.byteLength) as ArrayBuffer,
      { name: 'AES-CBC' },
      false,
      ['decrypt']
    );
    keyCache.set(keyUri, imported);
    return imported;
  };

  let initMapBytes: Uint8Array | null = null;
  if (isFmp4 && segments[0]?.mapUri) {
    initMapBytes = await fetchBinaryWithRetry(segments[0].mapUri, 3);
    mapCache.set(segments[0].mapUri, initMapBytes);
  }

  const decodedSegments: Uint8Array[] = new Array(segments.length);
  let completed = 0;
  const concurrency = Math.min(4, segments.length);
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= segments.length) break;
      const seg = segments[idx];
      let bytes = await fetchBinaryWithRetry(seg.url, 3);

      if (seg.key && seg.key.method === 'AES-128' && seg.key.uri) {
        const cryptoKey = await getCryptoKey(seg.key.uri);
        const iv = seg.key.iv || sequenceToIv(seg.sequence);
        const decryptedBuf = await window.crypto.subtle.decrypt(
          {
            name: 'AES-CBC',
            iv: iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer,
          },
          cryptoKey,
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        );
        bytes = new Uint8Array(decryptedBuf);
      }

      decodedSegments[idx] = bytes;
      completed += 1;
      if (onProgress) {
        const pct = Math.min(88, 10 + Math.round((completed / segments.length) * 78));
        onProgress(pct);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (onProgress) onProgress(92);

  if (isFmp4 && initMapBytes) {
    const mergedFmp4 = concatUint8Arrays([initMapBytes, ...decodedSegments]);
    if (onProgress) onProgress(100);
    return {
      blob: new Blob([mergedFmp4.buffer.slice(mergedFmp4.byteOffset, mergedFmp4.byteOffset + mergedFmp4.byteLength) as ArrayBuffer], {
        type: 'video/mp4',
      }),
      ext: '.mp4',
      mimeType: 'video/mp4',
    };
  }

  const transmuxedMp4 = transmuxTsSegmentsToMp4(decodedSegments);
  if (transmuxedMp4) {
    if (onProgress) onProgress(100);
    return {
      blob: new Blob([transmuxedMp4.buffer.slice(transmuxedMp4.byteOffset, transmuxedMp4.byteOffset + transmuxedMp4.byteLength) as ArrayBuffer], {
        type: 'video/mp4',
      }),
      ext: '.mp4',
      mimeType: 'video/mp4',
    };
  }

  const mergedTs = concatUint8Arrays(decodedSegments);
  if (onProgress) onProgress(100);
  return {
    blob: new Blob([mergedTs.buffer.slice(mergedTs.byteOffset, mergedTs.byteOffset + mergedTs.byteLength) as ArrayBuffer], {
      type: 'video/mp2t',
    }),
    ext: '.ts',
    mimeType: 'video/mp2t',
  };
}
