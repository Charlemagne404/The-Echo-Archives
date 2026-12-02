# Synthetic catalogue scale baseline — 2026-12-02

## Reproduction

Command:

```sh
npm run benchmark:catalog-scale -- --sizes 25000 --coverage-samples 12 --page-samples 250 --search-warmup-iterations 3 --search-iterations 20 --json
```

The benchmark used its deterministic synthetic fixture and removed its temporary directory. It did not read or modify authored catalogue records. Browser measurement was disabled.

| Environment | Value |
| --- | --- |
| Platform / architecture | Linux x64 |
| Node.js | v22.23.4 |
| CPU | Intel Core i5-9400F @ 2.90 GHz |
| Logical CPUs | 6 |
| System memory | 16.67 GB |
| Synthetic corpus | 25,000 shows, 1,250 collections, 1,250 entities |

## Three-run summary

All timings are milliseconds. The same command ran three times on the same host at 06:19, 06:25, and 06:26 UTC. The report below uses the median of the three run-level measurements; it remains a capacity observation, not a CI or production budget.

These three runs preceded the runner's new search sample controls. Each measured five searches for each of four queries, with no separate warm-up phase. A follow-up with explicit warm-ups and 20 measured samples per query is summarized below and recorded in cycle 37 of the progress log.

| Operation | Median across runs |
| --- | ---: |
| Catalogue loading | 5,049.65 |
| Catalogue artifact generation | 1,706.15 |
| Search-index generation | 249.30 |
| Similarity-index generation | 780.44 |
| Discovery engine startup | 4,030.24 |
| Backend state build components | 7,909.65 |
| Generated show-page sample | 250 pages in 3,727.73 (14.91 per page on average) |
| Average generated show-page HTML | 26,414 bytes |
| Peak Node RSS | 2.63 GB |
| Peak Node heap snapshot | 2.42 GB |

The per-run `p95` for each query is its maximum of five observations under the benchmark's nearest-rank estimator. The medians below are across each run's five-sample average and each run's five-sample maximum; neither should be read as a stable p95 estimate.

| Query | Results | Median run average | Range of run averages | Median run maximum |
| --- | ---: | ---: | ---: | ---: |
| `Synthetic Signal 00000` | 588 | 82.30 | 81.47–83.64 | 159.10 |
| `sci-fi` | 2,500 | 194.47 | 191.94–195.08 | 222.20 |
| `synthetic creator` | 25,000 | 1,483.90 | 1,482.67–1,512.96 | 1,498.81 |
| `finished sci-fi` | 0 | 14.52 | 14.30–14.79 | 18.46 |

## Warmed search follow-up

The runner was repeated three times on the same host and Node version, at 06:32, 06:44, and 06:45 UTC. Every run used three warm-ups and 20 measured samples per query. Warm-up calls are excluded from the measured latency arrays; the four query classes ran in a fixed repeated sequence inside each process. Values below show the median of the three run-level statistics and their range.

| Query | Results | Run-average median (range) | Run-p95 median (range) | Largest sample across runs |
| --- | ---: | ---: | ---: | ---: |
| `Synthetic Signal 00000` | 588 | 63.99 (63.92–79.18) | 65.78 (65.34–68.16) | 347.62 |
| `sci-fi` | 2,500 | 187.14 (186.36–188.30) | 191.78 (191.61–195.28) | 195.45 |
| `synthetic creator` | 25,000 | 1,513.48 (1,486.76–1,514.87) | 1,542.68 (1,525.13–1,584.64) | 1,722.89 |
| `finished sci-fi` | 0 | 15.20 (14.10–15.33) | 17.92 (17.19–18.38) | 18.96 |

The exact-title query had one 347.62 ms transient among 60 measured observations; the maximum in the other two processes was 67–70 ms. With the nearest-rank estimator, p95 is the 19th ordered value for each 20-sample set, so the single outlier raises one run's average but not its p95. Report maxima alongside p95 at this sample size. The mixed aggregate across query classes is not representative of a user query and should not be used as a single search budget.

Across these runs, catalogue loading ranged from 5,014.49 to 5,118.41 ms, artifact generation from 1,671.36 to 1,703.07 ms, Discovery startup from 3,779.91 to 3,858.53 ms, and peak RSS from 2.66 to 2.67 GB decimal. In the first run, the 250 direct show-markup calls took 3,706.32 ms (14.83 ms average per call), and the largest checkpoint heap snapshot was 1.88 GB. These component values remain synthetic process measurements, not route latency or a production service memory profile.

## Browser transfer, hydration, and card render sample

Browser mode now fetches the compact synthetic search-index JSON over a temporary local HTTP server before parsing and hydrating it in Chromium. A 25,000-record run at a 390 × 844 viewport measured:

| Operation | Single-sample time |
| --- | ---: |
| Local HTTP request through complete body | 136.60 ms |
| Body read after response headers | 87.70 ms |
| JSON parse | 89.40 ms |
| Search-index hydration | 2,616.60 ms |
| Exact-title query, 588 matches | 93.40 ms |
| Render 24 cards | 15.60 ms |

The compact response body was 33,464,781 bytes. The separately generated `data/search-index.json` artifact is 44,677,283 bytes because it is pretty-printed; it should not be confused with the compact response measured here. Chromium reported 167 MB heap after rendering, a 374 px grid, and no horizontal overflow in the 390 px document. This is one browser sample from a synthetic corpus, with no warm-up or repeated browser distribution. The local HTTP transfer has no TLS, edge proxy, compression, or internet path and is not production transfer latency.

The broad query dominates search time because it returns every synthetic show. This matches the earlier 2026-09-29 scale report's diagnosis, while the two reports' hosts and Node versions differ, so their times do not establish a regression.

The 250-page loop calls `createShowPageMarkup()` directly and projects to 370,188 ms if multiplied linearly across 25,000 pages. This is not a measured build or startup delay: [the production show route renders the requested page on demand](../../../backend/server.js). The sample omits route/service work, metadata and bootstrap injection, HTTP handling, and response transfer. A separate [on-demand route benchmark](show-route-benchmark-2026-12-02.md) measures loopback HTTP latency, body size, startup, and a brief concurrent burst; browser transfer/hydration and production-equivalent proxy behavior remain open.

The generated synthetic `shows.json` is 88.30 MB and the search index is 44.68 MB. Browser hydration and transfer were not measured in this run. The older 2026-09-29 scale report uses an Apple M2 host and a separate one-run sample; timing differences between hosts do not establish a regression.

## Follow-up

The runner accepts configurable warm-up and measured search iteration counts (`--search-warmup-iterations`, default 2; `--search-iterations`, default 5), excludes warm-ups, and reports per-query sample counts. The repeated warmed runs narrow the broad-query measurements, but three processes are not a production workload. The first repeated route baseline is recorded separately; use representative authored records and production-equivalent proxy/browser measurements before setting a route target. Profile the broad all-catalogue query without changing result order or evidence gates; any optimization needs ordered-result parity and browser transfer/hydration measurements under the real delivery path.
