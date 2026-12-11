-- Execute as one libSQL write transaction. Existing deliveries and receipts are retained.
SELECT CASE WHEN
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='proactive_one_open' AND tbl_name='proactive_deliveries' AND instr(sql,'''uncertain''')>0)
 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='proactive_initial' AND tbl_name='proactive_deliveries' AND instr(sql,'c.is_active=1')>0)
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
 THEN 1 ELSE abs(-9223372036854775808) END AS ready_040;

DROP INDEX proactive_one_open;
CREATE UNIQUE INDEX proactive_one_open ON proactive_deliveries(user_id) WHERE state IN('pending','claimed');

DROP TRIGGER proactive_initial;
CREATE TRIGGER proactive_initial BEFORE INSERT ON proactive_deliveries
WHEN json_type(NEW.snapshot_json,'$.owner') IS NOT 'text'
 OR json_extract(NEW.snapshot_json,'$.owner') IS NOT NEW.user_id
 OR json_extract(NEW.snapshot_json,'$.slot') IS NOT NEW.slot
 OR json_extract(NEW.snapshot_json,'$.templateVersion') IS NOT 2
 OR NOT EXISTS(
   SELECT 1 FROM user_characters c JOIN conversation_history u ON u.character_id=c.id AND u.telegram_id=c.telegram_id
   WHERE c.id=json_extract(NEW.snapshot_json,'$.active') AND c.telegram_id=NEW.user_id
    AND c.gender=json_extract(NEW.snapshot_json,'$.gender') AND c.archetype=json_extract(NEW.snapshot_json,'$.archetype')
    AND u.id=json_extract(NEW.snapshot_json,'$.messageId') AND u.role='user')
 OR NOT EXISTS(SELECT 1 FROM users u WHERE u.telegram_id=NEW.user_id AND u.last_active=json_extract(NEW.snapshot_json,'$.activityStamp'))
 OR EXISTS(SELECT 1 FROM proactive_deliveries d WHERE d.user_id=NEW.user_id AND d.state='uncertain' AND
    COALESCE(json_extract(d.snapshot_json,'$.activityStamp')=json_extract(NEW.snapshot_json,'$.activityStamp'),
      json_extract(d.snapshot_json,'$.lastActive')=json_extract(NEW.snapshot_json,'$.lastActive')))
 OR NOT EXISTS(SELECT 1 FROM notification_preferences p WHERE p.user_id=NEW.user_id AND p.enabled=1 AND p.version=json_extract(NEW.snapshot_json,'$.preferenceVersion') AND p.timezone=json_extract(NEW.snapshot_json,'$.timezone') AND p.confirmed_at IS NOT NULL)
 OR NEW.state!='pending' OR NEW.fence!=0 OR NEW.attempt_count!=0 OR NEW.lease_token IS NOT NULL OR NEW.counter_applied_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'proactive_initial_invalid');END;

SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
 THEN 1 ELSE abs(-9223372036854775808) END AS verified_040;
