# BL23-B3 - Offline reconciliation and logical retention

Base: 418542044390f76d2ff001fc535b08c812ee40b1. Branch: release/bl23-b3.
Local implementation only. No remote adapter, SDK, scheduler, deletion, movement, tagging or object modification capability.

## Scope

Six new files: scripts/r2-reference-reconciliation.cjs, scripts/r2-retention-report.cjs, tests/helpers/bl23-r2-retention-fixture.cjs, tests/bl23-r2-reference-reconciliation-focused.test.cjs, tests/bl23-r2-retention-policy-focused.test.cjs and this document.
Existing production, payment, storage, recovery, migration, BL20/B1/B2 files and protected documentation remain unchanged.

The tools consume local SQLite snapshots, JSON inventories and signed capture receipts. They never capture a live database or bucket.
SQLite is opened with DatabaseSync readOnly:true plus query_only and trusted_schema=OFF. The tools apply no migrations or repairs.
The test helper reuses the existing BL20 synthetic schema builder, which reproduces versioned migrations only while constructing brand-new disposable fixtures. These are not production backups or proof of installed production DDL.
Accepted schema fingerprint: 82781914e737ba6951ac1e2db05932f9235d8a0e5ad3b5d5bdfe7dfb2792da73. It identifies the reproduced local BL20/028 fixture. Other schemas disable candidacy; no caller-supplied schema hash bypasses this profile.

## Capture verification and trust boundary

Every receipt binds sourceId, scope digest, exact SQLite/inventory byte hashes, schema hash, capture UUID, nonce, sequence, previous receipt digest and capture interval to an Ed25519 signature.
The trusted public key is supplied explicitly by the operator, not adopted from the inventory or receipt. Fixtures generate disposable synthetic keys only in memory; no private key is written to the project.
This verifies a local simulated capture protocol and the assertions made by its trusted attestor. It does not independently prove that a real Turso/R2 operator paused writers, downloaded actual object bytes, or performed a fresh physical capture. Real capture adapters and verification remain outside B3.

The complete receipt chain must start at sequence1 and remain contiguous. Capture IDs and nonces cannot repeat; editing them without the trusted signature fails verification. Reprocessing a receipt, renaming files or processing them later cannot count as another observation.
Distinct captures may legitimately have identical SQLite and inventory hashes when their contents did not change. Independence is asserted by the trusted capture authority through fresh signed identities and a contiguous chain, not inferred from different filenames.
Repeated identical input tuples are rejected before a second SQL scan.
There is no trust in previous report contents for creating new candidacies: the original verified capture chain must be supplied.

Each receipt must attest writers paused and drained, identical start/end source revision digests, and SQLite/inventory capture timestamps inside the same interval of at most five minutes. Missing or inconsistent temporal evidence disables all candidacies.
All inputs must remain stable during reading; WAL, SHM and journal sidecars are rejected. Exact file hashes are checked again afterwards.
Input roots must be private, with trusted ACLs and no concurrent writers. Existing BL20 path checks reject links/junctions, but portable path checks do not eliminate every hostile TOCTOU race, particularly on Windows. The tools do not certify an adversarial shared input directory.

## Object identity and reference graph

The object key is namespace plus exact storage key; reports expose its digest rather than raw keys.
Verified identity requires the attestor's identityVerified assertion, a content SHA-256, byte count, incarnation identifier and canonical creation timestamp. ETag alone is insufficient.
Incarnation is a protocol field; B3 does not claim R2 provides native object versioning or invent production generation IDs. Missing credible identity protects the object.
A changed identity, missing observation or unproven identity restarts the evaluation period. A new object with identical content does not inherit another object's evaluation age.

References cover:
- photo_assets, access grants, aliases, offer details and photo_pool_members;
- generated_images and photo_offers, including expired or historical references;
- inventory operation keys/results, multimedia snapshots/manifests and verified existing artifacts;
- gift events and gift photo snapshots/manifests/results;
- canonical photo/audio references in history and relevant inventory keys.
Original and preview are separate keys. Audio can resolve through a durable manifest before final publication.
Hashes are consistency evidence, not authority to merge objects, owners or namespaces.
All historical reference protections seen anywhere in the supplied complete chain are preserved even if later rows disappear.
Catalog absence, an expired offer, compensation or failed status never suffices to release a manifest or historical right.

