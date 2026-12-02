const STORAGE_KEY = "echo-archives-submission-idempotency-v1";
const MAX_STORED_KEYS = 16;
const MAX_KEY_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

function createUuid(cryptoImpl) {
  if (typeof cryptoImpl?.randomUUID === "function") {
    return cryptoImpl.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (typeof cryptoImpl?.getRandomValues === "function") {
    cryptoImpl.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readStoredEntries(storage, nowMs = Date.now()) {
  if (!storage || typeof storage.getItem !== "function") return [];
  try {
    const stored = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(stored)) {
      writeStoredEntries(storage, []);
      return [];
    }
    const current = stored.filter((entry) =>
      typeof entry?.fingerprint === "string"
      && typeof entry?.key === "string"
      && Number.isFinite(entry?.createdAt)
      && entry.createdAt <= nowMs + MAX_FUTURE_CLOCK_SKEW_MS
      && nowMs - entry.createdAt <= MAX_KEY_AGE_MS
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(entry.key));
    if (current.length !== stored.length) writeStoredEntries(storage, current);
    return current;
  } catch (_error) {
    writeStoredEntries(storage, []);
    return [];
  }
}

function writeStoredEntries(storage, entries) {
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_STORED_KEYS)));
  } catch (_error) {
    // The in-memory map below still preserves retries for this page session.
  }
}

export function createSubmissionIdempotencyManager({
  storage,
  cryptoImpl = globalThis.crypto,
  encoder = typeof TextEncoder === "function" ? new TextEncoder() : null,
  clock = () => Date.now(),
  setTimeoutImpl = globalThis.setTimeout,
  clearTimeoutImpl = globalThis.clearTimeout,
} = {}) {
  let effectiveStorage = storage;
  if (storage === undefined) {
    try {
      effectiveStorage = globalThis.sessionStorage;
    } catch (_error) {
      effectiveStorage = null;
    }
  }

  const memoryKeys = new Map();
  let cleanupTimer = null;

  function scheduleStoredCleanup(entries) {
    if (cleanupTimer !== null && typeof clearTimeoutImpl === "function") {
      clearTimeoutImpl(cleanupTimer);
      cleanupTimer = null;
    }
    if (!effectiveStorage || typeof setTimeoutImpl !== "function" || entries.length === 0) return;

    const expiresAt = Math.min(...entries.map((entry) => entry.createdAt + MAX_KEY_AGE_MS));
    const delay = Math.min(Math.max(1, expiresAt - clock()), MAX_TIMEOUT_MS);
    cleanupTimer = setTimeoutImpl(() => {
      const currentEntries = readStoredEntries(effectiveStorage, clock());
      cleanupTimer = null;
      scheduleStoredCleanup(currentEntries);
    }, delay);
    cleanupTimer?.unref?.();
  }

  scheduleStoredCleanup(readStoredEntries(effectiveStorage, clock()));

  function isFresh(entry, nowMs) {
    return Number.isFinite(entry?.createdAt)
      && entry.createdAt <= nowMs + MAX_FUTURE_CLOCK_SKEW_MS
      && nowMs - entry.createdAt <= MAX_KEY_AGE_MS;
  }

  async function fingerprint(serializedPayload) {
    if (!cryptoImpl?.subtle?.digest || !encoder) return "";
    try {
      const digest = await cryptoImpl.subtle.digest("SHA-256", encoder.encode(serializedPayload));
      return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
    } catch (_error) {
      return "";
    }
  }

  async function getKey(serializedPayload) {
    const body = String(serializedPayload);
    const nowMs = clock();
    const knownKey = memoryKeys.get(body);
    if (knownKey && isFresh(knownKey, nowMs)) {
      return { key: knownKey.key, fingerprint: knownKey.fingerprint };
    }
    if (knownKey) memoryKeys.delete(body);

    const payloadFingerprint = await fingerprint(body);
    const createdAt = clock();
    if (payloadFingerprint) {
      const entries = readStoredEntries(effectiveStorage, createdAt);
      scheduleStoredCleanup(entries);
      const existing = entries.find((entry) => entry.fingerprint === payloadFingerprint);
      if (existing) {
        memoryKeys.set(body, existing);
        return { key: existing.key, fingerprint: existing.fingerprint };
      }

      const created = { key: createUuid(cryptoImpl), fingerprint: payloadFingerprint, createdAt };
      const updatedEntries = [...entries, created].slice(-MAX_STORED_KEYS);
      writeStoredEntries(effectiveStorage, updatedEntries);
      scheduleStoredCleanup(updatedEntries);
      memoryKeys.set(body, created);
      return created;
    }

    const created = { key: createUuid(cryptoImpl), fingerprint: "", createdAt };
    memoryKeys.set(body, created);
    return created;
  }

  function clearKey(serializedPayload, key, payloadFingerprint = "") {
    const body = String(serializedPayload);
    if (memoryKeys.get(body)?.key === key) memoryKeys.delete(body);
    if (!payloadFingerprint) return;
    const entries = readStoredEntries(effectiveStorage, clock());
    const updatedEntries = entries.filter((entry) =>
      entry.fingerprint !== payloadFingerprint || entry.key !== key);
    writeStoredEntries(effectiveStorage, updatedEntries);
    scheduleStoredCleanup(updatedEntries);
  }

  return { clearKey, getKey };
}
