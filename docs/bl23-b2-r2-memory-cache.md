# BL23-B2 - Incremental private photo resources

Base: ea4870da447f8251cb12f156185ab55bd16ee4a3.
Branch: release/bl23-b2. Local implementation only; no staging, commit, deployment, migrations, provider calls or actual R2 operations.

## Scope and authorization boundary

Only app/chat/[id]/page.tsx, lib/photo-playback.ts, lib/photo-memory-cache.ts, tests/helpers/bl23-r2-cost-fixture.cjs, tests/helpers/bl23-b1-photo-effect-baseline.cjs, tests/bl23-r2-memory-cache-focused.test.cjs, tests/bl23-r2-history-incremental-focused.test.cjs and this document are candidates.
Endpoints, storage implementations, payments, inventory, rights, migrations and existing test assertions remain unchanged.

Each chat view owns an explicit manager. Its context includes owner, character, sessionVersion, explicit reload, visibility epoch, authentication status and loading state. There is no module singleton or sharing between independently created contexts.
Consumers within that manager share in-flight work by exact canonical photo reference, including original/preview variant. The last consumer cancels unused work. History reconciliation retains resources still referenced, removes others, and does not destroy the manager just because a message was appended.
The same canonical reference occurring in history and an offer is reconciled once after offer metadata resolves. The context and request signal guard late offer results.

A retained blob is hidden during revalidation. prepareAuthorizedPhoto performs an authenticated no-store delivery POST; only a proxy descriptor whose reference exactly equals the requested canonical reference can authorize reuse.
Signed descriptors currently do not contain a canonical reference/variant binding that the client can independently compare with the requested reference. They therefore cannot authorize cached-byte reuse. Their established fresh-download and one-renewal behavior remains available, without extra descriptors within that download attempt.
A historical delivery-endpoint 404 is not an authorization grant: it permits only the previous authenticated canonical GET fallback, never reuse.
Signed URLs exist only in the ephemeral prepared-download closure. They are not retained as cache identity or persisted.
All existing HTTP cache, redirect and credential protections remain; no HTTP cache or public cache is added.

## Invalidation and resource lifetime

User/character/session changes, explicit reload, auth/loading changes, visibility changes and unmount replace or invalidate the context.
The visible photo and offer-metadata state is tagged with the context key, preventing a render from showing old-context state before effect cleanup.
The visibility listener invalidates synchronously, removes visible resource references and revokes URLs; returning to the page requires fresh authorization/download.
Revalidation failures drop retained bytes and revoke their object URLs. Pending successes verify entry identity and abort state before publishing. Removing and recreating the same reference cannot let an old promise publish into the new entry.
One consumer cancellation does not abort an entry still used by another consumer in the same manager. Invalidation/disposal aborts all entries. Reservations remain counted until an in-flight promise settles; they are not released early merely because cancellation was requested.
The actual React19 StrictMode test executes the extracted production hook fragment with real React DOM and the existing auxiliary jsdom installation. It exercises setup/cleanup/setup, visibility and unmount.

Accepted limitation: remote permission changes have no immediate server-to-browser notification. No instantaneous revocation of pixels already visible is certified. Reuse requires a fresh authorization check; denial/uncertainty hides and releases the resource. No TTL grants extended permission, and B2 does not add polling or change server contracts.
An HTTP authorization check is a point-in-time decision, not a persistent permission token. Local synthetic checks are not live Telegram/Turso/R2 E2E certification.

## Memory contract

Limits are fixed in code: 32 entries, 32 MiB retained Blob bytes plus pending payload reservations, at most two active downloads, and a 16 MiB maximum reservation per image.
The scheduler reserves the full per-image ceiling before calling the downloader; it transfers that reservation to the accepted Blob size before scheduling more work.
Queued work and descriptor queries do not start unlimited image downloads. Duplicate references do not reserve twice.
If the remaining budget cannot admit a download after active transfers finish, it fails closed and the existing recovery UI remains available. There is no automatic eviction of a displayed resource, repeated-fetch loop, disk cache, localStorage or IndexedDB use.
Removing resources or disposing a manager revokes URLs and releases retained bytes. Aborted transfers retain their logical reservation until settlement.
These are per-manager payload accounting limits, not a bound on total browser/process RSS: stream chunks, temporary copies, React, image decoding, SDK/transport state and an aborting old context can consume additional transient memory. Tests do not claim a process-wide memory ceiling.

## Measurements and comparison

