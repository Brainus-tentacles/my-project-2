/**
 * End-to-end encryption & presence-scrubbing primitives for ClosedAIM.
 * Uses Web Crypto API (works identically in browsers and Node.js >= 20).
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const FORBIDDEN_PRESENCE_KEYS = new Set([
  'online',
  'isOnline',
  'offline',
  'presence',
  'status',
  'userStatus',
  'lastSeen',
  'lastActive',
  'activeNow',
  'typing',
  'isTyping',
  'idle',
  'idleMinutes',
  'idleSeconds',
  'away',
  'awayMessage',
  'readAt',
  'readReceipt',
  'heartbeat',
  'connectedAt'
]);

export function bytesToBase64Url(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const chunkSize = 0x8000;
  for (let i = 0; i < arr.length; i += chunkSize) {
    const chunk = arr.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(str) {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function randomBytes(length) {
  const buf = new Uint8Array(length);
  globalThis.crypto.getRandomValues(buf);
  return buf;
}

export function generateRandomId(prefix = '') {
  const hex = Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, '0')).join('');
  return prefix ? `${prefix}_${hex}` : hex;
}

/**
 * Recursively strips any presence/online/offline/typing/idle metadata keys
 * so no packet can ever leak whether someone is online or offline.
 */
export function scrubPresenceFields(value) {
  if (Array.isArray(value)) {
    return value.map((item) => scrubPresenceFields(item));
  }
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_PRESENCE_KEYS.has(k)) {
        continue;
      }
      clean[k] = scrubPresenceFields(v);
    }
    return clean;
  }
  return value;
}

export function generateCircleKeyMaterial() {
  return {
    circleId: generateRandomId('circle'),
    saltB64: bytesToBase64Url(randomBytes(16)),
    secretB64: bytesToBase64Url(randomBytes(32))
  };
}

export async function deriveCircleKey(secretOrPassphrase, saltB64, iterations = 150000) {
  if (!secretOrPassphrase || typeof secretOrPassphrase !== 'string') {
    throw new Error('Circle passphrase or secret is required');
  }
  const saltBytes = base64UrlToBytes(saltB64);
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secretOrPassphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function computeCircleFingerprint(circleId, saltB64) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    textEncoder.encode(`closed-aim:${circleId}:${saltB64}`)
  );
  const bytes = new Uint8Array(digest);
  const hex = Array.from(bytes.slice(0, 6), (b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
  return `AIM-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

export async function encryptEnvelope(cryptoKey, payloadObj, metadata = {}) {
  const sanitized = scrubPresenceFields(payloadObj);
  const iv = randomBytes(12);
  const plaintext = textEncoder.encode(JSON.stringify(sanitized));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    plaintext
  );
  return {
    v: 1,
    alg: 'AES-256-GCM',
    circleId: metadata.circleId || '',
    packetId: metadata.packetId || generateRandomId('pkt'),
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new Uint8Array(ciphertext))
  };
}

export async function decryptEnvelope(cryptoKey, envelope) {
  if (!envelope || envelope.v !== 1 || envelope.alg !== 'AES-256-GCM' || !envelope.iv || !envelope.ct) {
    throw new Error('Invalid encrypted ClosedAIM envelope');
  }
  const iv = base64UrlToBytes(envelope.iv);
  const ct = base64UrlToBytes(envelope.ct);
  const plaintext = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    ct
  );
  const parsed = JSON.parse(textDecoder.decode(plaintext));
  return scrubPresenceFields(parsed);
}

export async function encodeInviteBundle(circleConfig, lockPassphrase = '') {
  const payload = scrubPresenceFields({
    v: 1,
    circleId: circleConfig.circleId,
    name: circleConfig.name,
    saltB64: circleConfig.saltB64,
    secretB64: circleConfig.secretB64,
    members: circleConfig.members || [],
    groups: circleConfig.groups || [],
    sharedFolder: circleConfig.sharedFolder || '',
    relayUrl: circleConfig.relayUrl || ''
  });

  if (lockPassphrase && lockPassphrase.trim()) {
    const inviteSaltB64 = bytesToBase64Url(randomBytes(16));
    const key = await deriveCircleKey(lockPassphrase.trim(), inviteSaltB64, 150000);
    const enc = await encryptEnvelope(key, payload, { circleId: circleConfig.circleId });
    const wrapper = {
      v: 1,
      protected: true,
      inviteSaltB64,
      envelope: enc
    };
    return `CLOSED-AIM-1:${bytesToBase64Url(textEncoder.encode(JSON.stringify(wrapper)))}`;
  }

  const wrapper = {
    v: 1,
    protected: false,
    payload
  };
  return `CLOSED-AIM-1:${bytesToBase64Url(textEncoder.encode(JSON.stringify(wrapper)))}`;
}

export async function decodeInviteBundle(inviteCode, lockPassphrase = '') {
  const trimmed = (inviteCode || '').trim();
  if (!trimmed.startsWith('CLOSED-AIM-1:')) {
    throw new Error('Invite code must start with CLOSED-AIM-1:');
  }
  const raw = trimmed.slice('CLOSED-AIM-1:'.length);
  const wrapper = JSON.parse(textDecoder.decode(base64UrlToBytes(raw)));
  if (!wrapper || wrapper.v !== 1) {
    throw new Error('Unsupported invite format');
  }
  if (wrapper.protected) {
    if (!lockPassphrase || !lockPassphrase.trim()) {
      const err = new Error('This invite code is protected by a lock passphrase');
      err.code = 'PASSPHRASE_REQUIRED';
      throw err;
    }
    const key = await deriveCircleKey(lockPassphrase.trim(), wrapper.inviteSaltB64, 150000);
    return decryptEnvelope(key, wrapper.envelope);
  }
  return scrubPresenceFields(wrapper.payload);
}
