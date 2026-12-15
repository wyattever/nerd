# N.E.R.D. Decision Log

Present-tense record of SETTLED decisions and their rationale. Update only when the underlying decision changes.

---

## Architecture & Scope

### 1. OUTPUT FORMAT — HTML only, DOCX removed.
- **Decision:** The app generates WordPress-compatible HTML (mirroring `wp-block` classes). DOCX generation and the `lxml` dependency are removed entirely.
- **Rationale:** Legacy `altChunk` DOCX was an XSS vector and non-portable. Product focus is now 100% on the WordPress-native workflow.
- **Status:** SETTLED/VERIFIED.

### 2. MOBILE — Completely out of scope.
- **Decision:** N.E.R.D. is a desktop-only research tool.
- **Rationale:** Explicit product constraint to simplify transport (SSE) and auth (Firebase) logic.
- **Status:** SETTLED.

### 3. WCAG COMPLIANCE — Mandatory streaming UI features.
- **Decision:** Streaming status changes must be announced via ARIA live regions; errors via `role="alert"`.
- **Rationale:** Ensure research progress is accessible to screen readers.
- **Status:** SETTLED/VERIFIED. Applied in `ResearchForm.tsx` and recently audited via `axe-core/playwright`.

---

## SSE / Auth (Cross-Origin)

### 4. SSE TRANSPORT — Fetch-based with Bearer token.
- **Decision:** SSE consumed via `@microsoft/fetch-event-source` sending `Authorization: Bearer <ID token>`.
- **Rationale:** Bypasses cookie-blocking on `run.app` domains. Handles 1-hour token expiry via `onopen` refresh logic.
- **Status:** SETTLED/VERIFIED.

### 5. BACKEND SSE — Standard streaming headers.
- **Decision:** Endpoint yields `text/event-stream` with `Cache-Control: no-cache` and `X-Accel-Buffering: no`.
- **Status:** SETTLED/VERIFIED. Implemented in `api/main.py` and `api/job_store.py`.

---

## Local Development & Testing

### 6. LOCAL AUTH BYPASS — Env-gated.
- **Decision:** Local dev bypasses login via `NEXT_PUBLIC_DISABLE_AUTH=true` in `middleware.ts`.
- **CRITICAL:** Must never reach production.
- **Status:** SETTLED.

### 7. LOCAL MODE — GCP dependency stubbing.
- **Decision:** `LOCAL_MODE=true` stubs Cloud Tasks (uses `BackgroundTasks`) and Firestore (uses in-memory dict).
- **Status:** SETTLED/VERIFIED. Implemented in `api/job_store.py`.

### 8. MULTI-LAYER TESTING — Unit to E2E.
- **Decision:** Mandatory 4-layer testing (Unit, Integration, Integrity, E2E) using `pytest` and `playwright`.
- **Rationale:** Ensures architectural integrity and regression safety during the stack migration.
- **Status:** SETTLED/VERIFIED. Documented in `docs/TESTING.md`.

---

## Data Management

### 9. PROJECT RENAME — `edtech-agent` to `nerd`.
- **Decision:** Renamed working directory and remote sync targets from `edtech-agent` to `nerd`.
- **Rationale:** Aligns codebase with the tool's core identity.
- **Status:** SETTLED/VERIFIED.

### 10. DATA REMEDIATION — Proxy URL Resolution.
- **Decision:** All `grounding-api-redirect` URLs must be resolved to canonical destinations before artifact storage.
- **Rationale:** Google Search proxy tokens are short-lived and fragile.
- **Status:** SETTLED/VERIFIED. Batch processor refactored to handle async resolution.

---

## Cloud Deployment

### 11. FRONTEND BUILD — Build-time env inlining.
- **Decision:** `NEXT_PUBLIC_API_BASE_URL` must be passed as a Docker `--build-arg`.
- **Status:** SETTLED/VERIFIED.

### 12. WORKER — OIDC Auth & Retry Suppression.
- **Decision:** Worker is private and invoked via OIDC. Returns `200 OK` on research failure to prevent expensive Cloud Tasks retries.
- **Status:** SETTLED/VERIFIED.

---

## WordPress Publishing (ACF)

### 13. PUBLISHING SURFACE — ACF fields, not HTML.
- **Decision:** NCADEMI product pages are template-rendered (PHP `single-product.php`) from ACF fields.
- **Status:** SETTLED/VERIFIED.

### 14. HTML GENERATOR — Preview-only, not a publishing artifact.
- **Decision:** `nerd_core/generators.py` HTML output is retained solely as a researcher preview.
- **Status:** SETTLED.

### 15. ACR DATA — Separate post type + manual field entry.
- **Decision:** ACRs are a distinct ACF post type (`acr`) linked back to products via `acr_related_product`.
- **Status:** SETTLED.

### 16. RESCRAPE — Not warranted; fix parser instead.
- **Decision:** Do not rescrape products to improve fidelity. Fix the parser instead.
- **Status:** SETTLED.

---

## Cloud Deployment (continued)

### 17. HEALTH CHECK — `/healthz` is edge-intercepted; check repointed.
- **Decision:** Do not rely on `/healthz` for post-deploy verification. Repointed to `curl ${API_URL}/admin/candidates`.
- **Status:** SETTLED/VERIFIED.

### 18. AI INSIGHTS — Feature deprecated and removed.
- **Decision:** The AI Insights feature is deprecated. The `ENABLE_AI_INSIGHTS` environment variable has been removed from all deployment configs, Dockerfiles, and test configs (2026-07-08). The `ai_insights` data field remains in the schema/frontend as inert dead weight (not currently removed) but is no longer synthesized or gated by any flag.
- **Status:** SETTLED/VERIFIED.

### 19. HTML_OVERRIDE / LAST_UPDATED_AT — Backend support is core infrastructure.
- **Decision:** `html_override` and `last_updated_at` are core backend infrastructure on `main`.
- **Status:** SETTLED.

### 20. PER-SECTION HTML OVERRIDE EDITOR — Shipped.
- **Decision:** The product listing is split into five independently overridable sections, each with its own optional HTML override.
- **Status:** SETTLED/VERIFIED.

### 21. PREVIEW/COPY-HTML MARKUP PARITY — `ncademiPreview.ts` ported.
- **Decision:** Frontend preview functions rewritten to match `generators.py` and theme markup structurally.
- **Status:** SETTLED/VERIFIED.

### 22. RESOURCELINK SCHEMA DRIFT — Confidence and justification added.
- **Decision:** Added `confidence` and `justification` to `schemas.ResourceLink`.
- **Status:** SETTLED/VERIFIED.

### 23. VALIDATION_JOBS ARCHITECTURE — Pin --max-instances 1 on nerd-api.
- **Decision:** `validation_jobs` remains in-memory; `nerd-api` pinned to `--max-instances 1` to prevent state loss.
- **Status:** SETTLED.

### 24. HTML_OVERRIDE SANITIZATION — Frontend DOMPurify only.
- **Decision:** `dangerouslySetInnerHTML` guarded by frontend `DOMPurify`.
- **Status:** SETTLED.

### 25. LINK VALIDATION UI — Deprecated; removed.
- **Decision:** Removed "Validate Links" button and logic from frontend.
- **Status:** SETTLED/VERIFIED.

### 26. DOCKER BUILD — Virtualenv removed.
- **Decision:** Removed `python -m venv` and `ENV VIRTUAL_ENV` steps from `Dockerfile.api`.
- **Rationale:** Containers provide native filesystem isolation; an internal `venv` was redundant and caused build failures due to missing dependencies.
- **Status:** SETTLED/VERIFIED.

### 27. PRODUCTION GUARDRAILS — LOCAL_MODE and NEXT_PUBLIC_DISABLE_AUTH must never reach deployed environments.
- **Decision:** Never set `LOCAL_MODE=true` or `NEXT_PUBLIC_DISABLE_AUTH=true` in any Dockerfile, cloudbuild.yaml, or deploy configuration. These bypass Firebase auth entirely and route research jobs in-process instead of through Cloud Tasks/nerd-worker.
- **Rationale:** `LOCAL_MODE=true` was found live on production `nerd-api` on 2026-07-08, fully bypassing auth on every endpoint (confirmed via unauthenticated curl returning 200 instead of 401). Fixed via `--update-env-vars` removal and atomic traffic promotion to a verified revision. Root cause: believed to have been set during an attempt to get a local Google Cloud Code/emulator workflow running, then not reverted before a subsequent deploy.
- **Status:** SETTLED/VERIFIED (production confirmed clean post-fix).

### 28. WORKER AUTH — ADC only, no GEMINI_API_KEY on nerd-worker.
- **Decision:** `nerd-worker` authenticates to Vertex AI/Gemini via Application Default Credentials (`roles/aiplatform.user` on the compute service account) and to Firestore via `roles/datastore.user`. Never add a `GEMINI_API_KEY` secret reference to the worker's deploy config — this differs intentionally from `nerd-api`, which does use `--set-secrets="GEMINI_API_KEY=..."`.
- **Status:** SETTLED.

---

## Security

### 29. SECURITY POSTURE — Deferred until public deployment.
- **Decision:** N.E.R.D. is MVP-stage, running on a local server only. Feature-level security hardening — e.g. adding an auth gate to `/users`, closing access-control gaps on other net-new routes — is deferred until the app is published to the web.
- **Scope/exception:** Does not relax #27 (`LOCAL_MODE` / `NEXT_PUBLIC_DISABLE_AUTH` must never reach deployed environments) or #28 (worker auth via ADC only). Those guardrails exist specifically to stop local-dev conveniences from leaking into a deployed environment — see the 2026-07-08 incident logged under #27 — and remain in force regardless of this project's current stage.
- **Rationale:** No value in hardening auth/access-control for routes and features not yet exposed to the public internet. Revisit before any public launch.
- **Status:** SETTLED.

---

## Current Scope

### 30. GENERATE LISTING — Deferred; Import Data is the active path.
- **Decision:** Triggering a new live research run (`/research/initial`, `/research/deep-dive`, Cloud Tasks dispatch, the SSE streaming UI) is out of scope for now. Current MVP work is scoped to importing Gemini-Gem-generated drafts via Import Data (`POST /ingest/draft`).
- **Rationale:** Narrows active surface area to one path while it's being hardened. `nerd_core/pipeline.py` is shared code by design, so fixes to the Import Data path benefit Generate Listing whenever it's reinstated.
- **Status:** SETTLED. May be reinstated once the Import Data path is stable — this is a scope decision, not a removal.

### 31. CANDIDATE PERSISTENCE — `CandidateRecord` adopted on save/update; `raw_markdown` preserved.
- **Decision:** `POST`/`PUT /admin/candidates` now accept `schemas.CandidateRecord` instead of `schemas.ListingData`, so `raw_markdown` survives persistence instead of being silently dropped by Pydantic v2's default `extra="ignore"`. `POST /ingest/draft`'s response now also includes `raw_markdown`, closing the loss at its actual origin — the pasted Gem draft was being discarded before it ever reached the frontend, not just at the save step.
- **Rationale:** For the Import Data path, the pasted draft is the only record of that research. Two separate points in the chain were dropping it.
- **Status:** SETTLED/VERIFIED.

---

## Repo Organization

### 32. /TABLES NAMING — "Global", not "Products", to avoid confusion with the live NCADEMI directory.
- **Decision:** The AppSheet-recovered Products table, shown by default on the new `/tables` page, is labeled "Global" rather than "Products (AppSheet source)".
- **Rationale:** NCADEMI's live product listings are also called "Products" elsewhere in the app; a second, differently-scoped table with the same name would be ambiguous.
- **Status:** SETTLED.

### 33. DOCS ORGANIZATION — Superseded docs live in `docs/superseded/`, not `docs/archive/`.
- **Decision:** Stale or superseded root-level and `docs/` files are consolidated under `docs/superseded/`.
- **Rationale:** `.gitignore` has a bare `archive/` pattern that silently matches any path ending in that name, including `docs/archive/` — files placed there are never tracked by git. Renamed to avoid the collision rather than editing the protected `.gitignore`.
- **Status:** SETTLED/VERIFIED.

### 34. LIVENESS VALIDATOR — Hardened against bot-protected sites.
- **Decision:** `nerd_core/tools/liveness_validator.py` sends a realistic `User-Agent` header on every request and resolves relative `Location` redirect headers via `urljoin` instead of treating them as absolute URLs.
- **Rationale:** The validator previously false-negatived on sites that block non-browser traffic and broke entirely on relative redirects (a bare path has no host, so DNS resolution failed and the link was wrongly reported dead). This ran inside `adaptive_validate`, so valid resources were being silently stripped from both the live research path and Import Data.
- **Status:** SETTLED/VERIFIED. Regression-tested in `tests/unit/test_liveness.py` (`test_liveness_redirect_resolution`, `test_liveness_too_many_redirects`).

### 35. REDIRECT RESOLUTION — `resolve_and_validate_url` now returns the resolved destination.
- **Decision:** `ValidationResult` carries a `resolved_url` field populated with the terminal URL after following redirects; `nerd_core/utils.py`'s `resolve_and_validate_url` returns `result.resolved_url` instead of the original input URL.
- **Rationale:** Closes the redirect backlog at its root. `grounding-api-redirect` URLs from Google Search Grounding now resolve to their real destination before persisting into stored listings, on both the live research path and Import Data. Supersedes the partial fix in Decision #10, which only covered the batch processor — the core validator used by the shared pipeline was still returning the input URL unchanged until this fix.
- **Status:** SETTLED/VERIFIED. Regression-tested in `tests/unit/test_liveness.py`. 12 local seed candidate files predate this fix and still carry unresolved markers from that earlier state — tracked as a data-remediation task via `scripts/rerun_redirect_candidates.py`, not a mechanism bug.

### 36. ACR METADATA PARSING — Version/Date/Auditor/Auditor URL/Preparation Type restored.
- **Decision:** `nerd_core/generators.py`'s `parse_markdown_to_listing()` again parses the five ACR metadata lines (`Version:`, `Date:`, `Auditor:`, `Auditor URL:`, `Preparation Type:`) into `ACRReport`, mirroring the existing `Link:` line's guard against an empty `acr_reports` list. `Preparation Type` maps case-insensitively to "Internal" or "External", defaulting to "Internal" on malformed or missing input rather than raising.
- **Rationale:** This had been a deliberate prior cut (the dataclass carried a comment noting the fields were "retained for structure, but no longer parsed"), not an oversight — but it meant real content loss on every imported draft, since the NCADEMI directory has a Version column. Restored after confirming via git history that the original cut carried no blocking rationale against reinstating it.
- **Status:** SETTLED/VERIFIED. Tested in `tests/unit/test_generators.py` — one case with all 5 metadata lines present, one with them omitted per the "omit if not stated" spec (parses cleanly to dataclass defaults, not an error).

---

## Editor & Vendor Registry (v1.0)

