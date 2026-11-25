# BL23-B4 ? Audio processing and SDK retry characterization

Base: 9bbb078fd9cb70a0f38aa01410a60f8741608a31. Local synthetic validation only.

## Scope

Only audio-storage.ts and audio-operation-adapter.ts change in production. includeBase64 defaults to the prior legacy behavior. The protected adapter opts out before encoding; authentication, ownership, snapshots, manifests, funding, leases, recovery and publication are unchanged.

The current v2 client already receives canonical references without base64. B1-07 measured legacy base64 (60 bytes) plus a 44-byte GET, not current-v2 duplication. B4 removes an unnecessary server re-encoding/allocation; no reduction of current-v2 R2 operations is claimed. TTS still supplies base64 and storage still decodes it to validated WAV bytes. This is not zero-copy audio or elimination of all base64 in the system.

## Tests and counters

A probe wraps only decoded Buffer instances and counts toString('base64') calls. Real protected adapter execution must decode once and re-encode zero times; the default legacy positive control must still re-encode and return base64.

The installed real AWS SDK uses only an injected in-memory requestHandler, static synthetic credentials and a sanitized process environment. Retry configuration and middleware are not overridden. Counts separate application send() invocations, SDK handler attempts/retries, PUT/GET/HEAD/LIST/DELETE, attempted wire bytes, accepted payload bytes and unique object keys. No requests, headers, signed URLs or credential material are logged.

Audio and photo private clients retain maxAttempts:1. The public legacy helper retains its implicit SDK policy. Its effective maxAttempts/retryMode and middleware attempts are recorded under the test environment, not asserted as production configuration. Lost acknowledgement can resend accepted bytes under the public policy; tests characterize this without changing policy or introducing application retries.

Recovery GET/hash checks remain mandatory. An uncertain PUT or provider result cannot trigger new generation, a replacement intent, speculative refund or additional application PUT. Old base64-only playback remains compatible, while a failed canonical URL must not fall back to base64.

## Limits

Synthetic transport results do not certify real R2 behavior, billing, network timing, Telegram E2E or production configuration. The fixture content endpoint reuses real authorization queries with simulated object delivery. No remote calls, dependency installation, build, migration, staging, commit or B5 work.

## Execution evidence

Results, commands, logs, durations, integrity checks and hashes are saved outside the repository only after observing execution. Initial failures remain retained and are not counted as passing.

## Observed validation

Portable Node v22.23.5; installed AWS SDK 3.1161.0, Smithy core 3.41.0 and TypeScript 5.9.3 matched the existing lockfile. No installation or policy change.

| Check | Pass | Exit | Duration |
| --- | --- | --- | --- |
| Final SDK retry suite | 14/14 | 0 | 2680 ms |
| Final audio delivery suite | 8/8 | 0 | 13541 ms |
| Existing audio adapter regression | 16/16 | 0 | 44459 ms |
| Directly affected storage cases | 3/3 | 0 | 2221 ms |
| TypeScript, B2 no-emit checker | zero diagnostics | 0 | 46989 ms |

Total: 41 distinct passed cases. The storage regression selects manifest persistence, the legacy return contract and recovery GET/hash cases; unrelated stream/8 MiB HTTP tests were not rerun. Three new CJS files passed syntax checking. The final two suites were rerun after their measurement counters were refined; unchanged adapter/storage regressions and TypeScript were not repeated.

| Synthetic case | Application / SDK behavior | Bytes / result |
| --- | --- | --- |
| Default legacy versus explicit protected storage | One independent PUT for each of two test operations | 44-byte WAV: legacy constructs 60 base64 characters; protected constructs zero |
| Real protected adapter and current client | 1 TTS, 1 application PUT, 1 authenticated playback GET | 22-byte fixture body, zero base64 payload; SDK middleware not used in this fixture |
| B1-07 compatibility control | Legacy base64 plus canonical URL, then 1 GET | 60 base64 bytes plus 44 GET bytes; deliberately unchanged |
| Private audio/photo retryable PUT/GET and photo HEAD | 1 application send, 1 SDK attempt, zero SDK retries | Failure remains controlled; no application retry |
| Private accepted PUT with lost acknowledgement | 1 PUT attempt; explicit recovery uses 1 GET | 44 accepted bytes and 44 recovered bytes; no second PUT |
| Public helper: two retryable failures then success | 1 application send, 3 SDK attempts, 2 internal retries | 44 application bytes, 132 attempted wire bytes, 44 accepted payload bytes |
| Public helper: accepted PUT with lost acknowledgement | 1 application send, 2 SDK attempts, 1 internal retry | 44 application bytes, 88 wire/accepted bytes, one unique key |
| Interrupted private GET body | 1 application send, 1 SDK attempt, zero retries | 12 bytes yielded before failure, no generation or upload |

The effective public policy was maxAttempts=3 and retryMode=standard in the sanitized fixture environment; both private transports retained maxAttempts=1. This does not certify deployed AWS environment/profile settings. Public retransmission after a lost acknowledgement remains an explicitly documented behavior and risk; changing that legacy policy requires separate approval.

Avoided base64 construction is a processing/allocation improvement. Exact heap usage, RSS, billed savings and a reduction in current-v2 R2 operations were not measured or claimed. The two audio fixture sizes above are different and must not be compared as a bandwidth reduction.

## Retained preparation failures

The first SDK run passed 11 cases. The first audio run had 3 pass and 5 failures before protected execution because TEMP was outside the repository test root required by the existing fixture. Only the runner environment was corrected; all eight assertions/scenarios remained intact.
The first auxiliary TypeScript configuration failed because external React imports resolved to untyped JavaScript and an unnecessary navigation-compatibility declaration was included. Reusing the existing B2 CompilerHost dependency resolver produced zero diagnostics, without changing source or relaxing compiler checks. Both logs/configurations remain in the evidence directory.

Final evidence: C:\Users\user\TabooRealm-Backups\BL21-BL22-Base-7e340f56-3539-47e8-b954-9ca6c6ebd9cd\Evidence\BL23-B4-52bbc589-546f-4ae9-87e1-7c6a87a250e9. Initial and intermediate executions are retained, not counted as additional passing cases. Historical Windows crash 0xC0000005 remains unresolved; these results do not certify real Turso/R2, Telegram E2E or deployment. Existing ESLint debt is unchanged and was not retested.
