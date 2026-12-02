const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const {
  computeCatalogueRevision,
  executeCase,
  validateCorpus,
} = require("./discovery-golden-benchmark");

const PROTOCOL_VERSION = "1.0.0";
const CANDIDATE_LIMIT = 5;
const IMPLEMENTATION_FILES = [
  "tools/lib/discovery-golden-benchmark.js",
  "shared/archive-search.js",
  "shared/archive-similarity.js",
  "shared/archive-entities.js",
  "shared/discovery/index.js",
  "shared/discovery/query.js",
  "shared/discovery/runtime.js",
  "shared/discovery/url-state.js",
];
const RESPONSE_KEYS = new Set([
  "judgmentId",
  "candidateSetId",
  "queryCaseId",
  "queryText",
  "surface",
  "candidateType",
  "candidateCode",
  "status",
  "grade",
  "confidence",
  "rationale",
  "judgedAt",
]);

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hmac(key, value) {
  return crypto.createHmac("sha256", key).update(value).digest("hex");
}

function asSafeText(value, maxLength = 1000) {
  const text = String(value ?? "").replace(/\s+/gu, " ").trim();
  if (Array.from(text).length <= maxLength) return text;
  return `${Array.from(text).slice(0, Math.max(0, maxLength - 1)).join("")}…`;
}

function asPublicList(value, limit = 4) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const raw of value) {
    const item = asSafeText(raw, 80);
    const key = item.toLocaleLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= limit) break;
  }
  return result;
}

function describeShowRuntime(length = {}) {
  const parts = [];
  const seasons = Number(length.seasons);
  const episodes = Number(length.episodes);
  const totalHours = Number(length.totalHours);
  if (Number.isFinite(seasons) && seasons > 0) parts.push(`${seasons} ${seasons === 1 ? "season" : "seasons"}`);
  if (Number.isFinite(episodes) && episodes > 0) parts.push(`${episodes} ${episodes === 1 ? "episode" : "episodes"}`);
  if (Number.isFinite(totalHours) && totalHours > 0) parts.push(`${totalHours} listed hours`);
  return parts.join(" · ");
}

function resolveLocalCover(siteRoot, show) {
  const raw = asSafeText(show?.cover || show?.image || "", 1000);
  if (!raw || /^[a-z][a-z0-9+.-]*:/iu.test(raw)) return null;
  const relative = raw.replace(/\\/gu, "/").replace(/^\/+/, "");
  if (relative.split("/").some((part) => part === ".." || part === ".")) return null;
  const root = path.resolve(siteRoot);
  const candidatePath = path.resolve(root, relative);
  const relativePath = path.relative(root, candidatePath);
  if (!relativePath || relativePath.startsWith(`..${path.sep}`) || relativePath === ".." || path.isAbsolute(relativePath)) return null;
  try {
    const realRoot = fs.realpathSync(root);
    const realPath = fs.realpathSync(candidatePath);
    const realRelative = path.relative(realRoot, realPath);
    if (realRelative.startsWith(`..${path.sep}`) || realRelative === ".." || path.isAbsolute(realRelative)) return null;
    const stat = fs.statSync(realPath);
    const extension = path.extname(realPath).toLowerCase();
    if (!stat.isFile() || ![".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"].includes(extension)) return null;
    return { absolutePath: realPath, relativePath: realRelative.split(path.sep).join("/"), extension };
  } catch (_error) {
    return null;
  }
}

function showDisplayRecord(show, coverAsset) {
  const details = [];
  const genres = asPublicList(show.genres);
  const tones = asPublicList(show.tones);
  const formats = asPublicList(show.formats);
  const runtime = describeShowRuntime(show.length);
  if (genres.length) details.push({ label: "Genres", values: genres });
  if (tones.length) details.push({ label: "Tone", values: tones });
  if (formats.length) details.push({ label: "Format", values: formats });
  if (show.completionStatus) details.push({ label: "Completion", values: [asSafeText(show.completionStatus, 60)] });
  if (show.releaseStatus) details.push({ label: "Release", values: [asSafeText(show.releaseStatus, 60)] });
  if (runtime) details.push({ label: "Length", values: [runtime] });
  return {
    candidateType: "show",
    title: asSafeText(show.title || "Untitled show", 240),
    description: asSafeText(show.description || show.summary || "", 320),
    details,
    ...(coverAsset ? { coverAsset } : {}),
  };
}