### 37. EDITOR CONSOLIDATION & VENDOR REGISTRY.
- **Decision:** Introduced `/editor` (visual editor over `published-tables.json`/`added-tables.json`/`candidate-tables.json`) and `/vendors` (visual editor over the new global vendor registry, `frontend/lib/vendors.json`) as the canonical local editing surfaces, replacing the legacy `/` page and the raw-JSON `/tables/published` editor (see [Decision #38](#38-directory-hygiene-pass-v10)). Both pages are backed by a shared local-write API (`frontend/app/api/local/{published,added,candidate,vendors}/route.ts`, `frontend/lib/local-write.ts`) that is gated to local development only (`NODE_ENV !== "production"` AND `NEXT_PUBLIC_DISABLE_AUTH === "true"`, returning a bare 404 rather than 403 when blocked) and uses a whole-file SHA-256 ETag with `If-Match`/`412` to catch a save racing an out-of-band edit, plus a hand-rolled temp-file + fsync + rename + directory-fsync sequence for atomic, durable writes. The vendor registry itself is populated by `scripts/scrape_vendors.py` (crawls each vendor's own NCADEMI directory page) and cleaned up by `scripts/dedupe_vendor_resources.py` (strips a product's own `vendor_resources` entries that duplicate a URL already captured under that vendor in `vendors.json`).
- **Rationale:** The legacy `/` page mixed the Generate Listing/Import Data editor with AppSheet-recovery browsing in one 1000+ line file; the raw-JSON `/tables/published` editor required hand-editing JSON with no structured field validation; the `ncademi-viewer/` prototype duplicated rendering logic in a third, never-finished surface. One consistent visual-editing pattern, one persistence layer, replaces all three.
- **Status:** PARTIAL. `/editor` is fully built out with per-section field editors (`Published{Header,Acr,OtherResources,Support,VendorResources}Editor.tsx`). `/vendors`' four structured field-editor stubs (Header, Global Resources, Product/s, Support) are not yet implemented — vendor records are currently edited as raw fields. "Save vendor" and "Delete vendor" are real and fully wired through the same ETag/atomic-write path.

---

## Directory Hygiene Pass (v1.0)

### 38. DIRECTORY HYGIENE PASS (v1.0).
- **Decision:** As part of preparing the repo for a v1.0 state, the following were retired or relocated:
  - `nerd_core/tools/administrative_validators/link_validator_engine.py` deleted outright (dead code — never wired into a live path, and the `crawlee[playwright]` dependency and Dockerfile "Playwright support" claim it alone justified were both removed in the same pass). `tests/test_link_validator.py` still imports it by its old path and is now broken with a `ModuleNotFoundError`; not fixed as part of this pass.
  - `scripts/migrate_to_firestore.py` archived to `docs/superseded/migrate_to_firestore.py` — already retired/hard-exiting (see §7 of the architecture doc), kept as a reference for if/when this migration path is rebuilt for the cloud.
  - The legacy `/` page (`frontend/app/page.tsx`, the 1000+ line Generate Listing/Import Data editor) and the raw-JSON `/tables/published` editor (`frontend/app/tables/published/page.tsx`) archived to `docs/superseded/legacy_root_page.tsx` and `docs/superseded/legacy_published_json_page.tsx` respectively. `frontend/app/page.tsx` is now a 5-line redirect to `/editor`, the canonical replacement (see Decision #37).
  - `ncademi-viewer/` (a fully redundant prototype, see architecture doc §3.E) archived whole to `docs/superseded/ncademi-viewer/`.
  - `GEM-instructions.txt` moved from the repo root to `prompts/GEM-instructions.txt`, alongside the project's other prompt-management files.
- **Rationale:** Consolidate around the `/editor`/`/vendors` suite (Decision #37) as the single current editing surface, and stop carrying dead code, a superseded prototype, and a misplaced root-level file into the v1.0 state.
- **Status:** SETTLED/VERIFIED.

### 39. ARCHIVE CONTENT TRIAGE — accessibility research sources promoted, abandoned agent design doc and superseded code review removed from archive/.
- **Decision:** Reviewed archive_copy.zip (an uploaded copy of the repo's local archive/ directory) file by file rather than bulk deleting. Promoted the only two pieces of still-relevant, code-independent content: the K-12 EdTech accessibility research source list (-> docs/accessibility-research-sources.md) and the NCADEMI live-directory field schema (-> NERD_System_Architecture.md Section 9), the latter recovered from an otherwise-abandoned conversational-agent design doc. Everything else in the archive (pre-migration Streamlit code review, phase-4 deployment debug logs, a k-12 URL seed list confirmed already fully ingested into eval/eval_data.json, and misc test/scratch files) was confirmed superseded or already consumed and discarded without extraction.
- **Rationale:** archive/ predates this project's docs/superseded/ convention and was gitignored going forward, but three files inside it were committed before that gitignore rule existed and remained tracked regardless -- discovered via `git status` flagging an unstaged deletion after a manual `rm` of one file, then confirmed via `git ls-files archive/`. A bare gitignore pattern does not retroactively untrack already-committed paths; this is the same class of landmine as Decision #33, encountered from the opposite direction (files unexpectedly still tracked, rather than files unexpectedly never tracked).
- **Status:** SETTLED/VERIFIED. See commits 6f931a2 (doc additions) and 6c6700c (archive/ tracked-file removal). archive/ no longer exists on disk; `git ls-files archive/` returns empty.

### 40. `PublishedJsonWorkbench.tsx` ARCHIVAL — follow-up to Decision #38.
- **Decision:** Archived the remaining piece of the legacy raw-JSON `/tables/published` editor that Decision #38 left behind: `frontend/components/PublishedJsonWorkbench.tsx` -> `docs/superseded/legacy_published_json_workbench.tsx`, and its e2e test `frontend/tests/e2e/published_json.spec.ts` -> `docs/superseded/legacy_published_json.spec.ts.bak`. Both were dead weight once `frontend/app/tables/published/page.tsx` (the page that rendered this component) was itself archived in Decision #38 — nothing in the live render tree imports the component. The only live dependency left behind was a type-only import: `frontend/app/editor/page.tsx` imported the `SnapshotMeta` interface from this file for its `FileMeta.meta` field. Rather than importing from `docs/superseded/` (which would defeat the purpose of the archive), the `SnapshotMeta` interface was copied — not moved — into `editor/page.tsx` directly, next to its other local type definitions; the archived file is left untouched as a frozen historical snapshot. `editor/page.tsx`'s file-header comment, which referenced `PublishedJsonWorkbench.tsx`'s save flow by name, was reworded to describe the save flow directly and point to the archived file's new path for historical context instead of naming a component that no longer exists in the live tree. `docs/NERD_System_Architecture.md`'s component tree listing (§ frontend directory tree) was also corrected to drop `PublishedJsonWorkbench.tsx` from the `/editor` components row, keeping `RawJsonEditor.tsx`/`JsonDisclosure.tsx`, which are still live.
- **Rationale:** Same as Decision #38 — stop carrying dead code forward into the v1.0 state — plus keeping live code from depending on `docs/superseded/`, which is meant to be a read-only historical reference, not an active import source. `npx tsc --noEmit` passes clean from `frontend/` after the change.
- **Status:** SETTLED/VERIFIED.

### 41. `RawJsonEditor.tsx`/`JsonDisclosure.tsx`/`json-position.ts` ARCHIVAL — correction to Decision #40.
- **Decision:** Decision #40 stated `RawJsonEditor.tsx`/`JsonDisclosure.tsx` were "still live" and kept them in `frontend/components/`. A full-tree import trace (every `.ts`/`.tsx` importer of every `frontend/lib/` file, not just within `app/`/`components/`) found that claim to already be stale: neither component has any importer left in the live render tree — `frontend/app/editor/page.tsx` does not wire in a raw-JSON escape hatch, and the only remaining importer of either was `docs/superseded/legacy_published_json_workbench.tsx` itself, already archived. Archived all three: `frontend/components/RawJsonEditor.tsx` -> `docs/superseded/legacy_raw_json_editor.tsx`, `frontend/components/JsonDisclosure.tsx` -> `docs/superseded/legacy_json_disclosure.tsx`, and `frontend/lib/json-position.ts` (RawJsonEditor's sole dependency, `formatJsonError`/`parseJsonWithPosition`, itself dead once RawJsonEditor had no live caller) -> `docs/superseded/legacy_json_position.ts`. All three moved via `git mv` (history preserved), left untouched otherwise — same frozen-historical-snapshot treatment as Decision #40, including unmodified `@/` import paths that no longer resolve outside `frontend/`. `docs/NERD_System_Architecture.md`'s component tree listing was corrected to drop all three from the `/editor`/`lib` rows.
- **Rationale:** Same as Decision #40 — stop carrying dead code forward, keep the frontend tree's contents matching what Decision #40 already intended to enforce. This is specifically a correction of that decision's now-inaccurate liveness claim, not a new policy.
- **Status:** SETTLED/VERIFIED. `npx tsc --noEmit` and `npm run lint` pass clean from `frontend/` after the move.

### 42. `*-tables.json` RENAMED to `*.json` in `frontend/lib/`.
- **Decision:** Dropped the redundant `-tables` suffix from the three `/editor` data files: `frontend/lib/published-tables.json` -> `published.json`, `added-tables.json` -> `added.json`, `candidate-tables.json` -> `candidate.json` (via `git mv`, history preserved). `frontend/lib/published-tables.ts` (the TypeScript module, distinct from the `.json` data file) keeps its name — only its static `import data from "./published-tables.json"` was updated to `"./published.json"`. `frontend/lib/local-write.ts`'s `FILE_NAMES` map is the single source of truth for these filenames (the three `/api/local/*` routes call `readPublishedRaw`/`writePublishedAtomic` with a closed-union `DataKind`, never a filename string — see Decision #37), so the entire read/write path updated by changing three map values. All other doc-comment and user-facing-string references to the old names (API route headers, `editor/page.tsx`'s header comment and its "could not load"/"cannot save" error strings — including one that built the filename dynamically as `` `${tab}-tables.json` `` — `published-validate.ts`, `vendor-schema.ts`, `scripts/dedupe_vendor_resources.py`, `docs/NERD_System_Architecture.md`, `frontend/README.md`) were updated to match. `docs/superseded/**` (frozen historical snapshots, including `vendor_audit.md` and the legacy archived `.tsx`/`.ts` files) intentionally left referencing the old names, per the same convention as Decisions #38/#40/#41.
- **Rationale:** The suffix disambiguated nothing (each base name — `published`, `added`, `candidate` — is otherwise unique in `frontend/lib/`), and the sibling document `vendors.json` already omits it; `*-tables.json` was simply inconsistent with the established pattern.
- **Status:** SETTLED/VERIFIED. `npx tsc --noEmit` and `npm run lint` pass clean from `frontend/` after the rename.

---

## Post-v1.0 Editor, Records & Data Refresh

### 43. TRACKING METADATA DECOUPLED — moved to `tracking.json`.
- **Decision:** The four editor-workflow fields (`tracking_priority`, `tracking_status`, `tracking_gatherer`, `tracking_reviewer`) no longer live inline in `published.json` / `added.json` / `candidate.json` / `vendors.json`. They move to `frontend/lib/tracking.json`, keyed by `product_name` (a vendor record's `product_name` is its vendor name), outside the `DataKind`/ETag concurrency system — the same split `frontend/lib/passwords.json` already uses (see [Decision #45](#45-vendor-review-passwords--passwordsjson-and-protected-page-scraping)), and for the same reason: tracking is editor-owned state that must survive a wholesale live-data refresh of the content files. `frontend/lib/tracking.ts` (pure: `splitTracking` / `mergeTracking` / `TrackingRecord`) plus `readTrackingRecords` / `writeTrackingRecords` in `local-write.ts` do a server-side split-on-write / merge-on-read, so every `/editor` and `/records` component's record shape is unchanged; the `tracking_*` fields became optional on `PublishedProductRecord` / `DirectoryRecord` (absent when a record has no `tracking.json` row). `scripts/decouple_tracking.py` was the one-off idempotent migration (lifted 15 existing rows — 1 published, 13 candidate, 1 vendor — and stripped the inline keys); `scripts/scrape_ncademi_live.py` stopped emitting `tracking_*` on scraped records.
- **Rationale:** The `/records` "Update Stored Data" promote (see [Decision #44](#44-records-route-and-update-stored-data--live-snapshot-promotion)) and the live scrape both overwrite whole content documents; keeping workflow metadata inline meant every refresh clobbered it. A lost `tracking.json` edit is trivially re-entered by a single local operator, so a plain read / merge / atomic-write is sufficient — no ETag guard needed.
- **Status:** SETTLED/VERIFIED. Commit `bc46181` (manual-QA follow-up in `1966999`).

### 44. `/records` ROUTE AND "UPDATE STORED DATA" — live-snapshot promotion.
> **Superseded in part by [#69](#69-mirror-promote--update-stored-data-makes-stored-data-mirror-the-live-site-transactional-previewed-and-confirmed-in-a-modal):** the merge rule and its rationale. The `/records` routing stands.
- **Decision:** The live-data widget (scrape trigger + "Retrieve Live Data") moved off `/editor` to a dedicated `/records` route (commit `5c1623b`); `/editor` and `/records` were then both split into routed leaves with record-selection URLs — `app/{editor,records}/(routed)/{added,candidates,published,vendors}/[slug]` — served by Server Components that read through `frontend/lib/local-data.ts` (commit `3b2dacf`). The "Update Stored Data" button (commit `0a7849f`) POSTs `{ category }` to the new `frontend/app/api/local/promote-live/route.ts`, which: backs up the stored file to a single rolling `.bak`; **merges** the matching `*-live.json` snapshot in (a live record updates its stored counterpart matched by `ncademi_product_url` / `vendor_directory_url`, a stored record with no live counterpart is kept, a live-only record is appended — conservative on purpose, since some `added` products' pages are not yet unlocked); re-shapes live records to the stored schema on the way in (derive `slug`, backfill `ai_insights`, keep the stored envelope, refresh provenance); then backs up and deletes the live snapshot. `tracking.json` is never touched — `local-data.ts` merges tracking back on read. `local-write.ts` gained `documentPath` / `liveSnapshotPath` / `backupThenWrite` / `backupThenDelete`; `frontend/.gitignore` ignores `lib/*.bak` and `lib/*.tmp`.
- **Rationale:** Separating the destructive whole-document refresh from the per-field editor keeps the two workflows from sharing accident surface, and a merge (rather than a replace) means an incomplete scrape can't silently drop stored records.
- **Status:** SETTLED/VERIFIED. Commits `5c1623b`, `3b2dacf`, `0a7849f`.

### 45. VENDOR-REVIEW PASSWORDS — `passwords.json` and protected-page scraping.
- **Decision:** Added product pages in the "Added to Site" (pending vendor review) state are password-protected on ncademi.org. `frontend/lib/passwords.json` (schema in `frontend/lib/passwords.ts`) stores one temporary vendor-review password per product, keyed by `product_name`, generated by a fixed pattern (first four letters of the name, spaces stripped and lowercased, + two-digit year, with a numeric suffix on collision) and served through `frontend/app/api/local/passwords/route.ts` (GET / POST / DELETE). It is deliberately outside the `DataKind`/ETag system — a password, once assigned, is only read or created, never edited. A vendor-review Password field was added to the Candidate/Added editors (commit `3cf6efa`). `scripts/scrape_ncademi_live.py --target added` joins `added.json` against `passwords.json` on `product_name`, unlocks each protected page via WordPress's `postpass` endpoint, parses it with the same parser used for public pages, and writes `frontend/lib/added-live.json`; `--target published` skips protected pages entirely. `frontend/lib/local-data.ts` gained `getAddedLiveProducts()` mirroring `getPublishedLiveProducts()` (commit `6fbe2dc`).
- **Rationale:** Without the passwords the live scrape could only see public pages, so newly-added products under review never appeared in a live snapshot and could not be diffed against or promoted.
- **Status:** SETTLED/VERIFIED. Commits `3cf6efa`, `6fbe2dc`.
- **Superseded in part by:** Decision #68 (2026-11-02) — passwords are now editable, and every write is atomic.

### 46. TUNNELED DEMO WORKFLOW — `NERD_CLOUD_DEMO_LOCAL_WRITE` and `nerd_cloud.sh`.
- **Decision:** An ad hoc local workflow exposes the running local stack to a colleague over two account-less Cloudflare quick tunnels (`cloudflared`), driven by an untracked developer-machine script (`~/nerd_cloud.sh`, aliased `nerd_cloud` in the shell profile) — not a checked-in artifact. Because the script serves a production `next build` standalone server (Turbopack HMR does not survive a free quick tunnel), a plain production build would 404 the `/api/local/*` routes. `NERD_CLOUD_DEMO_LOCAL_WRITE=true` is a server-only runtime env var, set nowhere but that script, that widens only the `NODE_ENV` half of `isLocalOnlyAllowed()` (`frontend/lib/local-only.ts`) for that one server process; the `NEXT_PUBLIC_DISABLE_AUTH === "true"` half remains independently required. `NERD_REPO_ROOT` (also set by the script) is the explicit repo-root override the standalone build needs because `.next/standalone/server.js` calls `process.chdir(__dirname)` at startup, which breaks `process.cwd()`-relative path resolution in `local-write.ts`'s `libDir()` and `app/api/local/scrape/route.ts`. The editor components additionally echo the ETag in the response body, because the tunnel proxy can strip custom response headers.
- **Rationale:** Lets a colleague exercise the full editor against local data for a short demo without a cloud deploy. Scoped to one-off sessions with no uptime guarantee.
- **Scope/exception:** `NERD_CLOUD_DEMO_LOCAL_WRITE` and `NEXT_PUBLIC_DISABLE_AUTH` must never be added to any Dockerfile, `cloudbuild.yaml`, or deploy configuration — [Decision #27](#27-production-guardrails--local_mode-and-next_public_disable_auth-must-never-reach-deployed-environments) is unaffected by this entry.
- **Status:** SETTLED. Commit `ca5207e`.

### 47. VENDOR SCHEMA UNIFICATION — `vendor-schema.ts` superseded by `directory-schema.ts`.
- **Decision:** The vendors registry (`frontend/lib/vendors.json`) and the vendors editor stack were migrated from the bespoke `VendorRecord` / `VendorResource` / `VendorsFile` types in `frontend/lib/vendor-schema.ts` to a unified `frontend/lib/directory-schema.ts` (`DirectoryRecord` / `DirectoryFile` / `DirectoryRecordKind`), which mirrors `PublishedProductRecord` field-for-field plus a `kind` discriminant ("vendor" branch vs. "product" leaf) and a `products` child-link array. `scripts/migrate_vendors_to_unified.py` regenerated `vendors.json` in the new shape (backup at `frontend/lib/vendors.json.bak`) and fixed the `vendor_name: null` and `contact_type`/`type` bugs flagged in the schema file's earlier revisions. The vendors editor stack (`VendorEditor.tsx`, `VendorGlobalResourcesEditor.tsx`, `VendorProductsEditor.tsx`, `VendorSupportEditor.tsx`, `VendorCreateModal.tsx`, `DirectoryHeaderEditor.tsx`, `DirectoryPreview.tsx`) now consumes `DirectoryRecord` natively; the `toLegacyVendorRecord` bridge was removed. `vendor-schema.ts` still exists and is still imported for its type shape by `components/VendorSidebar.tsx` and `lib/ncademiPreview.ts`, but no longer by the editor stack.
- **Rationale:** One schema for both branch (vendor) and leaf (product) directory records removes a parallel type hierarchy and lets the same field editors serve both.
- **Status:** SETTLED/VERIFIED. Commit `c228ef6`.

---

## Documentation Corrections

### 48. DOCUMENTATION CORRECTION — entries #6 and #37.
- **Purpose:** Pointer entry, not a rewrite. Entries [#6](#6-local-auth-bypass--env-gated) and [#37](#37-editor-consolidation--vendor-registry) are preserved verbatim as historical record; the following has changed since they were written.
- **Re #6:** The auth bypass no longer lives in `middleware.ts`. Next.js 16 renamed `middleware.ts` to `proxy.ts`, so the login-redirect bypass is now in `frontend/proxy.ts`; the local-write / local-read boundary condition was separately extracted into `frontend/lib/local-only.ts` as `isLocalOnlyAllowed()`, consumed by `local-write.ts` (`assertLocalOnly()`) and `local-data.ts`.
- **Re #37:** The three `/editor` data files were renamed `published-tables.json` → `published.json`, `added-tables.json` → `added.json`, `candidate-tables.json` → `candidate.json` ([Decision #42](#42--tablesjson-renamed-to-json-in-frontendlib)). The shared local-write API is no longer four routes: `frontend/app/api/local/` now also holds `published-live`, `vendors-live`, `promote-live`, `passwords`, and `scrape`, and `frontend/lib/local-data.ts` is the Server Component read path. The `/vendors` structured field editors (Header, Global Resources, Product/s, Support), listed as "not yet implemented" in #37's PARTIAL status, now exist (`DirectoryHeaderEditor.tsx`, `VendorGlobalResourcesEditor.tsx`, `VendorProductsEditor.tsx`, `VendorSupportEditor.tsx`). The vendor registry schema moved from `vendor-schema.ts` to the unified `directory-schema.ts` — see [Decision #47](#47-vendor-schema-unification--vendor-schemats-superseded-by-directory-schemats).
- **Status:** SETTLED/VERIFIED (documentation only).

---

## Navigation Rollout Completion

### 49. INTEGRATED LIST PANEL ROLLOUT — Phase 4 (cleanup) complete.
- **Decision:** Closes out `docs/integrated_list_panel_rollout_guide.md`'s Phase 4. Phases 1-3 (shared `IntegratedListPanel.tsx` component, rollout to `/records`, rollout to `/editor`) were previously completed and verified by grep (`IntegratedListPanel` wired into all four `/editor/(routed)/*` layouts, no legacy `*ListPanel.tsx` remaining under `/editor`). Phase 4's two remaining deletions - `frontend/components/EditorNavSidebar.tsx`, `frontend/components/RecordsTestSidebar.tsx` (both confirmed dead: zero importers outside self and docs), and the `frontend/app/records-test/` sandbox directory - are now deleted. `npx tsc --noEmit` and `npm run lint` both clean, matching the guide's stated exit criterion.
- **Rationale/process note:** Phase 4's first task - removing `EditorNavSidebar`'s import from the global layout - was done ahead of the other three as an undocumented "Phase 2.5 hotfix" (per the comment left in `frontend/app/editor/(routed)/layout.tsx`), crossing the rollout guide's own "strict phasing, do not proceed until developer confirms" rule. The remaining deletions and the sandbox-directory removal were done together as a single follow-up pass rather than being caught earlier, because neither file threw a build or lint error while orphaned - only a targeted `git grep` for importers surfaced that they were dead.
- **Status:** SETTLED/VERIFIED.

---

## Stage 3 Preparation

### 50. CLEAR LEGACY FIRESTORE COLLECTIONS — `nerd_products`, `nerd_candidates`.
- **Context:** The 43 documents in `nerd_products` were created via the old `POST /admin/products` path using a schema (`schemas.ListingData` / `schemas.CandidateRecord`) that has since been completely replaced. `nerd_candidates` was already empty. Both collections' schemas are incompatible with the current data model (`PublishedProductRecord` with `$schema_version` and `$meta` envelopes in `frontend/lib/*.json`).
- **Decision:** Delete all documents rather than migrate. The collections will be re-provisioned with the new schema during Stage 3 (Firestore persistence port).
- **Status:** Done.

## Cloud Republish (v2 architecture)

### 51. CLOUD ARCHITECTURE SPLIT — Next.js owns persistence and auth; Python becomes one stateless function service.

The three 08-27 analyses (`cloud-republish-difficulty-assessment`, `backend-rewrite-vs-refactor`, `live-infra-audit`) converged on this and it is adopted. Next.js on Cloud Run owns session authentication, all reads, all writes, and all rendering. The Python service keeps `POST /ingest/draft` — the Gem-markdown parse-and-validate chain — plus a scrape endpoint, and nothing else.

The decisive evidence was caller analysis rather than preference: exactly one live frontend component calls the FastAPI backend (`ImportDataModal.tsx` → `/ingest/draft`), and `POST /render` has no live caller at all. After constraints 3 and 4, the Python backend's entire remaining job in the live application is parsing one pasted draft.

Consequence: the browser no longer talks to Python. That one change removes CORS from the live path, removes the `FRONTEND_URL` patch-back fragility (finding F23), removes duplicated Firebase token verification from Python, and removes `NEXT_PUBLIC_API_BASE_URL` from the build — the build-time-inlining failure Decision #11 describes and which the 08-27 live audit found still shipping in the deployed frontend. The Python service also becomes `--no-allow-unauthenticated`, reached with an OIDC token from the frontend's runtime service account, which is strictly more locked down than its current public posture.

Supersedes the three-tier description in `docs/NERD_System_Architecture.md` for the editor/vendor surface. Decisions #4, #5, #12, #23, #28, and #30 resolve to "not applicable" once the research orchestration is removed.

### 52. PERSISTENCE SUBSTRATE — Firestore, whole-document, JSON stored as a string.

One Firestore document per logical document in collection `nerd_documents`, keyed by the same closed union of literals `local-write.ts` used as filenames. The JSON is stored as a **string** in a `bytes` field, not as a parsed Firestore map.

Storing it as a string is what preserves the ETag contract byte-for-byte: the ETag has always been SHA-256 over the exact serialized bytes, and round-tripping through a Firestore map would reorder keys, coerce types, and reject `undefined`, leaving a hash no client could reproduce. It also avoids creating a second schema authority — the record shapes are owned by `published-tables.ts` and `directory-schema.ts`, and modelling them in Firestore's type system would only create something that has to agree with them.

Two operational facts recorded because both are load-bearing and neither is obvious:

- **Firestore rejects any commit containing an indexed field value larger than 1,500 bytes.** Single-field indexes are automatic. The `bytes` field therefore requires a single-field index exemption on both `nerd_documents` and the `backups` collection group, applied **before the first write**, or every save of every document fails — including the migration. Declared in `firestore.indexes.json`.
- **`NERD_FIREBASE_PROJECT_ID` is required and `GOOGLE_CLOUD_PROJECT` is never consulted.** This machine exports `GOOGLE_CLOUD_PROJECT="acp-vertex-core"` globally for unrelated tooling; inheriting it would point every read and write at the wrong database while appearing to work. `lib/server/firebase-admin.ts` throws rather than defaulting.

Compare-and-swap is folded into a single Firestore transaction (`saveGuarded`). The HTTP contract is unchanged — `If-Match` still yields 412 — but the read/compare/write/re-read sequence the filesystem version used was safe only because one local disk had one writer. On Cloud Run two instances can both pass the check and both write, and the second silently destroys the first while the UI reports success. Every write also stores the previous bytes at `backups/latest`, replacing what git was doing for these files.

Full rationale: `docs/nerd-persistence-tier-design-08-28-26.md`.

**Status update (2026-09-02):** Empirically tested against live Firestore
(project edtech-agent-2026, scratch collection nerd_scratch_1500_test) —
writes of 5,000 bytes and 130,000 bytes to the indexed `bytes` field both
succeeded with the full value intact on read-back; no truncation observed
on the document itself, no INVALID_ARGUMENT rejection at either size.
This contradicts the "hard rejection" reading of the Firestore Native-mode
error-codes documentation and is consistent with the "silent index
truncation" reading instead. Gemini Web research (not independently
citation-verified) suggests the truncation-vs-rejection split may depend
on Standard vs. Enterprise edition and a ~7.5 KiB index entry limit, but
that mechanism is not confirmed — treat as unverified.

Practical consequence: the single-field index exemption on `bytes` is no
longer a hard precondition blocking the first write — writes succeed
without it. The exemption is still worth applying, but for a different
reason: every unexempted write generates wasted ascending/descending
index entries on a field that is never queried, at ongoing storage and
write cost. Sequencing the exemption before or after the first write no
longer gates Phase 2.

---

### 53. *(PROPOSED — Phase 2)* SINGLE PERSISTENCE IMPLEMENTATION — no filesystem fallback; local development uses the Firestore emulator.

There is deliberately no `if (local) useFs()` branch. A dual-path persistence layer selected by an environment variable is the exact shape of the 2026-07-08 incident recorded in Decision #27, and it is the opposite of DRY.

Local development runs against the Firestore emulator, seeded by `scripts/nerd_documents.py push` — the same script that performs the production migration, so the riskiest step of the migration is exercised on every local setup rather than run once, in anger, against real data.

Honest cost: local development now requires the emulator running and a seed step where it previously required editing a file. Accepted because it eliminates the class of bug that produced Decision #11, Decision #46, and the `.next/standalone/lib/` divergence documented in `local-write.ts`'s `libDir()` comment, where a deleted product reappeared after a restart because the delete only ever reached a build-time copy.

### 54. *(PROPOSED — Phase 3)* AUTH — Firebase session cookie; the Node runtime is the enforcement point; `proxy.ts` is UX only.

`proxy.ts` runs on the Edge runtime, where `firebase-admin` cannot run. It **cannot** verify a session cookie; it can only observe that one is present, which a forged cookie also satisfies. Recording this explicitly because a naive "just verify the cookie in middleware" fix would inherit the exact flaw it was meant to remove.

Enforcement therefore lives in the Node runtime, co-located with the data access it protects: `assertSession()` in every Route Handler, `requireSessionUser()` in every Server Component. `proxy.ts` keeps a presence-only check, documented in the file as UX and not security.

Also in this decision: `NEXT_PUBLIC_DISABLE_AUTH` is **deleted from the codebase**, not merely unset — a "skip all auth" branch existing anywhere in the tree is a standing invitation. `isLocalOnlyAllowed()` and `lib/local-only.ts` go with it. Access is an email allowlist in `NERD_ALLOWED_EMAILS`, checked both at session mint and on every request, **failing closed on an empty list**. Resolves Decision #29's deferral, whose stated condition ("until the app is published to the web") is now met.

### 55. *(PROPOSED — Phase 1)* GENERATE LISTING AND APPSHEET REMOVED.

Constraint 3 (no Generate Listing, ever) and constraint 4 (AppSheet data is static and does not ship) remove ~1,950 lines and the infrastructure behind them: the `nerd-worker` Cloud Run service, the `nerd-research-queue` Cloud Tasks queue, the `nerd-tasks-invoker` service account and its OIDC handshake, the `gemini-api-key` secret, Vertex AI IAM, and the BigQuery `telemetry.feedback_logs` dataset.

This is subtraction, not migration. The import graph makes the cut clean: `nerd_core/pipeline.py` does not import `services.py`, Vertex AI enters through exactly one door (`api/worker.py`), and `telemetry.log_event` has exactly one caller.

Planned as irreversible. Supersedes Decision #30's "deferred" framing.

**Status update (this session, 2026-09-02):** executed. See Decision #59 for the completion of the last three items left over from this decision's initial commit series.

### 56. *(PROPOSED — Phase 1b)* `nerd_products` RECONCILED BEFORE TEARDOWN.

The 08-27 live audit found 43 real documents in Firestore's `nerd_products`, written through the `POST /admin/products` path this plan deletes, and recorded in no project document. `scripts/reconcile_firestore_products.py` (read-only) diffs them against `published.json` and `added.json` and returns one of three verdicts. Deleting `api/store.py`'s product-side code is blocked on that verdict being A, or on B/C having been resolved and any Firestore-only content merged into the JSON documents first.

**Status update (this session, 2026-09-02):** `scripts/reconcile_firestore_products.py` run against live Firestore. Result: 0 documents in `nerd_products` (already cleared per Decision #50), 77 records in `published.json`/`added.json`. Verdict A — fully subsumed. Note the verdict reflects an empty collection rather than a genuine merge check; per the developer, the original 43 documents were legacy-schema artifacts from a mothballed version and their removal (Decision #50) lost nothing relevant to the current schema. Phase 1b is unblocked.

### 57. *(PROPOSED — Phase 4)* SINGLE RENDERER — TypeScript `ncademiPreview.ts` is authoritative; the Python renderer is deleted.

`POST /render` has no live frontend caller. The WordPress HTML that ships is built client-side by `frontend/lib/ncademiPreview.ts`. The two renderers have already diverged — the empty-ACR link is `https://example.com` in Python output versus `#` in the preview — so this is a decision being made rather than a bug being fixed.

TypeScript wins on caller evidence. Deleting `nerd_core/generators.py`'s render half also drops `jinja2` and `markupsafe` and most of `templates/`. Done in Phase 4 with test coverage, deliberately **not** inside the Phase 1 teardown commit series: `generators.py`'s parser half is the single most valuable asset in the repo and must not be edited inside a 1,950-line deletion diff.

### 58. GCP PROJECT — reuse `edtech-agent-2026`; deploy alongside; teardown decoupled.

The new stack is deployed into the existing project as **new** Cloud Run services (`nerd-web`, `nerd-parser`) beside the stale ones, rather than into a fresh project or over the existing services.

Recorded because the opposite was recommended first, and the reversal is the useful part. The case for a new project rested entirely on teardown risk — Phase 1 removes a Cloud Tasks queue, a service account and its OIDC handshake, an `actAs` grant, a secret, Vertex AI IAM, and a BigQuery dataset, and doing that by omission in a clean project is safer than doing it by deletion in a project with unaudited residents. That reasoning is sound. What it missed is that **the teardown does not have to happen during the migration.** Nothing in the new architecture requires deleting anything: Cloud Run scales to zero, `nerd_documents` is a new collection that never touches `nerd_products`, and the single-field index exemption is scoped per collection group. Decoupling the teardown into Phase 8 buys the same safety property at none of the cost.

What reuse saves is larger than first credited, and it is not Firestore or billing. `authDomain` and the App ID are hardcoded in `frontend/lib/firebase.ts`, so a new project means a new web app registration, a new API key, OAuth consent configuration, authorized domains re-added, and three users re-consenting. Domain verification is also per-project, and `idbygeorge.com` is already verified here — pointing it at `nerd-web` is a domain mapping rather than a DNS round trip and a propagation wait.

Immediate action taken independently of the phase order: `nerd-api` routed to zero traffic. It was seven weeks stale, publicly reachable, and its deploy history runs through the 2026-07-08 LOCAL_MODE incident. Deleting or draining a Cloud Run service is a bounded operation in a way that unwinding IAM bindings is not.

**Two findings would reopen this**, both answered by the Phase 0.3 service-account audit: a broadly-scoped user-managed key on `nerd-cli-admin` that has been distributed anywhere, or confirmation that the undocumented `billing_data` BigQuery dataset belongs to a different workload — which would mean `edtech-agent-2026` is a shared project rather than N.E.R.D.'s, and a project the team does not solely own is the wrong home for a system about to hold all of the directory's data.

**Status update (this session, 2026-09-02):** Phase 0.3 run. `nerd-cli-admin` and `ais-gemini-key-84fb...` both hold zero project-level IAM roles (confirmed via full policy dump, not just filtered query). A user-managed, non-expiring key does exist on `nerd-cli-admin` (created 2026-07-01) — finding #1 partially confirmed (key exists) but not fully (no broad roles found at project level; possible resource-level grants unchecked, and whether the key has been "distributed anywhere" is not answerable from IAM alone). Finding #2 (`billing_data` ownership) not yet checked. Neither finding is conclusive enough to reopen this decision as of this status update.

Supersedes the deferred project-choice question carried from the migration planning phase. Full reasoning: `docs/nerd-cloud-execution-plan-08-28-26.md` §0.4.

---

### 59. PHASE 1a CLEANUP COMPLETED — dead research schemas, Cloud Tasks deploy plumbing, and AppSheet exports removed.

**Commit:** 4474f74090d1771ab6438dce8f3c3bd7a3fb0d6f (branch `cloud-migration-phase-2`)

Decision #55's initial commit series (Group A–E, merged at `7e80ebb`) completed most of the Phase 1a deletion but left three items:

1. `api/schemas.py` still carried 10 dead Pydantic models tied to the removed `/research/*`, `/jobs/*`, and batch-research endpoints.
2. `scripts/deploy.sh` still provisioned a Cloud Tasks queue and the `nerd-tasks-invoker` service account, with associated IAM bindings and env-var wiring, despite the worker/Cloud Tasks path being deleted.
3. `data/appsheet-export/` and `data/appsheet-source-html/` (14 tracked files, ~1MB of legacy AppSheet exports and scraped source HTML) remained in the repo.

All three are now removed. Zero-reference grep confirmed no live code depended on any of the deleted schemas or deploy.sh variables. `pytest` and the frontend build are unchanged from baseline (one pre-existing, unrelated failure: `test_candidates_directory_not_empty`).

**Deferred to Phase 4 (not touched by this commit):** the Firestore TTL policy on `nerd_research_jobs` in `scripts/deploy.sh`, which references the already-deleted `api/job_store.py`. Left in place because it's Firestore scope, not Cloud Tasks, and out of bounds for this dispatch.

**Status:** Done.

### 60. PHASE 2 BUG — editor/records pages read from stale filesystem module post-migration.

**Date:** 2026-09-02
**Status:** Fixed
**Commit:** 5b46330 (branch cloud-migration-phase-2)

Decision #59's Phase 2 install (commit 17b728d) wired the write path
(route handlers -> `documents.ts` -> Firestore) but missed the read path:
all 27 editor and records page components still imported their document
readers from `lib/local-data.ts` (the pre-migration filesystem module),
not `lib/server/documents-read.ts` (the Firestore module installed the
same session). Both modules export identically-named, identically-shaped
functions, so the mismatch compiled cleanly and the pages rendered
correctly-looking data — it just rendered stale, filesystem-era ETags
alongside a write path now pointed at Firestore.

Effect: every save failed with a false 412. The client always sent the
original migration-era ETag (the filesystem JSON's hash at the time of
the `nerd_documents.py push` migration), which could never match
Firestore's current value once anything had been written through the app.
Confirmed live: a fully fresh, hard-reloaded page load of
`/editor/candidates/anton` still produced the stale ETag and a 412 on the
very first save attempt, with no other tabs or writers involved — ruling
out browser cache, Next.js Router cache, and double-submit as causes
before the actual root cause (wrong import source) was found by tracing
the component's prop chain back to the page-level Server Component.

Fix: swapped the import source on all 27 call sites from
`@/lib/local-data` to `@/lib/server/documents-read`. No symbol renames —
`documents-read.ts` was built as a drop-in replacement and its return
shapes are structurally identical (`tsc --noEmit` confirmed clean, no
cast or signature changes needed anywhere).

Also folded into this fix:
- Reworded the 412 error message across all 5 editor components
  (Candidate/Added/Published/VendorEditor, `editor/page.tsx`) from "the
  file on disk changed" (filesystem-era phrasing, no longer accurate) to
  "the data was changed on a different tab or by another user" — matches
  the new persistence model and the actual, verified cause of a 412 in
  normal use (confirmed live: two tabs open on the same candidate, second
  save correctly rejected with a 412, not a silent overwrite).
- `frontend/.env.local.example`: added `NEXT_PUBLIC_FIREBASE_API_KEY` and
  `NEXT_PUBLIC_FIREBASE_APP_ID`. `/login` prerenders at build time
  regardless of `NEXT_PUBLIC_DISABLE_AUTH` and calls `getAuth(app)`,
  which throws without these. Values are non-secret Firebase web SDK
  config, retrieved via `firebase apps:sdkconfig WEB --project prod`.

**Verification:** `tsc --noEmit`, `npm run build`, and `npm run lint` all
clean. Manually verified end-to-end against the Firestore emulator:
single-tab save succeeds and persists (confirmed via the emulator UI's
`backups/latest` subcollection showing the correct `replaced_by` actor
and updated `etag`); a second tab holding a stale ETag correctly receives
a 412 rather than silently overwriting — the concurrency guarantee
Decision #52 described as "now real rather than nominal" is confirmed
working in practice, not just by inspection.

**Lesson:** a Phase-scoped code delivery (session-handoff files) can be
internally consistent and still leave a real integration gap at the
boundary between what was delivered and what already existed in the
repo — `documents-read.ts` was installed and correct, but nothing forced
the 27 pre-existing page components consuming the *old* reader to be
updated in the same pass, and `tsc`/build/lint all stayed green
throughout because the type shapes genuinely matched. This class of bug
is only caught by exercising the actual write path live, not by static
verification — worth treating "builds and typechecks" as necessary but
not sufficient evidence a persistence-layer migration is complete going
forward.

### 61. PHASE 3 COMPLETE — real Firebase session-cookie auth replaces the local-only gate.

**Date:** 2026-09-02
**Status:** Done, verified live
**Commits:** e1851b6 (implementation), b173c13 (supporting research doc)
**Branch:** cloud-migration-phase-3

Decision #54's proposed Phase 3 is now implemented. The enforcement point
moves into the Node runtime, co-located with the data access it protects.

**What replaced what.** The previous design set an unsigned
`document.cookie = "__session=true"` client-side and checked for its presence
in the proxy. That cookie was script-readable, settable by any visitor from
devtools, and checked nowhere else — the gate was decorative. It is replaced
by a session cookie minted server-side by `firebase-admin` from a Firebase ID
token, HttpOnly, and verified on every request. `lib/server/session.ts`
provides `mintSessionCookie` / `getSessionUser` / `assertSession` (Route
Handlers, returns 401) / `requireSessionUser` (Server Components, redirects to
/login). `app/api/auth/session/route.ts` is the exchange endpoint.

**Why the proxy is not the boundary.** `proxy.ts` runs on the Edge runtime,
where `firebase-admin` cannot run — no Node crypto, no gRPC. It therefore
*cannot* verify a session cookie, only observe that one is present, which a
forged cookie also satisfies. The file documents this in its own header and
keeps a presence-only check as UX (redirect an obviously-signed-out visitor to
/login rather than into a page that 401s its own data fetch). A request that
slips past it still cannot read or write anything. Recording this explicitly
because a naive "just verify the cookie in middleware" change would reintroduce
exactly the flaw being removed.

**Access control.** An `NERD_ALLOWED_EMAILS` comma-separated allowlist, checked
both at session mint and on every subsequent request — re-checking per request
is what makes removing someone take effect immediately rather than at session
expiry. **Fails closed:** an empty or unset list denies everyone. Verified live
with an unlisted Google account, which was correctly rejected with "This
account is not authorized for N.E.R.D."

`NEXT_PUBLIC_DISABLE_AUTH` is deleted from the codebase, not merely unset — a
"skip all auth" branch existing anywhere in the tree is a standing invitation,
and its `LOCAL_MODE` sibling is what reached production in the 2026-07-08
incident (Decision #27).

**Deliberately NOT removed, contrary to the original Phase 3 plan:**
`lib/local-only.ts` and `lib/local-write.ts`'s `assertLocalOnly`. The plan
assumed both would be dead after the guard swap. They are not:
`lib/local-data.ts` still carries five live `isLocalOnlyAllowed()` guards on
the vendors and candidates editor read path, and `app/api/local/scrape/route.ts`
(Phase 5) still calls `assertLocalOnly`. Deleting the module would have broken
the build. Migrating `local-data.ts` off the local-only gate is deferred to its
own scoped pass — bolting it onto a security-boundary change would have been
the same mistake Decision #60 documents, in the opposite direction.

**Local development model** (per `docs/nerd-local-dev-08-28-26.md`): emulate
Firestore, use **real** Firebase Auth. Firestore is where local work is
dangerous — a stray write corrupts real directory data. Auth has nothing local
to corrupt, and signing in for real exercises the exact code path production
uses while sidestepping the Auth emulator's documented `no "kid" claim`
friction.

**Verification.** `tsc --noEmit`, build, and lint all clean. Exercised live
against the Firestore emulator with real Google sign-in: sign-in succeeds for
an allowlisted account, data loads through `requireSessionUser()`, edits save
through `assertSession()` with the ETag path intact, and an unlisted account is
denied. Two anticipated failure modes did not materialize — `localhost` was
already an authorized domain on this project, and `createSessionCookie`
succeeded without an explicit `roles/iam.serviceAccountTokenCreator` grant to
the ADC user identity. Both remain plausible on a fresh environment; see
`docs/firebase-nextjs-auth-configuration-09-02-26.md`.

---

### 62. `lib/local-data.ts` MIGRATION RECLASSIFIED — Phase 5 dead-code deletion, not an urgent production fix.

**Date:** 2026-09-02
**Status:** Decided
**Corrects the reasoning in:** Decision #61 ("Deliberately NOT removed" paragraph)
**Evidence:** `.scratch/verification/local-data-audit-20260902-2117-raw.md`, audited at `71f1de5`
**Superseded on phase attribution by:** Decision #63 — the scrape rehome and
the module-group deletion are Phase 4, not Phase 5. #62's findings stand
unchanged.

Decision #61 deferred removing `lib/local-only.ts` and `lib/local-write.ts`'s
`assertLocalOnly` on the stated grounds that `lib/local-data.ts` "still carries
five live `isLocalOnlyAllowed()` guards on the vendors and candidates editor
read path." **The guards are real; the read path is not.** A fresh importer
census at `71f1de5` establishes:

- `lib/local-data.ts` has exactly **one** importer in the entire tree:
  `app/api/local/scrape/route.ts` (lines 52-59). No module re-exports it.
- The six files previously believed to consume it —
  `app/editor/(routed)/vendors/page.tsx`,
  `app/editor/(routed)/vendors/layout.tsx`,
  `app/editor/(routed)/vendors/[slug]/page.tsx`,
  `app/editor/(routed)/candidates/[slug]/page.tsx`, `lib/published-tables.ts`,
  and `lib/directory-schema.ts` — do not. The four editor routes import
  `getVendors` / `getCandidates` from `@/lib/server/documents-read`; the two
  `lib/` files import no reader module at all. They were migrated by commit
  `5b46330` ([Decision #60](#60-phase-2-bug--editorrecords-pages-read-from-stale-filesystem-module-post-migration)).
  The earlier belief came from a substring search on the token `local-data`,
  which matches their **comments**.

**Consequence 1 — there is no production 404 risk, latent or otherwise.** No
page or layout reads through `lib/local-data.ts`. Its only importer is a Route
Handler whose own `assertLocalOnly()` is the first statement of `POST`
(`app/api/local/scrape/route.ts:229-230`) and returns 404 before any
`local-data.ts` function is reached — those calls sit inside
`sendPostRetrievalComparisons()`, invoked at line 304, within the response
stream. In any deployed environment the route 404s at its own gate and the five
`isLocalOnlyAllowed()` guards inside `local-data.ts` are unreachable.

**Consequence 2 — the module group shares a single root and is deleted
together, not migrated separately.** `app/api/local/scrape/route.ts` is the sole
root of the whole subgraph (`scrape → local-data → {local-only, local-write}`,
and `local-write → local-only`). Migrating that one route in Phase 5 makes
`lib/local-data.ts`, `lib/local-only.ts`, and `lib/local-write.ts` unreachable
simultaneously; they come out in one commit. No intermediate migration of
`local-data.ts` buys anything, because no other consumer exists to benefit from
it.

**Consequence 3 — Phase 4 moves ahead of this work in sequence.** The
`local-data.ts` migration was being treated as the next item on the strength of
the production-bug reading. With that removed it carries no urgency and folds
into Phase 5. Phase 4 (slim the Python service) becomes the next work.

**Surface parity is already complete, so the eventual deletion is mechanical.**
`lib/server/documents-read.ts` exports 12 symbols to `lib/local-data.ts`'s 12,
name-for-name, with identical signatures and return shapes. Document-kind
coverage is 7 of 7 (`published`, `added`, `candidate`, `vendors`, and the three
`*-live` snapshots) plus `tracking`; `lib/server/documents.ts` additionally
reaches `passwords`. Verified by reading both implementations, not by matching
names.

**Open, UNVERIFIED.** Swapping the scrape route's readers to
`documents-read.ts` would replace `notFound()` with `requireSessionUser()`,
which calls `redirect("/login")`. In that route the readers are invoked from
inside a `ReadableStream` `start()` callback (line ~304), after response headers
are committed, where a thrown `NEXT_REDIRECT` may not produce a usable response.
This has **not** been tested. The candidate fix — hoist the session check to the
top of `POST`, where `assertLocalOnly()` sits at line ~229 — is likewise
**UNVERIFIED**. Phase 5's design must settle it before the swap.

**Not changed by this entry.**
[Decision #27](#27-production-guardrails--local_mode-and-next_public_disable_auth-must-never-reach-deployed-environments)
stands unaffected: `NEXT_PUBLIC_DISABLE_AUTH` and `NERD_CLOUD_DEMO_LOCAL_WRITE`
must never reach a deployed environment. Decision #54's intent — that the flag
and `isLocalOnlyAllowed()` are deleted from the codebase rather than merely
unset — also stands; this entry fixes *when* (Phase 5, with the module group)
and *why* (dead code, not a live gate), not *whether*. `frontend/README.md` was
amended in the same pass to describe the flag's remaining scope accurately.

---

### 63. PHASE TARGETING CORRECTED — the scrape rehome and the local-only deletion are Phase 4, not Phase 5.

**Date:** 2026-09-02
**Status:** Decided
**Corrects:** Decision #62, which targeted Phase 5 throughout. #62's findings
stand; only its phase attribution was wrong. Append-only log — #62 is corrected
by this entry, not edited.

Decision #62 concluded that `lib/local-data.ts`, `lib/local-only.ts`, and
`lib/local-write.ts` share a single root (`app/api/local/scrape/route.ts`) and
must be deleted together when that route is migrated. That conclusion is
unchanged. It assigned the work to **Phase 5**. That was wrong, and the error
originated in the dispatch language rather than in the code audit.

**The plan of record puts the scrape rehome in Phase 4.** Five independent
statements, all predating #62:

- `docs/nerd-cloud-migration.md:124` — canonical phase map. Phase 4 is "Slim
  the Python service; **rehome the scrape as a polled Job**; bound the ingest
  path." Phase 5 is "Build, deploy, wire Firebase Hosting, attach the domain."
- `docs/nerd-cloud-migration.md:785` — Phase 4 CLI prompt, "Part C — Rehome the
  scrape as a polled job," which rewrites
  `frontend/app/api/local/scrape/route.ts`.
- `docs/nerd-cloud-migration.md:878` — Phase 4 exit criterion (correction C6):
  `grep -rn "node:fs\|NERD_REPO_ROOT\|libDir" frontend/` returns **zero** hits.
  `lib/local-write.ts` is the sole definer of `libDir()`; that criterion already
  forces the module group out in Phase 4, independent of this entry.
- `docs/nerd-stage3-architecture-spec-08-28-26.md:120` — "Phase 4: Python
  service slim + scrape rehome."
- `docs/nerd-stage3-architecture-spec-08-28-26.md:104` — "`grep -rn "node:fs"
  frontend/` returns only `app/api/local/scrape/route.ts` (**rehomed in Phase
  4**)."

Phase 5 also has no exit-criteria block at all, so there was no slot the
deferred Phase 3 criteria could have been moved into. **No phase is renumbered.**
Phase 4 and Phase 5 keep the meanings defined at `nerd-cloud-migration.md:124`.

**Documents corrected in this pass:**

- `docs/nerd-cloud-migration.md` — the two deferred Phase 3 exit criteria (the
  `NEXT_PUBLIC_DISABLE_AUTH` / `NERD_CLOUD_DEMO_LOCAL_WRITE` /
  `isLocalOnlyAllowed` zero-hit grep, and deleting `lib/local-only.ts`) moved
  into the Phase 4 exit criteria unchanged, with a note left at the Phase 3
  location recording the deferral and citing Decision #61. A third criterion was
  added there making the `local-data.ts` / `local-write.ts` deletion explicit.
- `docs/nerd-stage3-architecture-spec-08-28-26.md` — the Phase 3 "What it does"
  paragraph and two "Key changes" bullets annotated to show the local-only
  removal moved to Phase 4. Items relocated, not deleted.
- `frontend/README.md` — two "Phase 5" references corrected to Phase 4.
- `docs/reports/session-handoff-from-claude-09-02-26.md` — its three "Phase 5"
  sections merged into one Phase 4 entry; "Immediate next work" renumbered to
  two items.

**One finding worth recording separately.** `NERD_CLOUD_DEMO_LOCAL_WRITE` was
checked directly rather than assumed: it is **still live**, at
`frontend/lib/local-only.ts:24`, alongside `isLocalOnlyAllowed()` (line 21) and
`NEXT_PUBLIC_DISABLE_AUTH` (line 25). None of the three was removed in Phase 3.
All three come out together in Phase 4. Decision #46, which introduced
`NERD_CLOUD_DEMO_LOCAL_WRITE` for the tunneled-demo workflow, is retired at that
point — the workflow it existed for is replaced by a real deployed URL in Phase
5.

---

### 64. PHASE 4 RECON RESOLVED — renderer-deletion scoping, published.json dead import, stale line counts.

**Date:** 2026-09-03
**Status:** Decided
**Source:** `.scratch/verification/phase4-recon-20260903-1133-raw.md`, audited at `71f1de5`
**Corrects:** the "Done in Phase 4" subtitle of Decision #57 (append-only — #57 is
not edited); the stale `api/main.py` figure in
`docs/reports/session-handoff-from-claude-09-02-26.md`; the "1,950-line" phrase
carried in #57's own body.

#### (a) The `nerd_core/generators.py` render-half deletion is a standalone commit, not Phase 4 work.

Decision #57 is tagged **_(PROPOSED — Phase 4)_** and its subtitle says "Done in
Phase 4." That subtitle is wrong and is corrected here, not by editing #57: the
render-half deletion is **not** part of the Phase 4 execution dispatch. It is a
separate, test-covered commit gated on its own review.

The migration plan already says so, and both gates stand:

- `docs/nerd-cloud-migration.md:786` (Phase 4, Part A): "DECISION REQUIRED - stop
  and report, do not act ... Do not delete either renderer."
- `docs/nerd-cloud-migration.md:1115`: the dual renderer "is diagnosed in Phase 4
  but not resolved ... should happen with test coverage, as its own commit, not
  folded into a migration phase."

Phase 4's renderer task is diagnosis-and-report only. The recon has already done
that diagnosis and it holds: nothing reachable from `/ingest/draft` calls the
render half, and `frontend/lib/ncademiPreview.ts` (18,807 bytes) is the shipping
renderer per #57.

Why a standalone commit — recon evidence:

- The render half has callers outside `generators.py`:
  `scripts/migrate_archive_to_products.py` and `scripts/reprocess_redirects.py`
  both import `render_listing_html`, and `tests/unit/test_generators.py:2` imports
  parser and render symbols on one line — two render tests
  (`test_render_with_section_override`, `test_render_without_overrides_regression`)
  come out with it; the five parser tests in that file do not.
- The halves **are** cleanly separable: parser `77-209`, render `212-286`, shared
  dataclasses `30-74`, one bridge line (`generate_ncademi_html`, `285-286`). No
  shared helpers, no shared state.
- `jinja2` and `markupsafe` are render-only, and `generators.py` is their sole
  importer repo-wide — the deletion frees both dependencies and most of
  `templates/`.

#### (b) The `published.json` static import is dead code (Phase 2 residue), and is deleted.

`frontend/lib/published-tables.ts:16` does `import data from "./published.json"`
at build time. This is **not** a deliberate editorial freeze — it is left over
from before the Phase 2 Firestore port.

Evidence (recon):

- The module's runtime accessors (`getAllPublishedProducts`, `getPublishedProduct`,
  `getPublishedVendorResources`, and the rest) have **zero call sites** anywhere in
  `frontend/`.
- All 26 importers of `published-tables.ts` use `import type` — they consume the
  interfaces, not the data.
- All six editor/records "published" route files read Firestore via
  `getPublishedProducts()` from `lib/server/documents-read.ts:99`.
- Both a Firestore **read** path (`documents-read.ts:99`) and a Firestore **write**
  path (`documents.ts` — `DataKind` includes `"published"`) exist for the
  `published` kind.

**Decision:** delete the static import and the module's now-unreachable runtime
half (the `data` import, `PUBLISHED_DATA`, `BY_SLUG`, and the uncalled accessors).
Keep the **type** exports — 26 files depend on them.

`frontend/lib/published.json` the file is **retained for now** as the
pre-migration snapshot. It is removed in the **same commit as the local-only
module group** (`local-data.ts` / `local-only.ts` / `local-write.ts`, per
Decision #62), and only **after the Firestore copy of the `published` document is
confirmed complete and byte-verified**. Until that commit it stays in git as the
rollback artifact, alongside the other `frontend/lib/*.json` snapshots Phase 6
migrates.

This closes the UNVERIFIED question raised in the 2026-09-02 handoff ("UNVERIFIED
whether this is deliberate ... or an integration gap left by Phase 2").

#### (c) Stale line counts, corrected against the recon.

`.scratch/verification/phase4-recon-20260903-1133-raw.md` (at `71f1de5`)
establishes:

- `api/main.py` is **121 lines**, not 373 — Phase 1a already cut it. The
  "373 → ~40" framing is in
  `docs/reports/session-handoff-from-claude-09-02-26.md:60` (corrected in that
  file in this pass). `docs/nerd-cloud-migration.md` states no `main.py` line
  count.
- `nerd_core/generators.py` is **285 lines**, not "1,950"; the render half is
  ~75 lines. The "1,950-line deletion diff" phrase is in Decision #57's body
  (append-only — not edited; corrected here). The handoff says "large deletion
  diff" with no figure; `docs/nerd-cloud-migration.md` states no figure.
- The **~40-line target** for the Python slim is a goal, not a measurement, and is
  unchanged. From 121 it is closer than the plan assumes.

**The `store.py` / `job_store.py` import trap is already resolved — no edit is
pending.** `api/job_store.py` does not exist. `api/store.py:66-73` already carries
the relocated Firestore client init (`db = AsyncClient()` at line 71, guarded by
`if not LOCAL_MODE:`), with an explanatory comment ("Relocated from
api/job_store.py (deleted in the cloud-migration cleanup)"). The only importer of
`store` is `api/main.py:20`; nothing imports `job_store`. The "three-line move"
flagged as pending in `docs/nerd-cloud-migration.md` (Phase 1 constraints) and the
handoff was already done. `api/worker.py`, named in `store.py`'s docstring, is
also gone.

---

### 65. SCRAPE CREDENTIAL SOURCE DECIDED — the rehomed scrape reads passwords from Firestore, not Secret Manager, not at invocation.

**Date:** 2026-09-03
**Status:** Decided
**Source:** `.scratch/verification/passwords-recon-20260903-1209-raw.md`, audited at `20bb3ee`

**DECISION.** The rehomed scrape (Phase 4 Part C, run as a Cloud Run Job) obtains
vendor-review passwords by reading the Firestore `passwords` document
(`nerd_documents/passwords`) directly, using the Job's own runtime service
account. It does **not** read them from Secret Manager, and they are **not**
passed to the Job at invocation time (no `containerOverrides`, no env var, no
argument).

**This closes the open item** previously described in the 2026-09-02 handoff as
*"the scrape script reads password files from disk, so after the filesystem
removal the Next.js route must build and transmit a password index to the Python
service … a conscious credential exposure requiring an explicit decision."*
Nothing is transmitted. The Next.js route builds no index. The Job reads its own
credential source under its own identity.

**Rationale, in order.**

1. **Invocation-time passing is ruled out on documented grounds.** Per
   `docs/cloud-run-jobs-secrets-09-03-26.md`: execution overrides are recorded
   permanently in the immutable Execution resource in plain text, readable by
   anyone who can run `gcloud run jobs executions describe`; the `RunJob` API
   call is audit-classified as **Data Write**, so an override payload may be
   captured in Cloud Logging outside the container's isolated environment; and
   Google's own environment-variable documentation explicitly cautions against
   putting secrets in env vars. Passing the passwords per-execution would be the
   worst of the three options on exposure.

2. **Secret Manager is ruled out on source-of-truth grounds, not security
   grounds.** `passwords` is a live Firestore document kind (`AuxKind` in
   `frontend/lib/server/documents.ts:130`) that the editor writes to through
   `frontend/app/api/local/passwords/route.ts` — created on Candidate import
   (`POST`), removed on promote-to-published (`DELETE`). A Secret Manager copy
   would be a second store with no writer keeping it in sync: an operator
   importing a Candidate would update Firestore while the Secret Manager blob
   silently went stale. One authority is correct here; Secret Manager would
   manufacture a divergence.

3. **Firestore is already a Job dependency.** Phase 4 Part C has the Job writing
   progress to `nerd_scrape_jobs` in Firestore. Reading `nerd_documents/passwords`
   adds no new infrastructure, no new client library, and no new API surface.

**Latent bug this fixes.** `scripts/scrape_ncademi_live.py:186-212`
(`load_added_passwords()`) reads `frontend/lib/passwords.json`. That file has had
no writer since the Phase 2 Firestore port — it is frozen at its 2026-08-27
state, 31 records. Passwords are created once at Candidate import and never
edited or regenerated (`frontend/lib/passwords.ts`), so the Firestore document is
a strict superset of the file: any Candidate imported after 2026-08-27 has a
password that exists in Firestore and **not** in `passwords.json`, and the
current scrape cannot see it. Repointing the Job to Firestore fixes this
independently of the credential-source question.

**IAM consequence.** Because no overrides are passed, the frontend service
account needs only `roles/run.invoker` on the Job, not `roles/run.developer` /
`run.jobs.runWithOverrides`. The Job's **runtime** service account needs a
Firestore read role (`roles/datastore.viewer`, or `roles/datastore.user`)
scoped to the project — deny-all `firestore.rules` does not apply to Admin/SA
access. Neither service account is pinned today — `scripts/deploy.sh` passes no
`--service-account`, so both `nerd-frontend` and `nerd-api` run as the project
default Compute Engine SA. The intended bindings are described in
`docs/nerd-cloud-migration.md:970-982` but are not yet concrete.

**UNVERIFIED — Firestore Data Access audit logging.** Whether Data Access audit
logs are enabled for Firestore in this project is **not determinable from the
repo** (no `auditConfig` or IAM policy is version-controlled here). This matters
because Secret Manager's `AccessSecretVersion` Data Access log is the documented
strong-audit path for credential retrieval, whereas a Firestore `get` on
`nerd_documents/passwords` is only audited if project Data Access logs are on.
This was judged **not** to outweigh the source-of-truth argument in (2), given
the credential value recorded next. If a strong per-access audit trail on these
passwords is later required, enabling Firestore Data Access logs is the
mitigation, not switching stores.

**Credential value — observation, not a decision.** These passwords are generated
deterministically as `<first-four-letters-of-the-product-name><two-digit-year>`
(`frontend/lib/passwords.ts`), lowercased and space-stripped, with a numeric
suffix only on collision. They are created once at import, never regenerated, and
deleted at promote-to-published. Anyone who knows the scheme can derive a
product's password from its public product name. This is recorded here as
context for why the audit-logging tradeoff above is acceptable. Whether a
guessable, low-value, single-purpose preview password is itself an acceptable
design is **not decided by this entry** — it is raised as a separate open
question for a later review.

---

### 66. SCRAPE RUNS LOCALLY — standalone terminal script over Firestore; no Cloud Run Job, no job-trigger route, no in-browser progress UI.
> **Superseded in part by [#71](#71-daily-scrape-from-github-actions--federated-to-google-cloud-retried-and-gated-for-completeness):** the scrape no longer runs only from a local terminal; it also runs daily from GitHub Actions. The standalone script, the passwords read from Firestore (#65) and the three-document write scope stand.
**Date:** 2026-09-03
**Status:** Decided
**Source:** `.scratch/verification/local-scrape-recon-20260903-1252-raw.md` (audited at `a8550b3`);
`docs/firestore-local-auth-09-03-26.md` for the auth analysis.
**Corrects:** the mechanism of Decision #65 (append-only — #65 is not edited); supersedes
"rehome the scrape as a polled Job" from Decision #63 and the Phase 4 Part C / Phase 5
Step 2b plan of record.

#### DECISION — the scrape runs locally.

`scripts/scrape_ncademi_live.py` becomes a standalone Python script the developer runs
from their own terminal. It reads what it needs from Firestore and writes the three
`*-live` documents (`published-live`, `added-live`, `vendors-live`) back to Firestore.
There is **no Cloud Run Job**, **no job-trigger Route Handler**, and **no in-browser
scrape progress UI**.

**What every other user retains, unchanged:** the Stored/Live data-source toggle, the
read-only `*-live` record views, and promote-live ("Update Stored Data"). These read and
write Firestore documents through the existing `lib/server/documents*.ts` path and are
indifferent to what produced the `*-live` documents — a Cloud Run Job, a local script, or
a hand edit all look identical to them.

**What is removed from the frontend:**

- `frontend/app/records/page.tsx` — `handleRetrieveLiveData` (the whole `useCallback`),
  the `isRetrievingLive` state, the "Retrieve Live Data" button, and the `messagesLogRef`
  focus/clear on run.
- `frontend/app/records/(routed)/published/SourceToggle.tsx` — `handleRetrieveLiveData`
  and the "Retrieve Live Data" button.
- Both components' SSE readers (`res.body.getReader()` + the `event:`/`data:` hand-parser).
- `frontend/app/api/local/scrape/route.ts` — **entirely.** There is no `POST /api/local/scrape`.

This also satisfies the Phase 4 exit criterion that `EventSource` /
`text/event-stream` / `ReadableStreamDefaultReader` reach zero hits in `frontend/`, but by
deletion rather than by the "poll every 2 seconds" rewrite the plan describes.

#### SHARED-STATE HAZARD — `liveLog` survives; do not delete it with the scrape.

`liveLog` / `setLiveLog` in `frontend/components/IntegratedListPanel.tsx` (its
`MessagesContext`) is written by **two** paths, not one: the scrape progress reader
(being removed) **and** the promote-live path. `SourceToggle.tsx:103-122`'s
`handleUpdateStoredData` appends entries with `stage: "promote"` (success — "Merged live
… into stored …") and `stage: "promote-error"` (failure) into the same `liveLog`. Those
promote confirmations are the only user-visible outcome of "Update Stored Data".

Deleting `liveLog` / `LiveLogEntry` / the `role="log"` footer render along with the
scrape reader **would break promote confirmations.** The scrape-removal change must keep
`liveLog` (or migrate promote status onto `statusMessage` in the same change).
`isRetrievingLive` has no surviving writer and can be removed; its only remaining reader
is the `ellipsis-animation` on the last `liveLog` row.

#### RELATIONSHIP TO #65.

Decision #65's **conclusion survives**: vendor-review passwords come from the Firestore
`passwords` document, not Secret Manager, and are not transmitted at invocation. Its
**mechanism is superseded**: there is no Cloud Run Job, so no job runtime service
account, no `roles/run.invoker` (or `roles/run.developer`) binding on a job, and no
"act as the job's runtime service account" grant. The script reads
`nerd_documents/passwords` (and `nerd_documents/added`) directly as whatever local
identity it runs as. #65's latent-bug finding — that `frontend/lib/passwords.json` has
had no writer since Phase 2 and the scrape reads a stale copy — still holds and is fixed
the same way: the local script reads passwords from Firestore, not from the file.

#### AUTH DECISION — the client is pinned to the project in code.

The script constructs its Firestore client with an explicit project argument:

```python
firestore.Client(project="edtech-agent-2026")
```

not by relying on environment or `gcloud` resolution.

**Why this is not optional here** (`docs/firestore-local-auth-09-03-26.md` §2): an
explicit constructor argument is the **highest-precedence** layer of project-ID
resolution, above the `GOOGLE_CLOUD_PROJECT` environment variable. Without it, the
standard `google-cloud-firestore` client — which the repo already uses in
`scripts/nerd_documents.py` — falls to `GOOGLE_CLOUD_PROJECT`, and this machine exports
`GOOGLE_CLOUD_PROJECT="acp-vertex-core"` shell-globally for unrelated tooling. That value
would win.

**The critical consequence** (§2, §4): the usual reassurance that "a wrong-project write
fails with a loud 403" assumes the caller holds **no** permissions on the leaked
project. IAM authorizes before Firestore checks resource existence, so a caller with no
access to `acp-vertex-core` gets `PERMISSION_DENIED` and the write is refused. **But the
developer running this script does have access to `acp-vertex-core`.** A leaked write
would therefore **succeed silently into the wrong Firestore database** — no error, no
prompt, wrong data written. The client library performs no pre-flight validation that the
resolved project matches an intended one; it constructs the request with the
highest-precedence identifier and sends it blind.

This is the **third occurrence** of this exact failure mode being designed around in this
project: `frontend/lib/server/firebase-admin.ts` requires `NERD_FIREBASE_PROJECT_ID` and
throws rather than consulting `GOOGLE_CLOUD_PROJECT` ([Decision #51](#51-cloud-architecture-split--nextjs-owns-persistence-and-auth-python-becomes-one-stateless-function-service));
`scripts/nerd_documents.py` takes an explicit `--project` and its docstring states
"GOOGLE_CLOUD_PROJECT is never consulted"; and now this script.

**No native assertion is available** (§4): neither `google-cloud-firestore` nor
`firebase-admin` offers a documented way to instruct the library to verify that the
resolved project equals an expected string before transmitting. Any such check is
hand-written application code. Explicit pinning at construction is the documented
mechanism; a hand-rolled resolved-project assertion is optional defense-in-depth on top.

#### DESIGN CONSTRAINT — the script's code is the only write boundary.

`docs/firestore-local-auth-09-03-26.md` §5: IAM cannot scope Firestore access below the
**database** level (IAM Conditions can pin `roles/datastore.user` to one database
instance, but not to specific collections or documents), and Firebase Security Rules do
**not** apply to the Admin SDK or to a `google-cloud-firestore` client running with
service-account or ADC credentials — those operate in a "trusted environment" that
bypasses Rules entirely. Whatever identity the script runs as can therefore overwrite
**any** document in the `(default)` database.

Because no platform mechanism can constrain it, the script's own code is the sole
boundary. Binding requirement: **the write path must name the three target document keys
explicitly** (`published-live`, `added-live`, `vendors-live`) and **must not** build or
iterate a computed key list. A bug that produced the wrong key would otherwise overwrite
`published`, `vendors`, `passwords`, or `tracking` with scrape output, with no ETag guard
in the way (the `*-live` documents are outside the If-Match system).

#### OPEN, NOT DECIDED — plain user ADC vs. service-account impersonation.

How the script authenticates is not settled here. Both positions, fairly:

- **Service-account impersonation** (`gcloud auth application-default login
  --impersonate-service-account=…`): narrows the script's blast radius from the
  developer's *full* set of permissions across every project they can touch to
  `roles/datastore.user` on `edtech-agent-2026` alone. The developer needs
  `roles/iam.serviceAccountTokenCreator` on that SA and no direct Firestore permission.
  Cloud Audit Logs then carry dual attribution — the SA as `principalEmail`, the human in
  `serviceAccountDelegationInfo` on the same entry — preserving both machine-identity
  isolation and non-repudiation.
- **Plain user ADC** (`gcloud auth application-default login`): fewer moving parts for a
  single developer — no SA to create, no token-creator grant, no impersonation config in
  the ADC file. Consistent with SRD for a tool one person runs occasionally. The tradeoff
  is that the script inherits the developer's full permissions for its lifetime, and the
  audit log shows only the human (`serviceAccountDelegationInfo` empty).

**Ruled out either way:** downloaded service-account key files. Google's documented
position is that downloaded keys bypass the IAM Credentials API, never expire, and create
lateral-movement risk if the laptop is compromised; impersonation is the documented
replacement.

`roles/datastore.user` is the narrowest workable **predefined** role for whichever
identity ends up holding Firestore access — it carries
`datastore.entities.get`/`list`/`create`/`update`/`delete`. `roles/datastore.viewer` is
narrower but read-only and cannot write the `*-live` documents.

#### LIKELY ANSWER to #65's UNVERIFIED audit-logging item.

Decision #65 recorded as UNVERIFIED whether Firestore Data Access audit logs are enabled
for this project. `docs/firestore-local-auth-09-03-26.md` §6: **Data Access audit logs
are disabled by default across the entire platform** (Admin Activity logs are always on,
but document reads and writes are Data Access events). Under the default configuration, a
script reading two documents and writing three generates **zero** audit-log entries about
the data mutation. Enabling them requires a Google Cloud administrator to turn on Data
Access logging for `firestore.googleapis.com` in the project's IAM Audit Logs config.

This is the **documented platform default**, not a verified fact about
`edtech-agent-2026` — the project could already have Data Access logging enabled. It
still needs a console check. But the default makes "disabled, zero log entries" the
likely current state.

#### FRESHNESS FINDING — `$meta.last_scraped` exists but nothing shows it.

The recon (`.scratch/verification/local-scrape-recon-20260903-1252-raw.md`, Task 3)
establishes: all three `*-live` documents already carry
`$meta = { last_scraped: <ISO-8601 UTC>, total_records, generated_by:
"scrape_ncademi_live.py" }`, written by `scrape_ncademi_live.py:747` /
`write_output()`, and it round-trips into the Firestore document bytes intact. But **no
UI surfaces it.** `lib/server/documents-read.ts`'s `readLiveProducts()` and
`getLiveVendors()` return only `{ products }` / `{ vendors }`, dropping `$meta`. The only
consumer of `last_scraped` is `promote-live/route.ts`, which folds it into the *stored*
document's `snapshot_taken_at` (not displayed).

While the scrape was an in-app button, a user could see when they had last run it. With
no in-app trigger, the live data's age is invisible. Surfacing `$meta.last_scraped` near
the Stored/Live toggle is **required work** for this pivot — it is recorded here as
required, not yet designed.

#### PLAN-OF-RECORD CORRECTION IS A SEPARATE PASS.

This decision invalidates roughly **30 passages** in `docs/nerd-cloud-migration.md` —
Phase 4 Part C in full, the Phase 4 client-handler/accessibility instructions, four Phase
4 exit criteria, Phase 5 Steps 2b and 2c, corrections C4/C9/A2, the architecture diagram,
the `nerd_scrape_jobs` section, and more. Every one is enumerated with line numbers in
the recon artifact (Task 5). That correction pass is deliberately **not** folded into
this entry; it is its own dispatch against `nerd-cloud-migration.md`.

---

### 67. FIRST PRODUCTION DEPLOYMENT — `nerd-api` and `nerd-frontend` live on `edtech-agent-2026`; sign-in and a real Firestore save verified end-to-end.

**Date:** 2026-09-04
**Status:** Done, verified live
**Commits:** 1fcded7 (env-var delimiter fix, already committed); this entry's own commit
(decision log + `scripts/deploy.sh` `firebaseauth.admin` grant)
**Branch:** main

Tonight was the first real deployment of Decision #66's local-scrape architecture via the
repaired `scripts/deploy.sh` (`3911eb8`). Two live incidents were hit and fixed during the
deploy; this entry is the record of the full session and closes the one gap the script
itself still had.

**Timeline.**

1. **First deploy attempt failed.** `nerd-api`'s deploy hit `Permission denied on secret:
   gemini-api-key`. Root cause: a **stale, pre-migration `nerd-api` Cloud Run service**
   still existed from before this migration, carrying dead Cloud Tasks-era env vars
   (`WORKER_URL`, `TASKS_SA`, `QUEUE_NAME`) and a `GEMINI_API_KEY` Secret Manager mount
   that no code in `api/` or `nerd_core/` reads. Fixed by deleting the old service
   (`gcloud run services delete nerd-api`) and letting `deploy.sh` recreate it clean —
   confirmed via `gcloud run services describe` before and after.
2. **Second failure**, `NERD_ALLOWED_EMAILS`' commas colliding with `--update-env-vars`'
   default comma pair-separator (`Bad syntax for dict arg: [r.carr@usu.edu]`). Fixed in
   `1fcded7` using gcloud's `^;^` custom-delimiter syntax. Already committed; not redone
   here.
3. **Full deploy succeeded**: `nerd-api` private (`--no-allow-unauthenticated`,
   `roles/run.invoker` granted to `nerd-frontend-sa`), `nerd-frontend` public. Firestore
   rules and the `nerd_documents.bytes` index exemption both deployed successfully via
   `firebase deploy --only firestore:rules,firestore:indexes` — the hard precondition
   flagged repeatedly across #65/#66 is now confirmed applied in **production**, not just
   the emulator.
4. **Sign-in failed** with a generic 403 ("This account is not authorized") even for an
   address on `NERD_ALLOWED_EMAILS`. Root cause: `nerd-frontend-sa` had only
   `roles/datastore.user` — nothing granting it permission to call the Firebase Admin
   SDK's `verifyIdToken`/`createSessionCookie` (`lib/server/session.ts`). Fixed by hand:
   ```
   gcloud projects add-iam-policy-binding edtech-agent-2026 \
     --member="serviceAccount:nerd-frontend-sa@edtech-agent-2026.iam.gserviceaccount.com" \
     --role="roles/firebaseauth.admin"
   ```
   Sign-in worked immediately after, no redeploy needed.
5. **Production Firestore was empty** (confirmed via `nerd_documents.py list` returning 0
   documents before this session touched it). Seeded via `nerd_documents.py push --yes`
   against `edtech-agent-2026`, verified byte-identical against all 9 documents.
6. **End-to-end proof:** a real candidate edit was saved through the deployed frontend
   against production Firestore. The full stack — Cloud Run IAM, Firebase session-cookie
   auth, Firestore ETag writes — is confirmed working in production, not just the
   emulator.

**CORRECTION to Decision #61's flagged prediction.** #61's verification section recorded
that `createSessionCookie` succeeded under ADC **without** an explicit
`roles/iam.serviceAccountTokenCreator` grant, and flagged that this "remain[ed] plausible
on a fresh environment" — echoed in `scripts/deploy.sh`'s own comment above the
`datastore.user` grant, which names `roles/iam.serviceAccountTokenCreator` as "the first
thing to try" if session-cookie minting breaks on a dedicated service account. Tonight's
incident (item 4 above) is that exact scenario: a fresh, dedicated `nerd-frontend-sa`, no
prior grant, session-cookie minting failing.

The **prediction that a grant would be needed was correct.** The **specific role named was
not.** `roles/iam.serviceAccountTokenCreator` grants permission to *impersonate another
identity / mint OAuth tokens on its behalf* — a distinct capability from what
`verifyIdToken`/`createSessionCookie` actually require. The role that was actually missing,
and that fixed sign-in immediately, is `roles/firebaseauth.admin`, which grants
`verifyIdToken` and `createSessionCookie` directly. A future reader should not assume #61's
speculative role name was confirmed correct — it was a reasonable guess in the right
direction (some grant was needed), but the wrong specific role.

**FINDING — stale pre-migration Cloud Run services/IAM can persist silently.** Item 1
above is a general finding, not just this incident's root cause: a pre-migration resource
can sit live in a project, undiscovered, until something forces its discovery (here, an
unreadable secret on a fresh deploy). This session's IAM audit, prompted by that discovery,
found the following **still live at the project level** on `edtech-agent-2026`:

- `nerd-tasks-invoker` (a service account): `roles/cloudtasks.enqueuer`,
  `roles/cloudtasks.serviceAgent`, `roles/aiplatform.user`
- The default Compute Engine service account: `roles/cloudtasks.enqueuer`,
  `roles/bigquery.dataEditor`, `roles/storage.admin`

These are **NOT cleaned up by this entry.** They are pre-migration, Cloud Tasks-era
grants with no runtime consumer left in this codebase (matching Decision #59/#62's
"Cloud Tasks deploy plumbing" removal), but project-level IAM cleanup is out of scope for
a single deploy session. Flagged here as a future cleanup item.

**`scripts/deploy.sh` updated in this same pass.** The script now grants
`roles/firebaseauth.admin` to `nerd-frontend-sa`, immediately after the existing
`roles/datastore.user` grant, following the same direct `add-iam-policy-binding` pattern
(no describe-first check — the file's existing grant doesn't use one, and
`add-iam-policy-binding` is itself idempotent). A future fresh-service-account deploy now
reproduces tonight's manual fix automatically rather than requiring it to be rediscovered
via a generic 403.

**Production Firestore is seeded** (9 documents, byte-verified against
`frontend/lib/*.json` — item 5 above) and a real save through the deployed app against
production Firestore has been confirmed (item 6 above).

---

### 68. VENDOR-REVIEW PASSWORDS ARE EDITABLE — atomic server-side writes, PUT endpoint, inline field in both editors.
> **Superseded in part by [#69](#69-mirror-promote--update-stored-data-makes-stored-data-mirror-the-live-site-transactional-previewed-and-confirmed-in-a-modal):** promote-live no longer creates stubs or generates passwords, and its password deletions run inside the promote transaction (D6, D34, D40).
**Date:** 2026-11-02
**Status:** Decided
**Supersedes in part:** #45 — its statement that "a password, once assigned, is only read or created, never edited." The same claim restated later in this log (approx. lines 871–872 and 902 at time of writing) is superseded with it. #45's other decisions stand.
**Commits:** 09daa31 (backend), e1329f7 (Added editor), ab98bd3 (Candidate editor), and the documentation commit that adds this entry.

#### DECISION — passwords can be set by hand.

`PUT /api/local/passwords` sets a product's password to the value given: trimmed, 1–255 characters (matching WordPress's `varchar(255)` `post_password`), creating the row if absent, with no write when the value is unchanged. Both the Added and Candidate editors render `components/PasswordField.tsx`, replacing their read-only Password inputs. Generation is unchanged: `getOrCreatePassword` still creates passwords at candidate import and for promote-live's not_tracked stubs.

**Why:** a stored password can drift from the one actually set on the WordPress page — the 2026-11-02 production scrape failed to unlock Grammarly and Nearpod with the passwords on file — and the scraper can unlock a page only with the password on file. Before this change, the only remedies were a Firestore console edit (which leaves the stored etag stale, reported as CORRUPT by `nerd_documents.py verify`) or a whole-document overwrite via `scripts/write_single_document.py`, either of which could race with the app's then-unguarded writes.

#### WRITE PATH — every app write is one atomic transaction.

All app writes to the `passwords` document go through `mutatePasswords` (`lib/server/passwords-store.ts`), built on `mutateDocument` (`lib/server/documents.ts`): read, modify and write inside one Firestore transaction, which Firestore retries on contention. The modify functions are pure, and timestamps are fixed before the transaction, so a retry produces identical output. If retries are exhausted, the request fails with a 500 rather than silently losing an update. Writers: POST (candidate import), PUT (PasswordField), DELETE (Promote to Published), and promote-live's stub step (one call for all stubs).

This replaces the unguarded read-modify-write the route header had accepted as a known limitation on the grounds that there was one caller. That premise was already false: promote-live was a second writer.

**Considered and rejected:**
- Guarding PUT alone. That stops PUT from overwriting other writers, but not other writers from overwriting an edit, which is the case that matters.
- Client If-Match through `saveGuarded`. Its key type admits only the four DataKind documents, it cannot create an absent document, and no client-side ETag exists for passwords, since every writer is server-side.

**Still outside the guard:** `scripts/nerd_documents.py push` and `scripts/write_single_document.py` write the document directly.

#### SEMANTICS

- A row's `timestamp` now means "last set", not "first created".
- Duplicate password values across products are allowed. The scraper joins by product name, and WordPress does not require uniqueness.
- The field is read-only when the passwords document fails to load, so an unknown stored value cannot be overwritten blind.

#### ACCESSIBILITY

The Save button renders only when the value has changed, immediately after the input in DOM order. Enter saves and Escape reverts. Focus returns to the input when the button unmounts after a save (2.4.3). `aria-invalid` is set after a failed save. Outcomes are announced through the shared status and alert regions. "Saving password…" is set first, so a repeated identical outcome still changes the region's text and is announced (4.1.3).

#### VERIFIED

Typecheck and lint; a pure-function test of `setPassword`; manual browser and VoiceOver checks (macOS 26.7.2, built-in VoiceOver) against the Firestore emulator, covering every write path (PUT, POST, DELETE, promote-live stubs).

#### KNOWN, NOT ADDRESSED

- "Delete" in the Added and Candidate editors leaves the product's password row behind; Promote to Published removes it.
- Rows are keyed by `product_name`, so renaming a product orphans its row.
- `useUnsavedChangesGuard` does not cover the Password field; an unsaved edit is lost on navigation.
- Pressing Escape while a save is in flight reverts the field, but the save still completes; the field then shows the old value against the newly saved one, as an unsaved change.
- Promote-live's password write runs before, not inside, the `promoteLive` transaction, so a failed promote can leave generated passwords behind.
- `frontend/lib/passwords.json`'s `$meta` text still says passwords are never regenerated. It is local seed data and was left unedited.

### 69. MIRROR PROMOTE — "Update Stored Data" makes stored data mirror the live site; transactional, previewed and confirmed in a modal.

**Date:** 2026-11-19
**Status:** Implemented, merged to `main` (28da944) and deployed 2026-11-20 as revision `nerd-frontend-00020-num`. The first production promotes were applied the same day (see "Production rollout").
**Supersedes in part:** #44 — its merge rule ("a stored record with no live counterpart is kept, a live-only record is appended") and its rationale that a merge protects against incomplete scrapes. #68 — its listing of "promote-live's stub step" as a password writer and a password generator, and its known issue that promote-live's password write runs outside the promote transaction. #44's routing and #68's other decisions stand.
**Authoritative detail:** `docs/mirror-promote-plan-11-02-26.md`, §3 (decisions D1–D55, case tables §3.2–3.4, run-record format §3.9, route contract §3.13, step 6 rulings §3.14). This entry summarizes; the plan governs.
**Commits (mirror-promote):** scraper run record 5564a65; planner 00b11a4, e538930, 62162db; document layer 66b7818, bef6eed; decision module 28b40e7, 43aa2b4; route 321b01b; Messages panel 75efd32; modal 24766e7; SourceToggle 4ad1b6d; end-to-end test f069944; plan updates 83db7a6, 76ce91a and others. Full list: `git log --oneline 00b11a4^..f069944`. Related: legacy /editor retired (D21) on `retire-legacy-editor` (cc0531e); deploy script rebuilt on `deploy-script` (03d81a8).

#### DECISION — stored data mirrors the live site.

A promote makes the stored Added, Published or Vendors document match what the latest full scrape found on ncademi.org. A stored record stays only if the scrape identified it or could not check it (D1). Records confirmed gone are deleted; records that could not be checked (fetch or parse errors, protected vendor pages, incomplete discovery) are left untouched and reported. Every case is in the §3.2–3.4 tables.

**Why:** N.E.R.D. is not in daily use, so stored data drifts from the site. The conservative merge of #44 could never remove anything, so drift only accumulated. Its premise, that a merge protects against an incomplete scrape, is now met directly: deletions require complete discovery (D15) and a full run (D18).

#### HOW IT IS MADE SAFE

- **Scraper run record (§3.9, D10, D16, D18):** every scrape writes per-URL outcomes and discovery completeness into all three live snapshots in one atomic batch. Targeted runs are gone.
- **Pure planner (D2):** `frontend/lib/mirror-planner.ts` decides every case from the tables, refuses on invariant violations (D24–D29), and is unit-tested row by row.
- **One transaction (D8, D30, D31):** the promote reads seven documents (the category's stored document, the other three stored documents, the live snapshot, passwords and tracking) and writes up to four, through `transactDocuments`, with the rolling backup kept for every write. A failed promote leaves nothing half-applied.
- **Preview, then confirm (D9, D17, D32):** the route returns a dry-run plan with version tokens for all seven documents; the apply is refused, with a fresh preview, if any document changed in between.
- **Passwords and tracking (D5, D7, D14, D20, D40):** password and tracking rows of deleted records are removed in the same transaction, except where another category still uses the name. No stubs and no generated passwords (D6, D34).
- **Vendors without a URL (D36; amends D23):** a vendor with no directory URL is "not on the site yet": kept, never deleted, never blocking, and reported. A live vendor whose name matches one is held back as a possible duplicate.

#### THE CONFIRMATION MODAL (D9, D42–D55)

"Update Stored Data" opens a native `<dialog>` that loads the preview, lists every deletion, password change, could-not-check record and protected page, and confirms with a specific label ("Delete 16 records and update stored Added"). Conflicts refresh the dialog in place; refusals and errors show without a confirm; an unknown result offers "Preview again" and never retries. Results go to the Messages log with panel-unique keys (D50). The button is enabled whenever the live snapshot exists, even with zero records (D53).

**Accessibility:** h2/h3 structure and real lists; pre-rendered status and alert regions; aria-disabled (not disabled) during apply so focus is never dropped; Escape blocked while applying; a named, keyboard-scrollable body; focus returned to the button on cancel and moved to the Messages log after apply (D51, amending D9); the Messages log named and given a visible focus indicator; the failing emerald focus ring (2.46:1) replaced with blue-700 (6.82:1).

#### VERIFIED

- Unit tests: planner 77, decision module 28, modal logic 38; `transactDocuments` 11 against the emulator.
- Route over HTTP against the emulator (step 5.5): validation, previews matching the planner smoke results, the D32 conflict paths, applies of all three categories with envelope, backup and row-deletion checks.
- End-to-end emulator test (step 7, `tests-ts/promote-e2e.test.ts`): all 23 case-table rows, incomplete discovery, shared names, refusals, both D36 cases, an empty-but-present snapshot, idempotence.
- Browser and VoiceOver (macOS, Chrome) against the emulator: cancel, Escape, conflict, apply with navigation away from a deleted record, Published and Vendors applies, unknown result, keyboard-only, and the D53 button gate.

#### KNOWN, NOT ADDRESSED

- `promoteLive` in `documents.ts` is now unused and overwrites without a version check; remove it.
- The D36 duplicate guard compares `vendor_name` only; a renamed URL-less vendor can slip a duplicate through.
- The full vendor lifecycle (Vendor Candidates, Admin-only promotion) is deferred.
- `session.ts` verifies cookies with `checkRevoked: false`, so a leaked session cookie cannot be revoked before it expires.
- Nested `<main>` landmarks on `/records` category pages; the legacy `/records` page's stubbed "Update Stored Data" button.
- The confirmation modal shows the URL twice for a could-not-check entry that has no name (cosmetic).
- The build log warns that `firebase-admin@14.3.0` requires Node 22 or later, while the image runs Node 20. Production previews and applies ran correctly on it.
- `npm audit` reports 34 vulnerabilities (1 critical) in the frontend dependencies.

#### PRODUCTION ROLLOUT (2026-11-20)

- **Deploy:** built and deployed with the rebuilt `scripts/deploy.sh` (candidate, check, promote): revision `nerd-frontend-00020-num`, image digest `sha256:1647b934fc219b599ccc6ce2d95f02316f09d0b673089d9f3468f71628459df9`. Rollback target: `nerd-frontend-00018-vad`.
- **Scrape (run-record scraper, production):** discovery complete (100 of 100 product URLs, 30 of 30 vendor URLs). Products: 76 public_ok, 21 not_tracked, 1 protected_unlocked, 1 password_rejected (Nearpod), 1 fetch_error (Grammarly). Vendors: 22 public_ok, 8 protected_vendor.
- **Promotes applied, in order:**
  - Added 8 to 3: ABCmouse (not on the site) and four now-public products (CommonLit 360 and three Lexia products, already present in stored Published) removed; 5 password rows removed; Nearpod kept with its password cleared (D5).
  - Published 76 to 76: no content change; the scraper-only `is_protected` field was stripped from all records.
  - Vendors 30 to 30: 22 updated with no content change; the 8 protected vendors left untouched (D22).
- **Safety copy:** a full pre-apply export of all documents was saved locally outside the repository.
- **Open items:** Grammarly's fetch error left its stored record untouched; it is re-checked on the next scrape. Nearpod's stored password was cleared (D5); the correct one is entered through the Added editor's Password field.
### 70. NEXT.JS SECURITY UPGRADE — `next` and `eslint-config-next` 16.2.9 to 16.4.6.

**Date:** 2026-11-20
**Status:** Implemented, merged to `main` (bb0ac5c), deployed and promoted as revision `nerd-frontend-00023-hog`. Rollback target: `nerd-frontend-00020-num`. Updates #69's "currently serving" revision.

#### DECISION

Upgrade `next` and `eslint-config-next` from 16.2.9 to 16.4.6, both pinned exactly in `frontend/package.json`. `npm audit --omit=dev` listed 25 advisories against `next` 16.2.9, five of them critical: remote code execution through the image optimizer (AVIF and SVG inputs), `next/og` `ImageResponse`, `use cache` functions returning typed arrays, and Windows-hosted servers.

**Exposure assessment (a judgment from reading the code, not a confirmed result):** the app has no `ImageResponse`, no `use cache`, no Server Actions, no rewrites and no Edge-runtime routes; the container is Linux; `next/image` is used only for static local icons. The image optimization endpoint exists with default configuration, and its exposure could not be ruled out from the code, so the upgrade was done rather than deferred.

**Result:** audit 24 to 20 vulnerabilities (critical 1 to 0, high 9 to 6). `next`, `postcss` and `sharp` are cleared, and `nanoid` was patched as a side effect. React is unchanged.

#### VERIFIED

- `npm ci`, typecheck, lint, production build and the unit suites (77, 28, 38) on the branch.
- Candidate deploy through Cloud Build under Node 20: install and build succeeded; unauthenticated checks (login 200, records redirect to /login, promote 401) and a signed-in browser check passed.
- Production checks after the promote: the same terminal checks, and a signed-in check of the record counts (Added 3, Published 76, Vendors 30) and the editor icons.

#### KNOWN, NOT ADDRESSED

- `source-map-js` (high, denial of service) is still listed. It is a transitive dependency of the CSS tooling and needs a separate bump of a transitive package.
- `firebase` (browser SDK), `@firebase/firestore` and `@grpc/grpc-js` (high): npm's suggested fix is a downgrade to `firebase@9.14.0`; not followed.
- The `firebase-admin` chain (`uuid`, `protobufjs`, `gaxios` and others, moderate): separate cleanup.
- The image runs Node 20 while `firebase-admin@14.3.0` declares Node 22 or later (a build-log warning). Production runs correctly on Node 20; unchanged.
### 71. DAILY SCRAPE FROM GITHUB ACTIONS — federated to Google Cloud, retried, and gated for completeness.

**Date:** 2026-11-21
**Status:** Implemented and merged to `main` (7cd1145). The probe, the auth check and one manual full run passed on 2026-11-21. The first scheduled run is due 2026-11-22 at 09:17 UTC and has not run yet (see "Known, not addressed").
**Supersedes in part:** #66 — its decision that the scrape runs only from a local terminal. The scrape still runs locally on demand (`python3 scripts/scrape_ncademi_live.py --prod`); #66's other decisions stand: a standalone script, passwords read from Firestore (#65), and writes only to the three live snapshots.
**Related:** #65, #66, #69 (promote). **Authoritative detail:** `docs/mirror-promote-plan-11-02-26.md` section 8 (Option A), not yet updated to say it was built.
**Commits (main):** scraper retries 82c781a; probe 593d677 (workflow removed again in 59ff8a1); workflow 4640841; unbuffered logs ec8f037; schedule f35eb34. Merges 41a5b69, 673861c, 46bd236, 6a63b05, 7cd1145. Setup reports are kept locally under `.scratch/verification/` (wif-recon, wif-create, scrape-workflow, scrape-cron).

#### DECISION — scrape every day from a GitHub-hosted runner.

`.github/workflows/scrape-ncademi.yml` runs `scripts/scrape_ncademi_live.py --prod` daily at 09:17 UTC (02:17 Utah in winter, 03:17 in summer) and on demand. It writes only the three live snapshots (`nerd_documents/published-live`, `added-live`, `vendors-live`). It never changes stored data, and promotes stay manual through the D9 modal.

**Why:** N.E.R.D. sits idle between sprints, so stored data drifts from the site. A fresh snapshot every day keeps the promote preview current without anyone running the scraper. A GitHub Actions workflow was chosen over a UI-triggered Cloud Run Job (plan section 8, Option B) because it needs no Admin role, no server route and no progress UI, and costs essentially nothing. Accuracy and completeness take priority over speed throughout.

#### HOW IT IS MADE SAFE

- **Reachability was proven first.** A throwaway probe workflow (since removed) ran on an Azure runner: the REST product list returned 100 items, 25 of 25 sampled public pages returned 200, and one password unlock succeeded, with no challenge pages. The site answers as nginx with no Cloudflare in front. The first full run used an AWS runner and was complete as well, so both address ranges have worked.
- **No key files.** Workload Identity Federation: pool `github-pool` and OIDC provider `github-provider` in project `edtech-agent-2026`. The provider condition accepts only repository `wyattever/nerd` with repository id `1271513145`, ref `refs/heads/main`, and this exact workflow file. Service account `nerd-scraper` holds `roles/datastore.user` (project-wide; IAM cannot scope Firestore to three documents, the #66 caveat) and has no keys. Only the `wyattever/nerd` principal set may impersonate it. The organization has no policy blocking this. The rollback sequence is in the `wif-create` report.
- **Least privilege and pinning.** The workflow's permissions are `contents: read` and `id-token: write`. It uses no repository secrets and no third-party actions beyond `actions/checkout` v7.0.1 and `google-github-actions/auth` v3.0.0, both pinned to full commit SHAs (126 and 449 days old when chosen). The runner image is `ubuntu-24.04` (Python 3.12), with exact dependency pins and `constraints.txt`. Runs cannot overlap, and the timeout is 120 minutes.
- **Retries that cannot corrupt anything.** The scraper writes once, at the very end, in one batch. A run that exits with an error therefore writes nothing, so the workflow re-runs a failed scrape up to 3 times, 15 minutes apart.
- **Scraper hardening.** Every GET retries transient failures (timeouts, connection errors, HTTP 408, 429, 500, 502, 503, 504) up to three times after 5, 20 and 60 seconds, honoring `Retry-After` up to 120 seconds. After the last attempt the result is exactly what it was before. 403 and 404 are never retried, and the password POST is never retried. If 5 consecutive requests exhaust their retries, the run exits non-zero without writing, so an outage cannot replace the last good snapshot with an empty one. Scraper tests went from 41 to 67.
- **Completeness gate.** After a successful scrape, the job fails (and GitHub emails according to the owner's settings) if discovery was incomplete, any page ended `fetch_error` or `parse_error`, fewer than three snapshots were saved, or the "Process complete" line is missing. The snapshot stays in place, and the planner refuses deletions on an incomplete run (D15). A step summary lists discovery, saved snapshots, retries, per-status counts and gaps. Data states such as `password_rejected`, `no_password` and `not_tracked` are not gaps.
- **Interaction with promotes.** A scrape landing between a promote preview and its apply is refused by the D32 version tokens, which refresh the preview. A promote consumes its snapshot, and the next scrape recreates it, so "Update Stored Data" is enabled daily (D53).
- **Provenance and logs.** `updated_by` reads `github-actions`. Output is unbuffered, so log lines stay in order and survive a timeout kill. The repository is public, so run logs are public: they list product URLs with per-URL outcomes (including `password_rejected` and `no_password`) but never a password, cookie or credential.

#### VERIFIED

- Local: 24 static workflow assertions; eight stub scenarios (clean, incomplete discovery, `fetch_error`, `parse_error`, retry then success, three failures, missing snapshot line, missing discovery line); extracted scripts checked byte-identical before and after each change; the dependency set installed and imported cleanly in a scratch Python 3.12 environment.
- GitHub: an `auth-check` run (reads `nerd_documents/added`, writes nothing) confirmed the whole federation chain end to end. A manual `full` run succeeded on attempt 1 in about two minutes: discovery complete (100 of 100 product URLs, 30 of 30 vendor URLs), no retries needed, 76 published, 1 added and 22 vendors records saved, gate passed with no gaps.
- Outcomes of that run: 98 `public_ok` (76 products and 22 vendors), 21 `not_tracked`, 8 `protected_vendor`, 1 `protected_unlocked` (Newsela Student Platform), 2 `password_rejected` (Grammarly and Nearpod).

#### KNOWN, NOT ADDRESSED

- **The first scheduled run has not happened.** It is the confirmation that GitHub's token for a scheduled run carries the same `ref` and `workflow_ref` as a manual run, which the provider condition requires. If the scheduled run fails at the Authenticate step, that is the cause to check.
- **Schedules in public repositories may be disabled** after 60 days without repository activity (the current rule is unverified). If the Actions tab shows the schedule disabled, re-enable it.
- **Failure emails depend on GitHub notification settings** for failed workflows.
- **Grammarly and Nearpod stay `password_rejected` every day** until their correct passwords are entered in the Added editor (Nearpod's was cleared by the first production promote, D5). This is data, not a scrape gap.
- `nerd-scraper`'s Firestore role is database-wide. An in-app page to run the scrape or change its time is deferred; it needs the Admin role first, and the time would have to live in a Firestore setting because the federation trusts one exact workflow file.
- `beautifulsoup4` is not pinned in `requirements.txt` (the workflow pins 4.15.0).
- `.github/workflows/eval.yml` pre-dates this work and has not been reviewed.
- Plan section 8 still describes the options and does not yet say Option A was built.

### 73. BULK CANDIDATE IMPORT — preview and apply in one transaction, fed by concatenated research outputs.

**Date:** 2026-11-23
**Status:** Implemented on branch `feat/bulk-candidate-import` (not yet merged or deployed). Browser and VoiceOver check passed on 2026-11-23.
**Related:** #65 (passwords in Firestore), #68 (editable passwords), #69 (mirror promote: transactDocuments and version tokens).
**Authoritative detail:** `docs/NERD_System_Architecture.md` §3.G; tests in `docs/TESTING.md` ("Bulk Candidate import (node:test)").
**Commits (branch):** parser 3f661d4; incomplete-JSON wording 9f91c85; decision 0032635; route and emulator test 546dd5b; dialog 2ac4c32; singular wording bbbb13f; docs eb5bd3f. Reports are kept locally under `.scratch/verification/` (bulk-import-1 to bulk-import-5b).

#### CONTEXT

Candidate research moved out of the Gemini Gem (`prompts/GEM-instructions.txt`, Markdown output, consumed by the retired Python Import Data service) into the **Candidate Researcher**, a Claude Project whose instructions are `prompts/candidate-research-instructions.md`. It researches one product per run and returns one product record as a single fenced JSON code block. Researchers run several chats in parallel tabs. The only intake path was **Import Candidate**, one pasted record at a time, held unsaved in the editor until Save, with its password created before the save.

#### DECISION — paste many research outputs, preview them against stored data, then apply the selection in one transaction.

On `/editor/candidates`, **Bulk Import Candidates** opens a dialog. The researcher pastes the concatenated outputs (bare records, arrays, or a `nerd-candidate-batch` v1 envelope, with or without code fences; at most 25 records and 500 KB). **Check** calls `POST /api/local/candidate-import` in preview mode: one `transactDocuments` read of `candidate`, `tracking`, `passwords`, `added` and `published` produces a per-record status and the documents' version tokens. **Import** sends the selected slugs with those tokens; the same pure decision (`decideCandidateImport`) runs again inside one transaction and writes `candidate`, `tracking` and, when needed, `passwords` together. Any changed token returns 409 with a fresh preview and nothing written.

Per-record status:
- **Blocked**: a paste error, a missing slug, a schema error, or an exact duplicate (same slug, product name or normalized website) of a record in Candidates, Added or Published, or of an earlier record in the same paste.
- **Warning**: a normalized (changed) slug, a schema warning, or a near-name match.
- **Ready**: otherwise.

**Defaults:**
- **Direct write.** Apply writes to Firestore at once; there is no unsaved client-side stage. The editor refuses to open the dialog while it has unsaved edits, and reloads from the server afterwards.
- **A second footer button.** The single Import Candidate path and `ImportJsonModal` are unchanged; both now share `applyBoilerplateDefaults`.
- **Unknown fields are kept, with a warning**, as `validateProductRecord` already does.
- **Tracking status Gathering** for every imported record, as the single import does.
- **Passwords are created only on apply**, in the same transaction, and only for products that have no row yet.

#### ALTERNATIVES REJECTED

- **Batching inside the Candidate Researcher** (many products per chat). Rejected: one product per run keeps each research context small and each output reviewable, and parallel tabs already give throughput.
- **A command-line-only importer.** Rejected: researchers work in the browser, and the preview, the per-record selection and the accessible feedback belong in the editor. The pure decision module stays callable from a script later if needed.
- **A client-side, unsaved import with passwords created before the save** (extending Import Candidate to many records). Rejected: passwords would be written for records that might never be saved, a large unsaved batch is easy to lose, and the three documents would be written by separate requests with no shared concurrency guard.

#### CONSEQUENCES

- **No link checking at import.** URLs in pasted records are not fetched or validated (the Python liveness and redirect checks were removed with the Python service on 2026-11-22); reviewers verify them in the editor, as with the single import. The Candidate Researcher's failed-fetch rule can cite a URL it could not open, and nothing in the record marks which ones.
- **Exact-match duplicate detection only.** Slug, product name and normalized website must match exactly to block. Near names only warn, so a renamed or differently spelled product can still be imported twice.
- **Stale Gem material stays for now.** `prompts/GEM-instructions.txt` and the Python-era documentation (§3.A and §7 of the architecture doc, #38's file move, the August session handoff) stay until the Python-removal docs stage rewrites or retires them.
- The emulator end-to-end test overwrites emulator documents; the emulator must be restarted from `emulator-data` after it runs.

#### VERIFIED

- Unit tests: `candidate-import-parse` 14 of 14 and `candidate-import-decide` 14 of 14 (node:test, no Firestore). Emulator end-to-end `candidate-import-e2e` 5 of 5 (preview, apply, stale-token conflict, blocked selection, repeat import). `promote-mirror` 28 of 28 and `promote-ui` 40 of 40 unchanged.
- Typecheck clean at every step; lint clean on the files changed by the dialog and by the singular-wording fix. Browser and VoiceOver checklist (nine items, including 200% and 400% zoom and keyboard-only use) passed on 2026-11-23.

#### KNOWN, NOT ADDRESSED

- A record with a missing closing bracket ends the scan: everything pasted after it is not read. The Check results say so, and the researcher re-pastes the rest.
- An ACR found only on an excluded domain (`psdschools.org`, `railslibraries.org`) leaves `acr_reports` empty with no signal to the reviewer that one exists elsewhere (seen with i-Ready Inform). Marking it needs a new record field.
- Phone numbers have nowhere to go (`support_contacts.type` allows only `email` and `url`), and `PublishedAcrReport` has no field for who prepared a report.
- Retiring the single Import Candidate, and restricting bulk import to Admins once that role exists, are open. For now anyone on the sign-in allowlist can run it.
- The emulator end-to-end test's `design:` citations name sections of the design document "N.E.R.D. Bulk Candidate Import", which is not in the repository; the citations were not checked against it.
- Not yet merged to `main`, deployed, or used on production data.
## #74 — Push Candidates to AppSheet; one Import Candidates button (2026-12-15)

Status: Accepted. Supersedes the open item in the bulk Candidate import entry ("Retiring the single Import Candidate ... are open").

Context
Team members continue to work in AppSheet. NERD needed a one-way path to give them the Candidates researched in NERD, and the Candidates footer had two overlapping import controls.

Decision
1. Push to AppSheet. On /editor/candidates, "Push to AppSheet" reads the saved Candidates and adds them to the AppSheet app the user names by App Id and API key, both entered per use and never stored or logged. Check (read-only) shows the target app (App Id tail, Product row count, Status values), runs a column check on every table the push would write, and lists what will be added and skipped. Push adds only products not already in the app by name or by website (AppSheet Url columns are read from their {"Url","LinkText"} form), refuses to write when a NERD-pushed product is incomplete in the app, marks each pushed Product row's Notes with "Pushed from NERD on <America/Denver date>. Vendor: <name or unknown>.", and returns every created Row ID for cleanup. Validated against the AppSheet test copy: the 17-product push of 2026-12-15 wrote 78 rows with no list mismatches.
2. One import control. The single-record "Import Candidate" (ImportJsonModal, unsaved import into the editor) is retired, and "Bulk Import Candidates" is renamed "Import Candidates". POST /api/local/passwords, used only by single import, is removed.

Consequences
- Any key holder can push to any AppSheet app, including live; the target is chosen by the App Id and key. The live app's owner controls live keys.
- Accepted losses from retiring single import: no import of a product matching an existing Candidate, Added or Published record by name or website (re-researching a listed product should become its own update feature); no import with unsaved edits; records are stored at import rather than held for review.
- AppSheet answers an unknown App Id with HTTP 400 ("App with id ... not found"), mapped to the not-found message.