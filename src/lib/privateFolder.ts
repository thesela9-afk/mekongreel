export const PRIVATE_FOLDER_IDS = [
  'pf-1',
  'pf-2',
  'pf-3',
  'pf-4',
  'pf-5',
  'pf-6',
] as const;

export type PrivateFolderId = (typeof PRIVATE_FOLDER_IDS)[number];

export interface PrivateFolderDefinition {
  id: PrivateFolderId;
  index: number;
  defaultName: string;
  khmerLabel: string;
}

export const PRIVATE_FOLDER_DEFINITIONS: PrivateFolderDefinition[] = [
  { id: 'pf-1', index: 1, defaultName: 'Private Folder 1', khmerLabel: 'ថតឯកជន ទី ១' },
  { id: 'pf-2', index: 2, defaultName: 'Private Folder 2', khmerLabel: 'ថតឯកជន ទី ២' },
  { id: 'pf-3', index: 3, defaultName: 'Private Folder 3', khmerLabel: 'ថតឯកជន ទី ៣' },
  { id: 'pf-4', index: 4, defaultName: 'Private Folder 4', khmerLabel: 'ថតឯកជន ទី ៤' },
  { id: 'pf-5', index: 5, defaultName: 'Private Folder 5', khmerLabel: 'ថតឯកជន ទី ៥' },
  { id: 'pf-6', index: 6, defaultName: 'Private Folder 6', khmerLabel: 'ថតឯកជន ទី ៦' },
];

// Legacy single-folder keys (mapped transparently to pf-1 for backward compatibility)
const LEGACY_PRIVATE_IDS_KEY = 'cloudvideo2026_private_ids';
const LEGACY_PIN_HASH_KEY = 'cloudvideo2026_private_pin_hash';
const LEGACY_PIN_SALT_KEY = 'cloudvideo2026_private_pin_salt';

const FOLDER_NAMES_KEY = 'cloudvideo2026_private_folder_names';

function pinHashKey(folderId: PrivateFolderId): string {
  return `cloudvideo2026_private_pin_hash_${folderId}`;
}

function pinSaltKey(folderId: PrivateFolderId): string {
  return `cloudvideo2026_private_pin_salt_${folderId}`;
}

function folderIdsKey(folderId: PrivateFolderId): string {
  return `cloudvideo2026_private_ids_${folderId}`;
}

function migrateLegacyPf1IfNeeded(): void {
  try {
    if (!localStorage.getItem(pinHashKey('pf-1'))) {
      const legacyHash = localStorage.getItem(LEGACY_PIN_HASH_KEY);
      const legacySalt = localStorage.getItem(LEGACY_PIN_SALT_KEY);
      if (legacyHash && legacySalt) {
        localStorage.setItem(pinHashKey('pf-1'), legacyHash);
        localStorage.setItem(pinSaltKey('pf-1'), legacySalt);
      }
    }
    if (!localStorage.getItem(folderIdsKey('pf-1'))) {
      const legacyIds = localStorage.getItem(LEGACY_PRIVATE_IDS_KEY);
      if (legacyIds) {
        localStorage.setItem(folderIdsKey('pf-1'), legacyIds);
      }
    }
  } catch {
    // Ignore storage migration errors
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSaltHex(): string {
  const buf = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(buf);
}

// Pure JS SHA-256 fallback only used if Web Crypto subtle digest is unavailable (e.g. insecure context)
function sha256FallbackHex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const k = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + k[i] + w[i]) >>> 0;
      const s0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return Array.from(h)
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

async function sha256Payload(payload: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const encoded = new TextEncoder().encode(payload);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return bytesToHex(new Uint8Array(digest));
  }
  return sha256FallbackHex(payload);
}

function constantTimeHexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isValidPrivatePin(pin: string): boolean {
  return /^\d{4,6}$/.test(pin);
}

export function getPrivateFolderNamesMap(): Record<PrivateFolderId, string> {
  const result = {} as Record<PrivateFolderId, string>;
  let stored: Record<string, unknown> = {};
  try {
    const raw = localStorage.getItem(FOLDER_NAMES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        stored = parsed as Record<string, unknown>;
      }
    }
  } catch {
    stored = {};
  }
  for (const def of PRIVATE_FOLDER_DEFINITIONS) {
    const custom = stored[def.id];
    result[def.id] =
      typeof custom === 'string' && custom.trim()
        ? custom.trim().slice(0, 32)
        : def.defaultName;
  }
  return result;
}

