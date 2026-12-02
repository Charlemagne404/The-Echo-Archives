# Backend heap, GC, and idle recovery — 2026-12-02

## Method

`npm run benchmark:backend-memory -- mixed 32 2000 30` launched the local
backend against a disposable SQLite database with `NODE_ENV=test`, a
loopback-only HTTP listener, and a loopback-only Node inspector. The profiler
sampled `process.memoryUsage()` and `node:perf_hooks` GC events before and
during the request batch, then sampled at five-second intervals during two
30-second idle windows. Between the idle windows it requested an explicit V8
GC and waited 150 ms before taking a sample.

The 2,000 requests used the mixed local profile of browse pages, collections,
search pages, the homepage, sitemap, and search index. All responses were
read-only GETs. The backend served 2,000/2,000 HTTP 200 responses. Startup to
health and inspector readiness took 1,657 ms; the request batch took 12,575
ms (about 159 requests/second).

## Results

| Phase | RSS | JS heap used | JS heap total | Cumulative GC events / time |
| --- | ---: | ---: | ---: | ---: |
| Startup sample | 280.8 MB | 164.6 MB | 190.7 MB | 51 / 87 ms |
| Load sample at maximum RSS | 706.7 MB | 155.3 MB | 358.6 MB | 585 / 908 ms |
| Immediately after load | 715.4 MB | 165.4 MB | 359.7 MB | 614 / 955 ms |
| End of first 30-second idle | 715.4 MB | 165.9 MB | 359.7 MB | 614 / 955 ms |
| 150 ms after explicit GC | 685.7 MB | 74.0 MB | 205.2 MB | 615 / 977 ms |
| End of second 30-second idle | 323.3 MB | 72.5 MB | 78.3 MB | 619 / 1,021 ms |

No GC event occurred during the first idle window. After explicit GC, the heap
fell quickly, and additional GC work during the following idle window reduced
RSS by about 363 MB. At the end of that window RSS was about 42 MB above the
startup sample. The maximum heap used during the load samples was 354.1 MB and
occurred in a different sample from maximum RSS. GC event counts and time are
cumulative from process startup.

## Limits

This is one synthetic batch on the local host with the inspector and GC
observer enabled. It does not model production arrival patterns, TLS, Cloudflare,
long-lived sessions, or sustained traffic. The measurements do not establish a
leak, a production memory budget, or a capacity limit. RSS stayed elevated
after the test, so repeat runs under a representative traffic pattern are
needed before drawing conclusions about long-term memory behavior.

The database and process were disposable and removed at exit. No write route,
production database, service, timer, host installation path, or backup
repository was used.
