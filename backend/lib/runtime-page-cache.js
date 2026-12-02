class RuntimePageCache {
  constructor({ maxEntries = 96, maxBytes = 16 * 1024 * 1024 } = {}) {
    this.maxEntries = Math.max(1, Number(maxEntries) || 96);
    this.maxBytes = Math.max(1, Number(maxBytes) || 16 * 1024 * 1024);
    this.entries = new Map();
    this.totalBytes = 0;
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key, value) {
    const text = String(value || "");
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > this.maxBytes) return false;
    this.delete(key);
    this.entries.set(key, { value: text, bytes });
    this.totalBytes += bytes;
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
    }
    return true;
  }

  delete(key) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.entries.delete(key);
    this.totalBytes -= entry.bytes;
    return true;
  }

  retainRevision(revision) {
    const prefix = `${revision}:`;
    for (const key of this.entries.keys()) {
      if (!key.startsWith(prefix)) this.delete(key);
    }
  }

  get size() {
    return this.entries.size;
  }

  get bytes() {
    return this.totalBytes;
  }
}

module.exports = { RuntimePageCache };