function collectionDisplayRecord(collection) {
  const details = [];
  const label = asSafeText(collection.label, 80);
  const commitment = asSafeText(collection.commitment, 80);
  if (label) details.push({ label: "Route", values: [label] });
  if (commitment) details.push({ label: "Commitment", values: [commitment] });
  return {
    candidateType: "collection",
    title: asSafeText(collection.title || "Untitled collection", 240),
    description: asSafeText(collection.description || "", 320),
    details,
    // Collection cover art is composed from member shows and would expose curated membership.
  };
}

function implementationFingerprints(siteRoot) {
  return Object.fromEntries(IMPLEMENTATION_FILES.map((relativePath) => {
    const bytes = fs.readFileSync(path.join(siteRoot, relativePath));
    return [relativePath, `sha256:${sha256(bytes)}`];
  }));
}

function validateReviewerCount(reviewers) {
  if (!Number.isSafeInteger(reviewers) || reviewers < 1 || reviewers > 30) {
    throw new TypeError("Reviewer count must be an integer between 1 and 30.");
  }
}

function shuffledCandidates(items, reviewerIndex, candidateSetId, key) {
  return [...items].sort((left, right) => {
    const leftHash = hmac(key, `order\0${reviewerIndex}\0${candidateSetId}\0${left.candidateCode}`);
    const rightHash = hmac(key, `order\0${reviewerIndex}\0${candidateSetId}\0${right.candidateCode}`);
    return leftHash.localeCompare(rightHash) || left.candidateCode.localeCompare(right.candidateCode);
  });
}