export function setPrivateFolderName(folderId: PrivateFolderId, newName: string): Record<PrivateFolderId, string> {
  const def = PRIVATE_FOLDER_DEFINITIONS.find((d) => d.id === folderId);
  const clean = newName.trim().slice(0, 32) || def?.defaultName || folderId;
  const current = getPrivateFolderNamesMap();
  const next = { ...current, [folderId]: clean };
  try {
    localStorage.setItem(FOLDER_NAMES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function hasPrivatePinConfigured(folderId: PrivateFolderId = 'pf-1'): boolean {
  migrateLegacyPf1IfNeeded();
  try {
    const hash = localStorage.getItem(pinHashKey(folderId));
    const salt = localStorage.getItem(pinSaltKey(folderId));
    return Boolean(hash && salt);
  } catch {
    return false;
  }
}

export async function setPrivatePin(
  pin: string,
  folderId: PrivateFolderId = 'pf-1'
): Promise<void> {
  if (!isValidPrivatePin(pin)) {
    throw new Error('សូមបញ្ចូលលេខ PIN ចំនួន 4 ទៅ 6 ខ្ទង់');
  }
  const salt = generateSaltHex();
  const hash = await sha256Payload(`cloudvideo2026:private-folder:${folderId}:${salt}:${pin}`);
  localStorage.setItem(pinSaltKey(folderId), salt);
  localStorage.setItem(pinHashKey(folderId), hash);
  if (folderId === 'pf-1') {
    try {
      localStorage.removeItem(LEGACY_PIN_HASH_KEY);
      localStorage.removeItem(LEGACY_PIN_SALT_KEY);
    } catch {
      // Ignore
    }
  }
}

export async function verifyPrivatePin(
  pin: string,
  folderId: PrivateFolderId = 'pf-1'
): Promise<boolean> {
  if (!isValidPrivatePin(pin)) return false;
  migrateLegacyPf1IfNeeded();
  try {
    const salt = localStorage.getItem(pinSaltKey(folderId));
    const expectedHash = localStorage.getItem(pinHashKey(folderId));
    if (!salt || !expectedHash) return false;

    const folderCandidate = await sha256Payload(
      `cloudvideo2026:private-folder:${folderId}:${salt}:${pin}`
    );
    if (constantTimeHexEquals(folderCandidate, expectedHash)) {
      return true;
    }

    // Legacy pf-1 hash verification fallback
    if (folderId === 'pf-1') {
      const legacyCandidate = await sha256Payload(
        `cloudvideo2026:private-folder:${salt}:${pin}`
      );
      if (constantTimeHexEquals(legacyCandidate, expectedHash)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function getPrivateFolderVideoIds(folderId: PrivateFolderId): string[] {
  migrateLegacyPf1IfNeeded();
  try {
    const raw = localStorage.getItem(folderIdsKey(folderId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function getAllPrivateFolderMap(): Record<string, PrivateFolderId> {
  migrateLegacyPf1IfNeeded();
  const map: Record<string, PrivateFolderId> = {};
  for (const folderId of PRIVATE_FOLDER_IDS) {
    const ids = getPrivateFolderVideoIds(folderId);
    for (const id of ids) {
      if (!(id in map)) {
        map[id] = folderId;
      }
    }
  }
  return map;
}

export function getAllPrivateFoldersBuckets(): Record<PrivateFolderId, string[]> {
  const buckets = {} as Record<PrivateFolderId, string[]>;
  for (const folderId of PRIVATE_FOLDER_IDS) {
    buckets[folderId] = getPrivateFolderVideoIds(folderId);
  }
  return buckets;
}

export function assignVideoToPrivateFolder(
  videoId: string,
  targetFolderId: PrivateFolderId
): Record<string, PrivateFolderId> {
  migrateLegacyPf1IfNeeded();
  for (const folderId of PRIVATE_FOLDER_IDS) {
    const current = getPrivateFolderVideoIds(folderId).filter((id) => id !== videoId);
    const next = folderId === targetFolderId ? [videoId, ...current] : current;
    try {
      localStorage.setItem(folderIdsKey(folderId), JSON.stringify(next));
      if (folderId === 'pf-1') {
        localStorage.setItem(LEGACY_PRIVATE_IDS_KEY, JSON.stringify(next));
      }
    } catch {
      // Ignore storage errors
    }
  }
  return getAllPrivateFolderMap();
}

export function removePrivateVideoId(videoId: string): Record<string, PrivateFolderId> {
  migrateLegacyPf1IfNeeded();
  for (const folderId of PRIVATE_FOLDER_IDS) {
    const current = getPrivateFolderVideoIds(folderId);
    if (!current.includes(videoId)) continue;
    const next = current.filter((id) => id !== videoId);
    try {
      localStorage.setItem(folderIdsKey(folderId), JSON.stringify(next));
      if (folderId === 'pf-1') {
        localStorage.setItem(LEGACY_PRIVATE_IDS_KEY, JSON.stringify(next));
      }
    } catch {
      // Ignore storage errors
    }
  }
  return getAllPrivateFolderMap();
}

export function resetPrivateFolderAll(folderId: PrivateFolderId = 'pf-1'): void {
  try {
    localStorage.removeItem(pinHashKey(folderId));
    localStorage.removeItem(pinSaltKey(folderId));
    localStorage.removeItem(folderIdsKey(folderId));
    if (folderId === 'pf-1') {
      localStorage.removeItem(LEGACY_PIN_HASH_KEY);
      localStorage.removeItem(LEGACY_PIN_SALT_KEY);
      localStorage.removeItem(LEGACY_PRIVATE_IDS_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}