Counters distinguish attempted GET/HEAD/PUT, accepted object bytes, consumed R2 response-body bytes, descriptor POSTs, actual SQL authorization-key queries, all fixture SQL queries, and bytes delivered into client Blob URLs.
authorizationQueries counts the actual SELECT a.original_key,a.preview_key authorization statements. sqlQueries additionally includes epoch/pool/read queries; neither field claims every SQL statement is an authorization query.
Seeded fixture objects are not counted as runtime PUTs. No traffic frequency, billing total, CDN hit ratio or dollar saving is inferred.

| Scenario | Historical B1 | Optimized B2 |
| --- | --- | --- |
| B1-01: two photos, then append one | 5 GET, 115 R2/body/client bytes, 5 descriptors, 10 authorization queries, 25 total SQL queries | 3 GET, 69 R2/body/client bytes, 5 descriptors, 8 authorization queries, 21 total SQL queries |
| B1-02: independent equivalent consumers | 2 GET, 46 bytes, 2 descriptors, 4 authorization queries | 1 shared GET, 23 bytes, 1 descriptor, 2 authorization queries |
| B1-03: isolation | Historical assertions preserved | Unauthorized R2 GET=0; separate contexts do not share resources; late user/character responses, session changes and auth failure covered |
| B1-04 through B1-06 | Storage baseline remains versioned | Storage suites not rerun; storage code unchanged |
| B1-07: audio transfer duplication | Historical audio assertion remains in client B1 suite | Unchanged and rerun as part of that requested suite |

HEAD=0, PUT=0, LIST=0 and DELETE=0 in the optimized photo scenarios. Signed delivery can perform HEAD through the existing server; the proxy measurements do not establish that all application delivery has zero HEAD.
B1-02 equivalence means two consumers of the same explicitly owned manager, not two users or independently constructed manager instances.

## Historical provenance

The B1 test file and its assertions are unchanged.
The historical fixture stores the exact photoRequestSignature initializer and photo useEffect callback from app/chat/[id]/page.tsx at ea4870da447f8251cb12f156185ab55bd16ee4a3.
Source-file SHA-256: 5199ae6b4c33c0314954584dcbf5d5a37b9af28393e15f75e471189e2087487c.
Combined signature + newline + effect SHA-256: 69ec722a6e099b50f4ef9a1b1e9ca337ea3f5e117a72533e8913e13aed9a638e.
The harness checks the fixed commit/source identity and combined hash. The new provenance test independently compares the snapshot with git show of the exact approved commit.
Historical effect execution is explicitly labeled historical; it is not represented as the current optimized component.

## Executed validation

Runtime: portable Node22.23.5. Existing BL23 package versions: 719 matched semantically to the lockfile; no install or version update.
React and React DOM used by the integration test are the actual Project installation (19.3.1). jsdom comes from the pre-existing isolated BL23-A6 auxiliary installation; it is not added to Project dependencies.
The integration test executes the exact production photo-hook fragment, with unrelated page services simulated; it is not a full-page/browser/Telegram E2E test.

Final results:
- tests/bl23-r2-memory-cache-focused.test.cjs: 10/10 PASS, exit0, 5396 ms.
- tests/bl23-r2-history-incremental-focused.test.cjs: 6/6 PASS, exit0, 5706 ms.
- tests/bl23-r2-client-cost-focused.test.cjs: 4/4 PASS, exit0, 3324 ms.
- tests/photo-hybrid-delivery-focused.test.cjs: 37/37 PASS, exit0, 15204 ms.
- tests/photo-commercial-stage1-focused.test.cjs: 34/34 PASS, exit0, 1999 ms.
- Total distinct cases: 91/91 PASS, no failures/cancellations/skips in their final executions.
- Syntax checks of the four affected CJS files: exit0.
- TypeScript5.9.3: exit0, zero diagnostics, 36134 ms, noEmit=true, incremental=false. Its compiler host resolves already installed dependencies without node_modules links or output in the repository.
- Node reports its existing experimental SQLite warning.

Each suite command uses portable Node22 with --require <external-evidence>/network-guard.cjs --test --test-concurrency=1 <suite>.
NODE_PATH contains only the existing Project and BL23-A6 auxiliary node_modules. The child environment uses synthetic temporary profiles and no real credentials. The network guard denies fetch, HTTP, socket, TLS and DNS connection entry points. No project build or installation runs.
The outer safety deadline is120000 ms per suite; no execution timed out.

Execution history is preserved:
1. Memory10/10 passed. The first history execution had5/6 pass and failed only its provenance command with spawnSync git ENOENT because the sanitized PATH omitted Git. Later suites did not run.
2. Adding only the existing Git executable directory to that invocation's temporary PATH allowed history6/6, B1 client4/4 and both existing regressions37/37 and34/34 to pass. No source/test assertion changed for that environment correction.
3. Client-Blob byte accounting was then added to the two new harness paths with explicit assertions. Only the two new suites were rerun:10/10 and6/6. Production sources and existing-suite paths remained unchanged.
Full logs, commands, hashes, patch and integrity results are delivered together in the external BL23-B2 evidence directory.

