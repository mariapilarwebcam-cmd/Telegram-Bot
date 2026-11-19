# BL17 local delivery contract

Local implementation only. Migration 027 has NOT been applied to production.
No scheduler, deployment configuration, provider or economic ledger is added.

## Preconditions and activation

Check fresh production DDL against the schema-only reference before approval.
Stop and drain ALL old support webhooks and commission notification writers before 027.
The additive migration preserves support_conversations, 006 and its existing switches.
It captures MAX(notification.id) and MAX(commission.id) as conservative historical boundaries.
No historical delivery is reconstructed. Existing pending/sending/failed rows are not requeued.
027 rejects old 006 sending claims; historical writers must not coexist with the new protocol.
Local proof: candidate guards tested before inclusion, then actual economic processor regressions.

SUPPORT_AGENT_IDS: comma-separated explicit human Telegram IDs, no IDs in source.
SUPPORT_DELIVERY_OPERATIONS_ENABLED: literal true opt-in, default OFF.
REFERRAL_DELIVERY_OPERATIONS_ENABLED: literal true opt-in, default OFF.
Neither variable overrides referral_notification_state.enabled or its activation boundary.
Missing/partial/mismatched 027 or absent Redis rejects new admission. No fallback to legacy send.
UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN reuse existing infrastructure.
5/minute and 20/hour use one atomic Redis EVAL, server TIME and separate user/agent namespaces.
Duplicate stable Redis members do not consume another admission; durable replay is checked first.
Redis failure may conservatively retain an admission without a committed operation; never grants extra quota.

## Delivery and privacy

Original Telegram identities and immutable metadata are persisted before external work.
A start is committed before each HTTP call. Lease 120s, admission 45s, Telegram timeout 8s.
Only a validated Telegram acknowledgement proves acceptance, never reading by the recipient.
forward_message/send_message validate chat and message ID; copy_message validates MessageId.
Each effect has its own identity and at most five claims. Only confirmed 429 rejection retries,
with persisted server retry_after/backoff; known permanent rejection ends failed.
Timeout, ambiguous response, lost ACK/SQL commit or expired started lease stays uncertain.
No automatic uncertain resend, economic movement, refund or guessed success.
Expired claims without external start can resume with a new fence.

No duplicate message text/caption, downloaded attachment, file URL or prompt is stored.
Recovery copies/forwards the original Telegram reference; deleted/protected sources can fail.
Agent reply target comes from a confirmed bot/chat/message association, never agent-supplied user IDs.
An old association without proven bot/chat context requires manual review; no automatic binding.
The welcome command is bounded informational output; it does not confirm a support delivery.

## Recovery and retention

POST /api/support/webhook/recover (also /recover in the ASGI app), Authorization: Bearer CRON_SECRET,
JSON {"operation_id":"existing UUID v4"}. No new intent is admitted. It returns minimized step states.
This is a manual/internal hook, not an active scheduled task. Only existing safe work can run.
Agent authorization, current bot/chat configuration and existing commission switches are revalidated.
Uncertain older than 30 days is flagged review_due on inspection; no automatic resend or mutation.
90 days is a proposed retention review horizon, not an implemented deletion policy.
No automatic deletion, including historical support or economic evidence.

For rollback, stop/drain new writers and leave new admission OFF. Keep 027 and its guards installed.
Do not roll back to old webhook senders: their lack of durable delivery can duplicate effects.
Use a compatible reader/recovery version. Uncertain messages remain for review.
Old helper functions retained for historical compatibility tests are not runtime consumers;
027 rejects their claims and current webhook/cron call sites exclusively use the new adapter.

## Still required before production

Fresh DDL, backup/authorized migration, coordinated writer shutdown, schema signatures,
Redis/Telegram E2E, Telegram webhook-secret configuration, quotas and latency under real volume.
Configuration snapshots do not prove external availability or exactly-once delivery.
No changes to Stars/VIP/TON processors, receipts, prices, balances or acquired rights.
