function createPublicRateLimiter({ limit = 120, windowMs = 60000, maxTrackedClients = 20000, apiVersion = "", now = Date.now } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowMs) || windowMs < 1000
    || !Number.isInteger(maxTrackedClients) || maxTrackedClients < 1 || typeof now !== "function") {
    throw new TypeError("Public rate limits require a positive request limit and window.");
  }
  const clients = new Map();
  const sweepIntervalMs = Math.max(1000, Math.min(windowMs, 60000));
  let nextSweepAt = 0;

  function middleware(req, res, next) {
    if (req.method === "OPTIONS") return next();
    const time = now();
    if (time >= nextSweepAt) {
      for (const [key, state] of clients) {
        if (time - state.startedAt >= windowMs) clients.delete(key);
      }
      nextSweepAt = time + sweepIntervalMs;
    }

    const key = String(req.ip || req.socket?.remoteAddress || "unknown").slice(0, 128);
    let state = clients.get(key);
    if (!state || time - state.startedAt >= windowMs) {
      state = { startedAt: time, count: 0 };
      clients.set(key, state);
    }
    if (clients.size > maxTrackedClients) {
      const oldestClients = clients.keys();
      while (clients.size > maxTrackedClients) {
        const oldest = oldestClients.next();
        if (oldest.done) break;
        if (oldest.value !== key) clients.delete(oldest.value);
      }
    }

    state.count += 1;
    const remaining = Math.max(0, limit - state.count);
    const resetSeconds = Math.max(1, Math.ceil((state.startedAt + windowMs - time) / 1000));
    res.set({
      "RateLimit-Limit": String(limit),
      "RateLimit-Remaining": String(remaining),
      "RateLimit-Reset": String(resetSeconds),
    });
    if (state.count > limit) {
      res.set({
        "Cache-Control": "no-store",
        "CDN-Cache-Control": "no-store",
        "Retry-After": String(resetSeconds),
      });
      return res.status(429).json({
        error: {
          code: "rate_limit_exceeded",
          message: "The public discovery request limit has been reached. Retry after the indicated interval.",
        },
        ...(apiVersion ? { meta: { apiVersion } } : {}),
      });
    }
    return next();
  }

  middleware.resetForTests = () => clients.clear();
  return middleware;
}

module.exports = { createPublicRateLimiter };