## Remaining boundaries

No storage optimization, SDK retry change, deletion policy, retention change, deduplicated generation, payment change or B3 work is included.
Memory tests with synthetic prepared Blob downloads isolate reservation logic; production-format validation is exercised separately by integration and the existing playback regressions.
Actual R2 privacy, Turso behavior, AWS retry middleware, real Telegram authentication, deployed multi-version recovery, B09/B10 external certification and billing remain outside this local validation.


## Corrective review: pending authorization and explicit memory recovery

This section supersedes the earlier descriptions where they imply that hiding an entry alone invalidates an already pending job, or that a generic reload always recovers every memory-limited reference. Earlier validation evidence remains historical and is not rewritten.

### Confirmed before correction

A deterministic barrier held the original GET after its descriptor and content authorization had completed. The fixture revoked the grant, then called retain and reconcile before releasing the GET. The original code published the old response with only one descriptor: the pending job was shared without distinguishing the new logical invalidation. The reproduction is retained in probe-before.log; it is a confirmed defect, not a passing security regression.

A second local reproduction filled the32-entry limit with33 references. Invalidating and retrying in the same order still excluded reference33. A generic whole-history reload therefore did not establish recovery for the excluded photo.

### Authorization correction

Each entry now has a local revision, the revision of its pending job and its completed revision. retain increments the revision and hides the entry. A second reconcile by the same consumer while its request is pending also invalidates that request's previous permission check. A different consumer joining the same current round still shares its legitimate job.
Old jobs check the captured revision before downloading and before creating an object URL or publishing. If invalidation happens during a GET, the already downloaded Blob may remain hidden for a new authorization check; it cannot be published using the previous check.
A reconcile joining a stale pending job waits for that job and then shares one fresh authorization check. Positive tests hold that second descriptor with another barrier and verify that neither consumer sees a URL before it is released. Denial drops the hidden bytes.
retain without any subsequent reconcile remains hidden; it does not trigger a background retry loop.
These revisions are process-local bookkeeping, not durable authorization tokens, economic leases or database fencing.

### Explicit recovery and limit notification

Object and byte admission limits now notify the owner through onLimit. The page shows a memory-limit status and provides an action bound to the exact canonical reference: Load only this photo (releases others).
This user action starts a fresh view context restricted to the selected reference already present in the current history/offer references. It releases that view's other blobs/URLs and reauthorizes the selected photo. It does not increase limits, delete R2 objects, modify history or rights, or silently evict another consumer's resources.
The individual view clearly states that other photos were released and offers Return to history. Returning is a separate user action; no automatic whole-history retry occurs. Private originals and locked previews both expose recovery controls without removing the existing purchase controls.
A valid image of up to the existing16 MiB download ceiling can fit in this otherwise empty view. Oversized, invalid or unauthorized images remain unavailable under their existing contracts.
The manager unit tests additionally demonstrate explicit selection after object and byte exhaustion. Other consumers' still-referenced entries are retained; the manager does not forcibly evict them.

### Executed corrective validation

Only the two affected suites were executed, with portable Node22.23.5 and existing dependencies under the network guard:
- tests/bl23-r2-memory-cache-focused.test.cjs:16/16 PASS, exit0,7712 ms.
- tests/bl23-r2-history-incremental-focused.test.cjs:7/7 PASS, exit0,7229 ms.
- Total:23/23 PASS, no failures, cancellations, skips or timeouts.
- Existing assertions were preserved; seven cases were appended, including three stale-authorization variants, a positive fresh-authorization barrier, object and byte recovery, and the actual React/UI action flow.
- TypeScript5.9.3: exit0, zero diagnostics, noEmit=true, incremental=false,14127 ms.
- The previous five-to-three GET and two-to-one shared GET assertions still pass in the affected suites. Unauthorized R2 GET remains zero.
- The positive retain-during-download scenario uses one GET and two descriptors: the second descriptor is required after the explicit logical invalidation, not redundant authorization within the same round.
- The UI test loads32 photos, selects the excluded33rd with one additional GET, remains in the individual view without more GETs, then returns to history only after another explicit action.
- Storage, historical B1 client and other playback suites were not rerun; their source paths are unchanged in this correction.
- The experimental SQLite warning remains informational.

Full logs, the before-state snapshot, the corrective delta, consolidated patch, final hashes and integrity report are retained under the external Correction evidence directory. No staging, commit, install, build, external service access or B3 work occurred.