Unknown origins, unresolved aliases/JSON references, contradictory identities, unbounded pending operations, absent referenced objects or unknown schemas protect the scope and disable candidacy.
An unknown provider reference URL in a gift snapshot is not silently discarded as irrelevant. The valid coordinated-gift fixture demonstrates the resulting conservative coverage block.
The B1 partial-upload and concurrent-residual findings are modeled using new valid durable records. Existing test suites are not rerun.

## Classification and thresholds

Published, referenced, pending, recoverable, shared and historically referenced objects are protected. An object can carry several protective tags.
Uncertain objects are protected. Candidate bytes exclude protected, missing, altered and identity-unproven objects.
A logical quarantine candidate must have:
1. Complete coverage and consistent, verified capture lineage.
2. No current or historical reference in the complete chain.
3. Stable proven identity across independent observations.
4. At least30 days of object age and seven days of evaluation since the current identity was first observed continuously.

Age and evaluation are measured at signed capture times, not the report-processing time. Reprocessing an old snapshot cannot advance them.
Quarantine is only an output classification. No remote tags, access changes, moves, deletion commands or automated follow-up are generated.
Candidate bytes are exact integer strings counted once per namespace/key. They are potential bytes for manual review, not measured billing savings or permission to delete.

## Budgets and counters

Defaults:50000 unique objects,250000 rows/references,256 MiB input budget and30000 ms cooperative work budget. Overrides can reduce but never increase these defaults.
At most16 observations are accepted per invocation; larger sets fail closed rather than silently truncating historical protections.
Budgets apply across observations; elapsed-time checks are cooperative and do not forcibly interrupt a single native SQLite operation. Test execution also has an outer120000 ms safety limit.
Database integrity/schema are checked and relevant reference projections are read once per distinct observation. Indexed maps resolve row relationships; there are no per-object HEAD/GET queries.
Exact input rehashing is necessary to verify preservation; its bytes are counted separately from the initial reads.
Counters distinguish remote LIST/HEAD/GET/PUT/DELETE/MOVE (always zero), database opens, SQL statements, rows, reference edges, inventory objects, initial bytes and verification bytes.
There is no polling or scheduled rescanning. Reuse of an externally retained report requires checking its approved hash and unchanged input/schema/policy bindings; this implementation does not automatically trust a report file as a new observation.
Budget exhaustion, incomplete inventories or broken capture chains emit incomplete output with zero candidates.

## Output and operation

API: createReport({current,previous:[...],budget?,now?,clock?}). now/clock are injected by deterministic tests; they do not make old capture timestamps advance.
Each observation specifies database, inventory, receipt and the separately trusted public key.
Optional CLI:
    node scripts/r2-retention-report.cjs /private/input.json /private/reports/report.json /private/reports

The CLI reads configuration only from an explicitly supplied JSON file, never .env or a credential profile. Paths and private rows are not logged.
writeReport permits only a newly issued, unmodified report object, a JSON output and an exclusive new destination outside the repository/deployment directories under an authorized private root. Existing files are never overwritten.
Shared reports contain hashes, permitted reason codes, technical capture IDs, counts and byte estimates. Conversation bodies, prompts, signed URLs, private keys and raw storage keys are not exported.

## Validation

Local validation is recorded in the external BL23-B3 evidence directory. Results are appended only after observing suite completion.
No build, package installation, closed-phase suite, production migration, remote connection or B4 work is authorized or performed.


## Executed local validation

Portable Node v22.23.5. Only the two new suites were executed; no closed-phase suite, TypeScript build, package installation or external service call was needed.
Final run: Execution-a3e34d91-ef90-4cb2-b42a-dc03ffca2bdd.

| Suite | Final result | Exit | Duration |
| --- | --- | --- | --- |
| bl23-r2-reference-reconciliation-focused.test.cjs | 13/13 PASS | 0 | 65469 ms |
| bl23-r2-retention-policy-focused.test.cjs | 16/16 PASS | 0 | 81045 ms |

Total:29/29 PASS, zero failures/cancellations/skips/timeouts. Syntax checks of the five new CJS files exited0.
The final two suites ran as independent processes in parallel; each retained the120000 ms outer limit. Durations include construction of disposable schema fixtures and are not the duration of one reconciliation invocation.
Reports keep the separate30000 ms cooperative processing limit. Node's existing experimental SQLite warning is documented and does not certify libSQL or Windows crash resolution.

