# Synthetic on-demand show route benchmark — 2026-12-02

## Reproduction

The benchmark starts the actual backend in a child process with a deterministic temporary catalogue, a temporary SQLite database, and the normal `/shows/:showId` handler. It sends HTTP requests over loopback and removes its fixture directory and database when it exits. Root templates and read-only static assets are symlinked into the fixture; authored catalogue files are not used or modified.

Three serial samples:

```sh
npm run --silent benchmark:show-route -- --size 25000 --warmup-requests 3 --requests 20 --concurrency 1 --json
```

Concurrent burst sample:

```sh
npm run --silent benchmark:show-route -- --size 25000 --warmup-requests 3 --requests 24 --concurrency 8 --json
```

The run used Linux x64, Node.js v22.23.4, Intel Core i5-9400F @ 2.90 GHz, six logical CPUs, and 16.67 GB system memory. The response used `Accept-Encoding: identity`; response bytes are the complete HTML body returned by Node's HTTP server. The 100-show integration run also returned HTTP 200 and verified the runner against a smaller fixture before the 25k runs.

## Serial results

Each process was restarted with the same setup. Values below are milliseconds except response bytes and sampled RSS. Per-run p95 uses the nearest-rank estimator over 20 measured requests.

| Run | Startup to health | Header p95 | Full response median | Full response p95 | Full response max | Body bytes | Sampled RSS peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 8,397.10 | 5.29 | 4.41 | 5.62 | 5.72 | 53,791 | 796.96 MB |
| 2 | 8,309.92 | 5.19 | 4.27 | 5.67 | 5.88 | 53,791 | 805.24 MB |
| 3 | 8,402.04 | 5.48 | 4.37 | 5.70 | 6.13 | 53,791 | 804.55 MB |

Across those runs, the median per-run full-response median was 4.37 ms, the median per-run p95 was 5.67 ms (range 5.62–5.70), and the median per-run maximum was 5.88 ms. Startup-to-health median was 8,397.10 ms. The median sampled RSS peak was 804.55 MB decimal, with run values from 796.96 to 805.24 MB.

## Eight-request burst

One additional process handled three batches of eight requests, for 24 measured requests after three warm-ups. All responses returned HTTP 200 and were 53,791 bytes.

| Metric | Result |
| --- | ---: |
| Full-response median | 18.17 ms |
| Full-response nearest-rank p95 | 30.65 ms |
| Full-response maximum | 34.37 ms |
| Total request window | 95.01 ms |
| Sampled backend RSS peak | 798.71 MB |

This is a brief burst on a single local process, not a sustained-load or capacity test. The RSS sampler reads `/proc/<pid>/status` every 10 ms after the health check; it does not capture startup peak memory or guarantee observation of brief spikes. The lower sampled peak in this independent process is within the serial run-to-run variation and does not establish a concurrency memory bound.

## Scope and limits

This includes backend startup, state construction from 25,000 synthetic shows, the actual route handler, review lookup, HTML generation and metadata/bootstrap injection, and complete local HTTP body transfer. The route benchmark does not include TLS, a reverse proxy/CDN, production compression, a browser parse/hydration/render pass, representative authored show complexity, or sustained concurrent traffic. Startup time is reported separately from steady route response time. The measured HTML size is uncompressed; it is not an estimate of internet transfer size.

These results provide a repeatable local route baseline, not a production latency budget. Before setting a target, run representative authored records and a production-equivalent proxy/browser measurement, and use sustained concurrency levels derived from service traffic.
