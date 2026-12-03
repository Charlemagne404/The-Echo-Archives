# Discovery relevance annotation protocol v1

## Purpose and evidence boundary

The current golden-query benchmark checks retrieval contracts: identity, supported constraints, exclusions, evidence, and truthful unresolved states. It does not show whether Discovery 2.0 rankings are useful to listeners. Its existing rationales are author-written contract explanations, not independent relevance labels.

Authored collections can be used as an **editorial proxy** for the exact curated route they represent. They do not establish listener preference, and a show omitted from a collection is not thereby irrelevant. Keep editorial and listener judgments in separate reports.

Do not derive labels from production search logs, ratings, review counts, or the current algorithm's score. Do not populate the schema with assumed judgments. A qualified human review is required before reporting ranking-quality metrics.

## Annotation unit

An annotation is one reviewer’s judgment of one candidate for one exact benchmark case and frozen candidate set. Preserve the case ID and query text from the corpus. Record the catalogue revision and candidate-set ID so results can be reproduced. A candidate may be a show or a collection, but evaluate those surfaces separately.

For each query, freeze the eligible candidate pool and the algorithm’s ordered results at one catalogue revision. Keep the candidate IDs and their original rank in an evaluation manifest that is not shown to annotators. Present a randomized candidate order with title, cover, and only the concise public details needed to judge fit. Hide rank, score, algorithm reasons, archive/community ratings, and editorial collection membership during listener review.

Use the query as written and judge whether each candidate is a useful answer to that request. Explicit hard constraints are gates: a candidate that fails one receives grade 0 even if it is otherwise interesting. For similarity requests, judge the candidate as a plausible next listen relative to the seed and modifiers; shared genre or a shared entity alone is not enough. Allow `unable-to-judge` when the available public details do not support a fair decision, and record why.

## Preparing and resolving packets

`npm run prepare:discovery-relevance -- --output-dir /tmp/echo-discovery-review --reviewers 3`
creates offline HTML and JSON packets from the union of the current v1 top five
and Discovery v2 top five for each public benchmark query. Candidate order is
randomized separately per reviewer. Public packets use opaque candidate codes
and omit candidate IDs, ranks, scores, algorithm explanations, ratings, and
curated collection membership. Show covers are copied under opaque filenames;
collection member artwork is omitted. The packet builder uses only local
catalogue files and does not contact reviewers or create judgments.

The output's `private/evaluation-manifest.json` contains the seed, real
candidate IDs, ranks, and catalogue, corpus, and implementation fingerprints.
It is written with owner-only permissions and must not be shared. Share only a
single reviewer HTML/JSON packet plus the `assets/` directory. A reviewer
downloads a response using the separate
[`relevance-review-responses.v1.schema.json`](relevance-review-responses.v1.schema.json)
format, which contains candidate codes but no IDs or ranks.
The packet and resolver writers require a POSIX runtime with UID-aware directory
ownership checks; they fail closed when that support is unavailable.

After judgments are locked, resolve one response with the private manifest:

```sh
npm run resolve:discovery-relevance -- \
  --manifest /tmp/echo-discovery-review/private/evaluation-manifest.json \
  --responses /path/to/locked-reviewer-response.json \
  --output /tmp/echo-discovery-review/resolved-reviewer-01.json
```

The resolver requires exactly one judgment for every assigned candidate and
checks the query, surface, candidate type, catalogue revision, and opaque code
against the private manifest. Its canonical output contains candidate IDs and
is also written with owner-only permissions. Do not combine listener and
editorial reviewer types.

## Rating scale

| Grade | Meaning |
| ---: | --- |
| 3 | Strong fit; a reviewer would confidently recommend it for this request. |
| 2 | Good fit; it satisfies the request and is a reasonable recommendation. |
| 1 | Partial fit; there is a useful connection, but a material mismatch remains. |
| 0 | Not a fit, unsupported by available evidence, or fails an explicit hard constraint. |

Each rating needs a short evidence-based rationale. Do not ask reviewers to infer facts missing from the candidate summary. Track reviewer confidence separately from relevance grade.

## Review and reporting

- Use at least three independent judgments per query/candidate pair where practical. Randomize item order per reviewer and do not reveal the retrieval rank until annotation is locked.
- Assign a study-only reviewer code. Do not store names, email addresses, account IDs, or contact details in the benchmark.
- Keep `listener` and `editorial` reviewer types separate. Never merge them into one score or describe an editorial proxy as listener preference.
- Resolve disagreements through a recorded adjudication step while preserving the original ratings. Do not silently overwrite an individual judgment.
- Report coverage, agreement, and graded ranking measures such as nDCG@5 separately by query family and reviewer type. Keep hard-constraint violation checks as an independent gate. Do not publish a single composite that can hide a constraint failure.
- Version every candidate-set manifest with the query corpus version, catalogue fingerprint, retrieval implementation revision, and generation timestamp. Re-annotate when a material catalogue or query change invalidates the snapshot.

## Record format

`relevance-judgments.v1.schema.json` defines an individual canonical judgment record. It intentionally excludes rank, score, and model explanation fields. The response schema uses opaque candidate codes; resolve codes to IDs with the private frozen manifest only after judgments are locked. No judgment corpus is included yet; collecting qualified blind reviews is still required.