Commands:
    <portable-node22> --check <each-new-cjs>
    <portable-node22> --require <external-evidence>/network-guard.cjs --test --test-concurrency=1 tests/bl23-r2-reference-reconciliation-focused.test.cjs
    <portable-node22> --require <external-evidence>/network-guard.cjs --test --test-concurrency=1 tests/bl23-r2-retention-policy-focused.test.cjs

The runner uses synthetic TEMP/profile directories, no real credentials and a guard denying fetch, HTTP, socket, TLS and DNS connection entry points. It stores all logs outside the repository.

Measured synthetic examples:
- One read-only observation:1 SQLite open,107 local SQL statements (including integrity/schema/column checks),4 rows,4 reference edges,2 inventory records,1111720 initial bytes and1111720 verification bytes.
- Two concurrent-generation snapshots:2 opens,214 local SQL statements,16 rows,16 edges,12 inventory records processed across captures;6 current objects,0 candidates,182 protected bytes.
- Two eligible observations:2 opens,214 local SQL statements,8 rows,8 edges,6 inventory records across captures;3 current objects,1 logical candidate/31 bytes,58 protected bytes.
- LIST/HEAD/GET/PUT/DELETE/MOVE:0 for all examples. These are simulated/local measurements, not production traffic or billed savings.

Coverage includes canonical history, aliases, acquired rights, expired offer context, valid durable manifests without catalog rows, partial previews, identical hashes with distinct keys, coordinated gifts, audio, unknown historical origins, unknown/nonempty media columns, schema changes, sidecars, truncation, independent signed captures, replay, forged identifiers, source temporal inconsistency, changing or insufficient identities, age/evaluation thresholds, missing chain links, disappearing rights, budget exhaustion, safe errors and exclusive report destinations.
A malformed signed receipt cannot place untyped timestamps or arbitrary schema strings into the shared report; canonical Ed25519 signature encoding and metadata types are checked before accepting its metadata.

Preparation history is retained rather than counted as passing:
1. The first reference suite had6/12 pass and6 failures. Five came from new synthetic records rejected by actual snapshot/gift coordinator triggers. The fixture was corrected to satisfy those triggers, without disabling or changing them.
2. The sixth expected input_hash_mismatch for a tampered inventory; hash verification was moved before interpreting its JSON.
3. The coordinated-gift scenario explicitly asserts incomplete coverage for its unreviewed provider URL, together with preserved gift protection and zero candidates. It does not manufacture complete provenance.
4. Both suites then passed26/26. Adding the unhandled-media regression produced27/27. Adding signed-metadata privacy regressions produced the final29/29. All earlier execution reports and logs remain available.

The final integrity manifest records all six file hashes, exact Git delta, unchanged tracked sources, frozen release and original repository preservation. No staging or commit was performed.

## Corrective audit: verification and finalization budgets

Initial reads and preservation rehashes use bounded 64 KiB descriptor reads. Each pass has its own cumulative maxInputBytes ceiling across observations: bytesRead counts initial bytes and verificationBytesRead counts rehash bytes; neither can exceed the configured ceiling. Total I/O can therefore reach twice that ceiling. Verification hashes incrementally without retaining another full input buffer.
Each descriptor is checked for regular-file type and size before and after reading. Reads stop at the initial descriptor size, never follow concurrent file growth, and reject changed sizes; growth beyond the remaining pass budget fails with budget_exhausted before reading, or at the post-read check. Shrinkage/short reads fail as input_changed. Checks do not claim to eliminate hostile filesystem races; private input roots and trusted ACLs remain mandatory.
The cooperative deadline is checked at each chunk, after hashing, after the final preservation read, during object classification and sorting, and after report hashing. Exhaustion returns incomplete with candidacy disabled and zero candidates/bytes, discarding partial classification rather than publishing a partially approved list. Native synchronous operations still cannot be forcibly interrupted; this is a checked cooperative deadline, not a hard real-time guarantee.
Deterministic regressions inject clock exhaustion in the last verification read, object classification, sorting and final report hashing, and enlarge an input before/during both initial and verification reads. Existing policy thresholds and assertions are unchanged.