function buildBlindReviewBundle({
  siteRoot,
  corpus,
  corpusBytes,
  context,
  reviewers = 3,
  seed = crypto.randomBytes(32).toString("hex"),
  generatedAt = new Date().toISOString(),
} = {}) {
  validateReviewerCount(reviewers);
  if (!siteRoot || !corpus || !context) throw new TypeError("A site root, benchmark corpus, and benchmark context are required.");
  const seedText = String(seed || "");
  if (Buffer.byteLength(seedText) < 16) throw new TypeError("The private packet seed must contain at least 16 bytes.");
  const timestamp = new Date(generatedAt);
  if (!Number.isFinite(timestamp.getTime())) throw new TypeError("Packet generation requires a valid timestamp.");
  const generatedAtIso = timestamp.toISOString();
  const corpusErrors = validateCorpus(corpus, context);
  if (corpusErrors.length) throw new Error(`Invalid discovery benchmark corpus:\n- ${corpusErrors.join("\n- ")}`);

  const key = Buffer.from(seedText, "utf8");
  const revision = computeCatalogueRevision(siteRoot);
  const catalogueRevision = `sha256:${revision.fingerprint}`;
  const implementation = implementationFingerprints(siteRoot);
  const corpusFingerprint = `sha256:${sha256(corpusBytes || Buffer.from(JSON.stringify(corpus)))}`;
  const reviewerCodes = Array.from({ length: reviewers }, (_value, index) => `reviewer-${String(index + 1).padStart(2, "0")}`);
  const privateCases = [];
  const publicCases = reviewerCodes.map(() => []);
  const copiedAssets = new Map();

  for (const caseDefinition of corpus.cases) {
    if (!["show-search", "collections-search"].includes(caseDefinition.surface)) continue;
    const execution = executeCase(caseDefinition, context);
    const currentIds = execution.results.slice(0, CANDIDATE_LIMIT).map((record) => record.id);
    const discoveryIds = (caseDefinition.surface === "collections-search"
      ? execution.discovery.sections.collections.map((record) => record.id)
      : execution.discovery.candidateIds.filter((id) => context.showsById.has(id))).slice(0, CANDIDATE_LIMIT);
    const ids = [...new Set([...currentIds, ...discoveryIds])];
    const candidateType = caseDefinition.surface === "collections-search" ? "collection" : "show";
    const recordsById = candidateType === "collection" ? context.collectionsById : context.showsById;
    for (const id of ids) {
      if (!recordsById.has(id)) throw new Error(`Benchmark case ${caseDefinition.id} returned an unknown ${candidateType} candidate.`);
    }

    const setMaterial = JSON.stringify({
      caseId: caseDefinition.id,
      surface: caseDefinition.surface,
      query: caseDefinition.query,
      candidateType,
      catalogueRevision,
      corpusFingerprint,
      implementation,
      currentIds,
      discoveryIds,
    });
    const candidateSetId = `set-${hmac(key, `set\0${setMaterial}`).slice(0, 20)}`;
    const candidateCodeById = new Map(ids.map((id) => [id, `candidate-${hmac(key, `${candidateSetId}\0${candidateType}\0${id}`).slice(0, 20)}`]));
    const currentRanks = new Map(currentIds.map((id, index) => [id, index + 1]));
    const discoveryRanks = new Map(discoveryIds.map((id, index) => [id, index + 1]));
    const pool = ids.map((candidateId) => {
      const candidateCode = candidateCodeById.get(candidateId);
      let display;
      if (candidateType === "show") {
        const cover = resolveLocalCover(siteRoot, recordsById.get(candidateId));
        let coverAsset = "";
        if (cover) {
          const assetName = `cover-${hmac(key, `cover\0${candidateType}\0${candidateId}`).slice(0, 20)}${cover.extension}`;
          const bytes = fs.readFileSync(cover.absolutePath);
          coverAsset = assetName;
          if (!copiedAssets.has(assetName)) {
            copiedAssets.set(assetName, {
              sourcePath: cover.relativePath,
              bytes,
              sha256: `sha256:${sha256(bytes)}`,
            });
          }
        }
        display = showDisplayRecord(recordsById.get(candidateId), coverAsset);
      } else {
        display = collectionDisplayRecord(recordsById.get(candidateId));
      }
      return {
        candidateCode,
        ...display,
        currentV1Rank: currentRanks.get(candidateId) || null,
        discoveryV2Rank: discoveryRanks.get(candidateId) || null,
      };
    });
    const publicPool = pool.map(({ currentV1Rank, discoveryV2Rank, ...display }) => display);
    const privateCandidateMap = pool.map((item, index) => ({
      candidateCode: item.candidateCode,
      candidateId: ids[index],
      candidateType,
      currentV1Rank: item.currentV1Rank,
      discoveryV2Rank: item.discoveryV2Rank,
    }));
    privateCases.push({
      candidateSetId,
      queryCaseId: caseDefinition.id,
      queryText: caseDefinition.query,
      surface: caseDefinition.surface,
      candidateType,
      candidates: privateCandidateMap,
      rankings: {
        currentV1: currentIds.map((id, index) => ({ candidateId: id, candidateCode: candidateCodeById.get(id), rank: index + 1 })),
        discoveryV2: discoveryIds.map((id, index) => ({ candidateId: id, candidateCode: candidateCodeById.get(id), rank: index + 1 })),
      },
    });

    for (const [reviewerIndex, reviewerCode] of reviewerCodes.entries()) {
      publicCases[reviewerIndex].push({
        candidateSetId,
        queryCaseId: caseDefinition.id,
        queryText: caseDefinition.query,
        surface: caseDefinition.surface,
        candidates: shuffledCandidates(publicPool, reviewerIndex, candidateSetId, key),
      });
    }
  }

  const publicInstructions = {
    gradeScale: [
      { grade: 3, meaning: "Strong fit; I would confidently recommend this for the request." },
      { grade: 2, meaning: "Good fit; it satisfies the request and is reasonable to recommend." },
      { grade: 1, meaning: "Partial fit; there is a useful connection, with a material mismatch." },
      { grade: 0, meaning: "Not a fit, unsupported by these details, or fails a stated hard constraint." },
    ],
    confidenceScale: [
      { confidence: 1, meaning: "Low confidence" },
      { confidence: 2, meaning: "Moderate confidence" },
      { confidence: 3, meaning: "High confidence" },
    ],
    privacy: "Use a study-only reviewer code. Do not include names, email addresses, account IDs, or contact details.",
    judgment: "Judge each candidate for the exact query shown. An explicit hard constraint is a gate. Choose unable-to-judge when these public details do not support a fair decision, and explain why.",
  };
  const reviewerPackets = reviewerCodes.map((reviewerCode, index) => ({
    schemaVersion: 1,
    protocolVersion: PROTOCOL_VERSION,
    packetType: "blind-discovery-relevance-review",
    generatedAt: generatedAtIso,
    catalogueRevision,
    corpusVersion: corpus.corpusVersion,
    reviewerCode,
    instructions: publicInstructions,
    cases: publicCases[index],
  }));
  const evaluationManifest = {
    manifestVersion: 1,
    protocolVersion: PROTOCOL_VERSION,
    generatedAt: generatedAtIso,
    nodeVersion: process.version,
    privateSeed: seedText,
    catalogueRevision,
    catalogueFingerprint: revision.fingerprint,
    catalogueFileCount: revision.fileCount,
    corpusVersion: corpus.corpusVersion,
    corpusFingerprint,
    implementationFingerprints: implementation,
    reviewers: reviewerCodes,
    candidateLimitPerSystem: CANDIDATE_LIMIT,
    systems: ["current-v1", "discovery-v2"],
    cases: privateCases,
    assets: Object.fromEntries([...copiedAssets].map(([assetName, asset]) => [assetName, {
      sourcePath: asset.sourcePath,
      sha256: asset.sha256,
    }])),
  };
  return { reviewerPackets, evaluationManifest, copiedAssets };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/gu, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function renderCandidateDetails(details = []) {
  if (!details.length) return "";
  return `<dl class="details">${details.map((item) => `<div><dt>${escapeHtml(item.label)}</dt><dd>${item.values.map(escapeHtml).join(" · ")}</dd></div>`).join("")}</dl>`;
}

function renderCandidate(candidate, caseIndex, itemIndex) {
  const gradeName = `grade-${caseIndex}-${itemIndex}`;
  const statusName = `status-${caseIndex}-${itemIndex}`;
  const cover = candidate.coverAsset
    ? `<img class="cover" src="../assets/${escapeHtml(candidate.coverAsset)}" alt="Cover art for ${escapeHtml(candidate.title)}">`
    : `<div class="cover-placeholder" aria-label="Cover art unavailable">${candidate.candidateType === "collection" ? "Collection" : "Cover unavailable"}</div>`;
  return `<article class="candidate" data-candidate-code="${escapeHtml(candidate.candidateCode)}" data-candidate-type="${escapeHtml(candidate.candidateType)}">
    <div class="candidate-top">${cover}<div class="candidate-copy"><p class="kind">${candidate.candidateType === "collection" ? "Collection" : "Show"}</p><h3>${escapeHtml(candidate.title)}</h3>${candidate.description ? `<p>${escapeHtml(candidate.description)}</p>` : ""}${renderCandidateDetails(candidate.details)}</div></div>
    <fieldset class="status-field"><legend>Review status</legend><label><input required type="radio" name="${statusName}" value="judged"> I can judge this candidate</label><label><input type="radio" name="${statusName}" value="unable-to-judge"> Unable to judge fairly</label></fieldset>
    <fieldset class="grade-field"><legend>Relevance grade</legend>${[3, 2, 1, 0].map((grade) => `<label><input type="radio" name="${gradeName}" value="${grade}"> ${grade}</label>`).join("")}</fieldset>
    <label class="confidence-label">Confidence<select required data-confidence><option value="">Choose confidence</option><option value="1">1 · Low</option><option value="2">2 · Moderate</option><option value="3">3 · High</option></select></label>
    <label class="rationale-label">Evidence for your judgment<textarea required minlength="10" maxlength="1000" data-rationale></textarea></label>
  </article>`;
}

function renderReviewerHtml(packet) {
  const cases = packet.cases.map((caseEntry, caseIndex) => `<section class="query" data-candidate-set-id="${escapeHtml(caseEntry.candidateSetId)}" data-query-case-id="${escapeHtml(caseEntry.queryCaseId)}" data-query-text="${escapeHtml(caseEntry.queryText)}" data-surface="${escapeHtml(caseEntry.surface)}">
    <header><p class="eyebrow">Query ${caseIndex + 1} of ${packet.cases.length}</p><h2>${escapeHtml(caseEntry.queryText)}</h2><p class="case-id">Reference ${escapeHtml(caseEntry.queryCaseId)}</p></header>
    ${caseEntry.candidates.length ? `<div class="candidate-grid">${caseEntry.candidates.map((candidate, itemIndex) => renderCandidate(candidate, caseIndex, itemIndex)).join("")}</div>` : `<p class="empty">No candidates were available for item-level review in this snapshot.</p>`}
  </section>`).join("");
  const gradeDescription = packet.instructions.gradeScale.map((item) => `<li><strong>${item.grade}</strong> — ${escapeHtml(item.meaning)}</li>`).join("");
  return `<!doctype html>
<html lang="en" data-reviewer-code="${escapeHtml(packet.reviewerCode)}" data-catalogue-revision="${escapeHtml(packet.catalogueRevision)}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Discovery relevance review</title>
<style>
:root{color-scheme:dark;--bg:#111214;--panel:#1a1b1e;--line:#393b3f;--text:#f2f1ee;--muted:#b9b9b6;--accent:#e27b4f;--focus:#f2a178}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}main{max-width:1180px;margin:0 auto;padding:24px}h1,h2,h3,p{margin-top:0}h1{font-size:clamp(1.7rem,4vw,2.4rem)}h2{font-size:1.35rem;margin-bottom:.3rem}h3{font-size:1.15rem;margin-bottom:.5rem}.intro,.query,.candidate,.scale{border:1px solid var(--line);border-radius:12px;background:var(--panel)}.intro,.scale{padding:18px;margin-bottom:18px}.query{padding:18px;margin:18px 0}.query header{margin-bottom:14px}.eyebrow,.kind,.case-id{color:var(--muted);font-size:.84rem}.case-id{margin-bottom:0}.candidate-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:14px}.candidate{padding:14px}.candidate-top{display:grid;grid-template-columns:92px 1fr;gap:14px;align-items:start}.cover,.cover-placeholder{width:92px;aspect-ratio:1;border-radius:8px;object-fit:cover;background:#292a2d}.cover-placeholder{display:grid;place-items:center;padding:8px;color:var(--muted);font-size:.8rem;text-align:center}.candidate-copy>p{color:#deddd9}.kind{margin-bottom:.2rem;text-transform:uppercase;letter-spacing:.08em}.details{margin:.5rem 0 0}.details div{display:grid;grid-template-columns:80px 1fr;gap:8px;margin:.2rem 0;font-size:.86rem}.details dt{color:var(--muted)}.details dd{margin:0}.status-field,.grade-field{border:0;padding:0;margin:16px 0 10px}.status-field legend,.grade-field legend{font-weight:650;margin-bottom:5px}.status-field label{display:inline-flex;gap:7px;align-items:center;margin:0 12px 4px 0}.grade-field label{display:inline-flex;gap:5px;align-items:center;margin-right:18px}input,select,textarea,button{font:inherit}input[type=radio]{accent-color:var(--accent)}select,textarea{width:100%;margin-top:4px;padding:8px;background:#101113;color:var(--text);border:1px solid var(--line);border-radius:6px}.confidence-label,.rationale-label{display:block;font-weight:600;margin-top:12px}.rationale-label textarea{min-height:84px;resize:vertical;font-weight:400}.download{position:sticky;bottom:12px;display:flex;justify-content:center;padding:14px 0 0}.download button{border:0;border-radius:8px;background:var(--accent);color:#17120f;font-weight:700;padding:11px 18px;cursor:pointer}.download button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid var(--focus);outline-offset:2px}.error{color:#ffd2c6}.empty{color:var(--muted)}ul{padding-left:1.3rem}.scale li{margin:.3rem 0}@media(max-width:520px){main{padding:14px}.candidate-top{grid-template-columns:72px 1fr;gap:10px}.cover,.cover-placeholder{width:72px}.status-field label{display:flex}}
</style></head>
<body><main><section class="intro"><p class="eyebrow">Blind review · ${escapeHtml(packet.reviewerCode)}</p><h1>Discovery relevance review</h1><p>${escapeHtml(packet.instructions.judgment)}</p><p>${escapeHtml(packet.instructions.privacy)}</p><label for="reviewer-type"><strong>Reviewer perspective</strong></label><select id="reviewer-type" required><option value="">Choose one</option><option value="listener">Listener</option><option value="editorial">Editorial</option></select></section>
<section class="scale"><h2>Relevance scale</h2><ul>${gradeDescription}</ul><p>Confidence is recorded separately from relevance. Collection member artwork is omitted to avoid exposing curated membership.</p></section>
<p id="error" class="error" role="alert" aria-live="assertive"></p><form id="review-form">${cases}<div class="download"><button type="submit">Download completed judgments</button></div></form></main>
<script>
(() => {
  const form=document.getElementById("review-form");
  const error=document.getElementById("error");
  const byName=(root,name)=>root.querySelector('input[name="'+CSS.escape(name)+'"]:checked');
  form.addEventListener("submit",(event)=>{
    event.preventDefault();error.textContent="";
    const reviewerType=document.getElementById("reviewer-type").value;
    if(!["listener","editorial"].includes(reviewerType)){error.textContent="Choose a reviewer perspective before exporting.";return;}
    const judgments=[];
    for(const query of form.querySelectorAll(".query")){
      for(const [index,candidate] of [...query.querySelectorAll(".candidate")].entries()){
        const card=query.querySelectorAll(".candidate")[index];
        const caseIndex=[...form.querySelectorAll(".query")].indexOf(query);
        const itemIndex=[...query.querySelectorAll(".candidate")].indexOf(card);
        const status=byName(card,"status-"+caseIndex+"-"+itemIndex)?.value;
        const grade=byName(card,"grade-"+caseIndex+"-"+itemIndex)?.value;
        const confidence=card.querySelector("[data-confidence]").value;
        const rationale=card.querySelector("[data-rationale]").value.trim();
        if(!status){error.textContent="Choose a review status for every candidate.";card.scrollIntoView({behavior:"smooth",block:"center"});return;}
        if(status==="judged"&&!grade){error.textContent="Choose a relevance grade for every judged candidate.";card.scrollIntoView({behavior:"smooth",block:"center"});return;}
        if(!confidence||rationale.length<10){error.textContent="Add confidence and an evidence-based rationale of at least 10 characters for every candidate.";card.scrollIntoView({behavior:"smooth",block:"center"});return;}
        const now=new Date().toISOString();
        const judgmentId="judgment-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,10);
        judgments.push({judgmentId,candidateSetId:query.dataset.candidateSetId,queryCaseId:query.dataset.queryCaseId,queryText:query.dataset.queryText,surface:query.dataset.surface,candidateType:card.dataset.candidateType,candidateCode:card.dataset.candidateCode,status,grade:status==="judged"?Number(grade):null,confidence:Number(confidence),rationale,judgedAt:now});
      }
    }
    const response={schemaVersion:1,protocolVersion:"${PROTOCOL_VERSION}",catalogueRevision:document.documentElement.dataset.catalogueRevision,reviewerCode:document.documentElement.dataset.reviewerCode,reviewerType,judgments};
    const blob=new Blob([JSON.stringify(response,null,2)+"\\n"],{type:"application/json"});
    const url=URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download="discovery-relevance-"+response.reviewerCode+"-responses.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
})();
</script></body></html>`;
}

function resolveReviewResponses(response, manifest) {
  if (!response || typeof response !== "object" || Array.isArray(response)) throw new TypeError("Response must be a JSON object.");
  if (!manifest || manifest.manifestVersion !== 1 || manifest.protocolVersion !== PROTOCOL_VERSION) throw new TypeError("Unsupported private evaluation manifest.");
  if (response.schemaVersion !== 1 || response.protocolVersion !== PROTOCOL_VERSION) throw new TypeError("Unsupported review response version.");
  if (response.catalogueRevision !== manifest.catalogueRevision) throw new Error("Review response catalogue revision does not match the private manifest.");
  if (!manifest.reviewers.includes(response.reviewerCode)) throw new Error("Review response reviewer code is not assigned in this manifest.");
  if (!["listener", "editorial"].includes(response.reviewerType)) throw new TypeError("Review response reviewer type must be listener or editorial.");
  const responseKeys = new Set(["schemaVersion", "protocolVersion", "catalogueRevision", "reviewerCode", "reviewerType", "judgments"]);
  if (Object.keys(response).some((key) => !responseKeys.has(key))) throw new Error("Review response contains an unsupported top-level field.");
  if (!Array.isArray(response.judgments)) throw new TypeError("Review response judgments must be an array.");

  const casesBySet = new Map(manifest.cases.map((caseEntry) => [caseEntry.candidateSetId, caseEntry]));
  const candidatesByCode = new Map();
  const expected = new Set();
  for (const caseEntry of manifest.cases) {
    for (const candidate of caseEntry.candidates) {
      const key = `${caseEntry.candidateSetId}\0${candidate.candidateCode}`;
      if (candidatesByCode.has(key)) throw new Error("Private manifest contains a duplicate candidate mapping.");
      candidatesByCode.set(key, { caseEntry, candidate });
      expected.add(key);
    }
  }
  const seen = new Set();
  const judgmentIds = new Set();
  const judgments = response.judgments.map((judgment) => {
    if (!judgment || typeof judgment !== "object" || Array.isArray(judgment)) throw new TypeError("Each judgment must be a JSON object.");
    if (Object.keys(judgment).some((key) => !RESPONSE_KEYS.has(key))) throw new Error("Review response contains an unsupported field.");
    if ([...RESPONSE_KEYS].some((key) => !Object.hasOwn(judgment, key))) throw new Error("Review response judgment is missing a required field.");
    const key = `${judgment.candidateSetId}\0${judgment.candidateCode}`;
    const match = candidatesByCode.get(key);
    if (!match) throw new Error("Review response includes a candidate code that is not in the private manifest.");
    if (seen.has(key)) throw new Error("Review response includes the same candidate more than once.");
    seen.add(key);
    const { caseEntry, candidate } = match;
    if (judgment.queryCaseId !== caseEntry.queryCaseId
      || judgment.queryText !== caseEntry.queryText
      || judgment.surface !== caseEntry.surface
      || judgment.candidateType !== candidate.candidateType) {
      throw new Error("Review response query or candidate metadata does not match the private manifest.");
    }
    if (typeof judgment.judgmentId !== "string" || !/^[a-z0-9][a-z0-9-]{7,63}$/u.test(judgment.judgmentId) || judgmentIds.has(judgment.judgmentId)) {
      throw new TypeError("Judgment IDs must be unique opaque lowercase identifiers.");
    }
    judgmentIds.add(judgment.judgmentId);
    const validGrade = Number.isInteger(judgment.grade) && judgment.grade >= 0 && judgment.grade <= 3;
    if (judgment.status === "judged" ? !validGrade : judgment.status !== "unable-to-judge" || judgment.grade !== null) {
      throw new TypeError("Judged responses require a grade from 0 to 3; unable-to-judge responses require a null grade.");
    }
    if (!Number.isInteger(judgment.confidence) || judgment.confidence < 1 || judgment.confidence > 3) throw new TypeError("Confidence must be an integer from 1 to 3.");
    if (typeof judgment.rationale !== "string" || judgment.rationale.trim().length < 10 || judgment.rationale.length > 1000) throw new TypeError("Rationale must contain between 10 and 1000 characters.");
    const judgedAt = new Date(judgment.judgedAt);
    if (typeof judgment.judgedAt !== "string" || !Number.isFinite(judgedAt.getTime())) throw new TypeError("Judged-at timestamps must be valid date-time strings.");
    const { candidateCode, ...canonical } = judgment;
    return {
      ...canonical,
      candidateId: candidate.candidateId,
      reviewerType: response.reviewerType,
      reviewerCode: response.reviewerCode,
    };
  });
  if (seen.size !== expected.size || [...expected].some((key) => !seen.has(key))) throw new Error("Review response must include exactly one judgment for every assigned candidate.");
  return {
    schemaVersion: 1,
    protocolVersion: PROTOCOL_VERSION,
    catalogueRevision: manifest.catalogueRevision,
    judgments,
  };
}

function isWithinDirectory(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function assertExternalOutputPath(outputPath, siteRoot, label = "Output") {
  const output = path.resolve(outputPath);
  const repositoryRoot = fs.realpathSync(siteRoot);
  const parent = path.dirname(output);
  const filesystemRoot = path.parse(parent).root;
  const parentParts = parent.slice(filesystemRoot.length).split(path.sep).filter(Boolean);
  let existingParent = filesystemRoot;
  let missingParentParts = [];

  for (let index = 0; index < parentParts.length; index += 1) {
    const candidate = path.join(existingParent, parentParts[index]);
    let stat;
    try {
      stat = fs.lstatSync(candidate);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      missingParentParts = parentParts.slice(index);
      break;
    }
    if (stat.isSymbolicLink()) throw new Error(`${label} path cannot traverse a symlinked parent directory.`);
    if (!stat.isDirectory()) throw new Error(`${label} parent path contains a non-directory component.`);
    existingParent = candidate;
  }

  const canonicalParent = path.resolve(fs.realpathSync(existingParent), ...missingParentParts);
  const canonicalOutput = path.join(canonicalParent, path.basename(output));
  if (canonicalOutput === repositoryRoot || isWithinDirectory(repositoryRoot, canonicalOutput)) {
    throw new Error(`${label} must be written outside the repository.`);
  }

  try {
    if (fs.lstatSync(output).isSymbolicLink()) throw new Error(`${label} path cannot be a symlink.`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return output;
}

function ensureExternalOutputParent(outputPath, siteRoot, label) {
  const output = assertExternalOutputPath(outputPath, siteRoot, label);
  const parent = path.dirname(output);
  const filesystemRoot = path.parse(parent).root;
  const parentParts = parent.slice(filesystemRoot.length).split(path.sep).filter(Boolean);
  let current = filesystemRoot;
  const currentUid = typeof process.getuid === "function" ? process.getuid() : null;
  if (currentUid === null) {
    throw new Error(`${label} output requires POSIX UID support to verify private directory ownership.`);
  }
  const isTrustedOwner = (stat) => stat.uid === 0 || stat.uid === currentUid;

  for (const part of parentParts) {
    const candidate = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(candidate);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const currentStat = fs.lstatSync(current);
      if (!isTrustedOwner(currentStat)) {
        throw new Error(`${label} parent is not controlled by the current user or root.`);
      }
      const otherWriteBits = currentStat.mode & 0o022;
      const stickyBit = currentStat.mode & 0o1000;
      if (otherWriteBits && !stickyBit) {
        throw new Error(`${label} parent is writable by other users without sticky-directory protection.`);
      }
      try {
        fs.mkdirSync(candidate, { mode: 0o700 });
      } catch (mkdirError) {
        if (mkdirError.code !== "EEXIST") throw mkdirError;
      }
      stat = fs.lstatSync(candidate);
    }
    if (stat.isSymbolicLink()) throw new Error(`${label} path cannot traverse a symlinked parent directory.`);
    if (!stat.isDirectory()) throw new Error(`${label} parent path contains a non-directory component.`);
    if (!isTrustedOwner(stat)) throw new Error(`${label} parent is not controlled by the current user or root.`);
    const otherWriteBits = stat.mode & 0o022;
    const stickyBit = stat.mode & 0o1000;
    if (otherWriteBits && !stickyBit) {
      throw new Error(`${label} parent is writable by other users without sticky-directory protection.`);
    }
    current = candidate;
  }

  return assertExternalOutputPath(output, siteRoot, label);
}

function writeBlindReviewBundle(outputDirectory, bundle, siteRoot) {
  const output = ensureExternalOutputParent(outputDirectory, siteRoot, "Blind review materials");
  if (!isWithinDirectory(path.dirname(output), output)) throw new Error("Output directory must have a parent directory.");
  if (fs.existsSync(output)) throw new Error("Output directory already exists; choose a new path to avoid overwriting review materials.");
  const parent = path.dirname(output);
  const staging = fs.mkdtempSync(path.join(parent, `.${path.basename(output)}.tmp-`));
  try {
    fs.chmodSync(staging, 0o700);
    fs.mkdirSync(path.join(staging, "reviewers"), { mode: 0o755 });
    fs.mkdirSync(path.join(staging, "assets"), { mode: 0o755 });
    fs.mkdirSync(path.join(staging, "private"), { mode: 0o700 });
    for (const [assetName, asset] of bundle.copiedAssets) {
      fs.writeFileSync(path.join(staging, "assets", assetName), asset.bytes, { mode: 0o644, flag: "wx" });
    }
    for (const packet of bundle.reviewerPackets) {
      const html = renderReviewerHtml(packet);
      fs.writeFileSync(path.join(staging, "reviewers", `${packet.reviewerCode}.html`), html, { mode: 0o644, flag: "wx" });
      fs.writeFileSync(path.join(staging, "reviewers", `${packet.reviewerCode}.json`), `${JSON.stringify(packet, null, 2)}\n`, { mode: 0o644, flag: "wx" });
    }
    fs.writeFileSync(
      path.join(staging, "private", "evaluation-manifest.json"),
      `${JSON.stringify(bundle.evaluationManifest, null, 2)}\n`,
      { mode: 0o600, flag: "wx" },
    );
    fs.writeFileSync(
      path.join(staging, "SHARING.txt"),
      "Share a single reviewers/reviewer-NN.html or .json packet plus the assets/ directory. Never share private/evaluation-manifest.json; it contains the private seed, candidate IDs, and retrieval ranks. No reviewers were contacted by this tool.\n",
      { mode: 0o600, flag: "wx" },
    );
    fs.renameSync(staging, output);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  return output;
}

function writeResolvedJudgments(outputPath, judgments, siteRoot = path.resolve(__dirname, "../..")) {
  const output = ensureExternalOutputParent(outputPath, siteRoot, "Resolved judgments");
  if (fs.existsSync(output)) throw new Error("Output file already exists; choose a new path to avoid overwriting locked judgments.");
  fs.writeFileSync(output, `${JSON.stringify(judgments, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  return output;
}

module.exports = {
  IMPLEMENTATION_FILES,
  PROTOCOL_VERSION,
  assertExternalOutputPath,
  buildBlindReviewBundle,
  renderReviewerHtml,
  resolveReviewResponses,
  writeBlindReviewBundle,
  writeResolvedJudgments,
};
