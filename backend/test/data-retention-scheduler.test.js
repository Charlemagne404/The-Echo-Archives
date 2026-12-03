const test = require("node:test");
const assert = require("node:assert/strict");

const { startDataRetentionScheduler } = require("../lib/services/data-retention-scheduler");

test("disabled retention cleanup performs no startup pass and schedules no timer", () => {
  let runs = 0;
  let schedules = 0;
  const timer = startDataRetentionScheduler({
    enabled: false,
    run: () => { runs += 1; },
    intervalMs: 300_000,
    setIntervalImpl: () => { schedules += 1; return { unref() {} }; },
  });

  assert.equal(timer, null);
  assert.equal(runs, 0);
  assert.equal(schedules, 0);
});

test("enabled retention cleanup keeps the immediate pass and unreferenced timer", () => {
  let runs = 0;
  let scheduledRun;
  let scheduledDelay;
  let unreferenced = false;
  const timer = startDataRetentionScheduler({
    enabled: true,
    run: () => { runs += 1; },
    intervalMs: 123_000,
    setIntervalImpl: (run, delay) => {
      scheduledRun = run;
      scheduledDelay = delay;
      return { unref() { unreferenced = true; } };
    },
  });

  assert.ok(timer);
  assert.equal(runs, 1);
  assert.equal(scheduledRun instanceof Function, true);
  assert.equal(scheduledDelay, 123_000);
  assert.equal(unreferenced, true);
});
