# BL23-B1 ? Local R2 operation and byte baseline

Base: c5be47c7a19f70accd3c6815f95626b05a7dc54f. Scope: four new test/documentation files only.
No production changes, dependency installation, remote requests, automatic cleanup, or billing claims.

## Measurement contract

PUT/GET/HEAD count attempted simulated S3 sends; LIST/DELETE remain zero and are not implemented remotely.
Accepted PUT bytes and confirmed responses are separate: lost acknowledgements do not remove accepted objects.
GET bytes count actual consumption of the simulated response body. Provider download bytes are separate from R2.
Stored objects/bytes are fixture inventory, not account metrics. Fixtures seed synthetic content without counting it as a runtime upload.

The production image storage pipeline uses installed Sharp; the private R2 wrappers, catalog SQL, recovery functions and playback modules are executed.
Only SDK transport, provider input and Telegram authentication are simulated. Client tests extract the exact production photo effect and signature using TypeScript AST; they do not duplicate its logic or certify React/Telegram E2E.
SQLite schema and adapters reuse photo-rights-harness. Audio reuses audio-operations-harness including real legacy token consumption and signed synthetic authentication.

## Scenarios and acceptance

- B1-01: characterize N=2 then N=3, including repeated old reference GETs; this is not an efficiency fix.
- B1-02: distinguish existing same-effect deduplication from two independent simultaneous consumers.
- B1-03: unauthorized requests perform no R2 GET; late results cannot cross owner/character or unmounted sessions. Any isolation assertion failure is BLOCKING.
- B1-04: either partial PUT leaves a retained manifest, no catalog publication and no speculative compensation/regeneration.
- B1-05: concurrent identical bytes leave one private catalog asset; residual bytes remain referenced by pending fixture manifests, not deletion candidates.
- B1-06: PUT accepted/lost acknowledgement and catalog committed/lost acknowledgement retain evidence; application recovery uses GET/hash, not another PUT or provider call.
- B1-07: characterize legacy base64 plus canonical URL response and subsequent GET; base64-only compatibility remains unchanged.

## Limitations

The S3Client is simulated: private maxAttempts=1 is asserted, but AWS SDK retry middleware and real network behavior are not executed. Application recovery calls are reported separately; legacy public SDK retry policy is outside this matrix.
No server transport cache, object deletion, retention policy, content-hash reservation or contract change is introduced.
Client storage uses private proxy delivery; the existing signed-delivery tests remain separate. No claim is made about CDN hits or real HEAD volumes.
Session isolation means component cleanup/remount, not real Telegram login or in-place initData rotation. Authenticated reference checks use actual catalog SQL with synthetic identity transport.
Storage-level recovery scenarios do not recertify economic leases, fencing or production Turso. Existing economic assertions are not weakened.
Results and counters are emitted as BL23_B1 JSON diagnostics with synthetic metadata only; prompts, conversations, bytes and signed URLs are not logged.

## Validation results

Final run: Execution-1e8c9bd6-3df4-44ab-816d-e5908ddf5187, Node v22.23.5.
Client suite: 4/4 PASS, exit 0, 3506 ms. Storage suite: 3/3 PASS, exit 0, 4018 ms.
Total: 7/7 PASS, 0 failed/cancelled/skipped. Syntax checks: three CJS files, exit 0.
An expected redundant cost pattern is a characterization success, not a failed assertion or a real cost estimate.

| Scenario | Attempted PUT / accepted bytes | Attempted GET / body bytes | Observation |
| --- | --- | --- | --- |
| B1-01 | 0 / 0 | 2 / 46 initially; 5 / 115 cumulatively | Appending one photo repeats two old GETs; client receives 115 bytes cumulatively. |
| B1-02 | 0 / 0 | 1 / 23 same effect; 2 / 46 independent consumers | Deduplication is limited to the same effect. |
| B1-03 | 0 / 0 | 6 / 69, three bodies accepted | Unauthorized GET=0; late results isolated across simulated user/character changes and unmount/remount. |
| B1-04 | 2 / 70 missing original; 2 / 80 missing preview | 2 / 70 or 80 respectively | One accepted object; manifest retained, no catalog publication. Attempted PUT bytes=150 per variant. |
| B1-05 | 4 / 300 | 0 / 0 | Two provider calls, one catalog entry, four stored objects; two objects absent catalog but manifests retained. |
| B1-06 | 2 / 150 each variant | 4 / 300 each variant | Two explicit application recovery calls; zero application PUT retries; one provider call. |
| B1-07 | 1 / 44 | 1 / 44 | Base64 payload 60 ASCII bytes plus subsequent 44-byte GET; response JSON 316 bytes; one TTS call and one token consumed. |

HEAD/LIST/DELETE attempts are zero throughout these scenarios. This does not imply that the entire application never issues HEAD.
Synthetic provider downloads: 196 bytes per call; B1-05 has two calls / 392 bytes. These are separate from R2 transfer counters.
B1-06 accepted PUTs=2 in both variants; confirmed PUT acknowledgements=1 after PUT acknowledgement loss, or 2 after catalog commit acknowledgement loss. SDK retries=0 in the simulation only; real SDK retries are not certified.
No B1-03 isolation failure occurred in the final tests. This is local synthetic evidence, not authentication E2E certification.

Commands (from the isolated repository, with NODE_PATH pointing to the existing verified BL23 Project/node_modules):

```text
<portable-node-22.23.5> --check tests/helpers/bl23-r2-cost-fixture.cjs
<portable-node-22.23.5> --check tests/bl23-r2-client-cost-focused.test.cjs
<portable-node-22.23.5> --check tests/bl23-r2-storage-cost-focused.test.cjs
<portable-node-22.23.5> --require <evidence>/network-guard.cjs --test --test-concurrency=1 tests/bl23-r2-client-cost-focused.test.cjs
<portable-node-22.23.5> --require <evidence>/network-guard.cjs --test --test-concurrency=1 tests/bl23-r2-storage-cost-focused.test.cjs
```

The runner uses a sanitized environment, synthetic temporary SQLite files, a process-level network guard, and a 120000 ms outer safety deadline. No timeout occurred. Native SQLite emits Node's experimental-feature warning.
Dependency verification matched 719 installed package versions semantically against the BL23 lockfile. One package declares v0.0.10 rather than the lockfile's 0.0.10; these are the same SemVer version. No dependencies were changed or installed.

Preparation history is retained in the external evidence directory: an initial CJS syntax error prevented any suite execution; after fixing that new helper, a missing Smithy import caused two client failures and two cancellations while storage passed 3/3. That harness import was corrected without changing production or weakening assertions. A subsequent run passed 7/7. The final run above followed addition of client byte accounting and a final unchanged-economy assertion in B1-03; it is the reported final evidence.

## Confirmed findings and boundaries

B1-01, B1-02, B1-05 and B1-07 reproduce redundant operations or transfer under the measured synthetic conditions. They do not quantify billed costs, establish traffic frequency, or implement optimizations.
B1-04 and B1-06 preserve storage evidence and recover conservatively; absence from the catalog alone does not authorize deletion. A pending manifest is relevant recovery evidence.
Economic snapshots remain unchanged in photo scenarios; B1-07 asserts the existing single-token audio consumption. These storage tests do not replace existing end-to-end payment, lease or refund regressions.
No production change or B2 work is included. Real Turso/R2, AWS SDK retry behavior, live Telegram session rotation, browser E2E and billing remain unverified.
