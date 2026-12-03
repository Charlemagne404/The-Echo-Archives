function startDataRetentionScheduler({ enabled, run, intervalMs, setIntervalImpl = setInterval }) {
  if (!enabled) return null;

  run();
  const timer = setIntervalImpl(run, intervalMs);
  timer.unref?.();
  return timer;
}

module.exports = { startDataRetentionScheduler };
