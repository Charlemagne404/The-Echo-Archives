# Authored catalogue delivery benchmark — 2026-12-02

## Scope and method

This read-only benchmark used an isolated copy of the current worktree with its generated 752-show catalogue and 54 collections. It started the actual backend against a temporary SQLite database, then sent HTTP traffic through local Caddy using the production `encode zstd gzip` and `reverse_proxy` directives from `deploy/Caddyfile.echo`. Chromium used a fresh context at 390 × 844 with service workers blocked. The temporary database, staging directory, Caddy config, and processes were removed at exit. No write route was exercised.

The host was Linux x64, Node.js v22.23.4, Caddy v2.11.4, Chromium 159.0.8154.6, Intel Core i5-9400F @ 2.90 GHz, and six logical CPUs. Backend startup and proxy readiness were measured separately.

For route samples, the benchmark chose shows at the 25th, 50th, and 90th percentiles of serialized record size, plus the largest full-review record. Each route received three warm-ups and 20 serial requests through Caddy. A separate burst sent 24 requests to the largest selected full-review page in batches of eight.

## Results

| Show | Serialized record | HTML, encoded / decoded | Full response median / p95 / max |
| --- | ---: | ---: | ---: |
| Mars' Best Brisket | 11,714 B | 9,081 / 43,684 B | 4.19 / 5.54 / 13.04 ms |
| Mysteries of Sparrow Crest | 13,339 B | 9,203 / 45,978 B | 3.76 / 4.40 / 5.34 ms |
| Hi Nay | 17,678 B | 12,071 / 62,018 B | 4.34 / 4.59 / 5.42 ms |
| Tower 4 (largest full review) | 22,504 B | 18,578 / 97,992 B | 7.91 / 11.23 / 11.44 ms |

All route responses used gzip and returned HTTP 200. Time-to-header p95 ranged from 4.09 ms to 10.50 ms across the selected pages. Backend startup-to-health was 1,639 ms; local proxy readiness after backend health was 104 ms.

The authored search index returned 1,540,907 decoded bytes as a 358,968-byte gzip body (23.3% of decoded size). Over the same local proxy it completed in 31.97 ms, with 15.31 ms to response headers.

At 390 × 844, the home page's encoded/decoded HTML was 16,792 / 219,354 bytes. DOMContentLoaded was 312 ms and the load event was 330 ms. Search and the first result cards became ready 1,434 ms after navigation began. An exact-title search updated the result summary in 213 ms, returned one card, and showed no horizontal overflow. The page reported 60 initial cards and about 21.7 MB JavaScript heap. Search-index loading runs in a worker, so its request is not included in the document's Resource Timing entries; its compressed transfer size above was measured separately through the same Caddy instance.

The 24-request burst to Tower 4 returned 200 for every request. With concurrency eight, full-response median was 32.33 ms, p95 53.86 ms, and max 57 ms. This is a brief local burst, not a sustained capacity test.

## Disposable-backend route load

The repository's `test:load` profile starts a local backend with a temporary
SQLite database, enumerates 884 sitemap routes, and requests a fixed mixed
sample of browse pages, collections, search pages, the homepage, sitemap, and
search index. These are bounded batches against the local process, not
production traffic or a traffic-derived arrival model.

| Requests | Concurrency | Throughput | p50 / p95 / p99 | Backend RSS at start → end |
| ---: | ---: | ---: | ---: | ---: |
| 500 | 8 | 74.0 req/s | 46.6 / 475.8 / 519.1 ms | 243.6 → 487.1 MB |
| 500 | 32 | 73.5 req/s | 156.1 / 1,169.9 / 2,304.3 ms | 246.2 → 497.2 MB |
| 2,000 | 32 | 145.4 req/s | 147.7 / 911.6 / 1,117.7 ms | 242.1 → 609.4 MB |

All three batches returned HTTP 200 for every request, with no broken-link or
SEO checks reported. Higher concurrency increased latency in the 500-request
comparison without increasing throughput. RSS rose during the 2,000-request
batch; this measurement did not capture heap/GC state or post-idle reclamation,
so it is a stress signal that needs a longer controlled profile before any
memory-growth conclusion.

## Limits

This fills the authored-record, Caddy-compression, route, browser, and bounded
backend-load gaps for local checks. It does not include TLS termination,
Cloudflare, internet round-trip time, production service load, or a
traffic-derived concurrency profile. It is not a production latency or memory
budget. No search ranking changes or latency targets were introduced; any
future scorer optimization still requires complete ordered-result and
evidence-gate parity.
