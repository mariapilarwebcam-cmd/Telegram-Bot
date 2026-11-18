-- BL09: additive operational identity, not an economic ledger. No backfill/activation.
-- Deploy only after schema verification. All effects and this completed row share one write TX.
CREATE TABLE IF NOT EXISTS gacha_spin_operations (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id TEXT NOT NULL CHECK(length(trim(user_id))>0),
 request_id TEXT NOT NULL CHECK(length(request_id)=36 AND request_id=lower(request_id)
  AND substr(request_id,9,1)='-' AND substr(request_id,14,1)='-' AND substr(request_id,19,1)='-' AND substr(request_id,24,1)='-'
  AND substr(request_id,15,1)='4' AND substr(request_id,20,1) IN ('8','9','a','b')
  AND length(replace(request_id,'-',''))=32 AND replace(request_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 intent_json TEXT NOT NULL CHECK(json_valid(intent_json) AND json_type(intent_json) IS 'object'
  AND json_type(intent_json,'$.protocol') IS 'integer' AND json_extract(intent_json,'$.protocol')=1
  AND json_type(intent_json,'$.kind') IS 'text' AND json_extract(intent_json,'$.kind')='standard'
  AND json_type(intent_json,'$.interested_in') IS NOT NULL AND json_type(intent_json,'$.interested_in') IN ('text','null')),
 status TEXT NOT NULL CHECK(status='succeeded'),
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json) IS 'object'
  AND json_type(snapshot_json,'$.cost_gems') IS 'integer' AND json_extract(snapshot_json,'$.cost_gems') IN (0,50)
  AND json_type(snapshot_json,'$.interested_in') IS NOT NULL
  AND json_type(snapshot_json,'$.interested_in') IN ('text','null')
  AND json_extract(snapshot_json,'$.interested_in') IS json_extract(intent_json,'$.interested_in')
  AND json_type(snapshot_json,'$.funding') IS 'text'
  AND json_extract(snapshot_json,'$.funding')=CASE WHEN json_extract(snapshot_json,'$.cost_gems')=0 THEN 'vip_weekly' ELSE 'purchased_gems' END
  AND json_type(snapshot_json,'$.is_free_spin') IN ('true','false')
  AND json_extract(snapshot_json,'$.is_free_spin')=(json_extract(snapshot_json,'$.cost_gems')=0)),
 reward_type TEXT NOT NULL CHECK(reward_type IN ('bonus_gems','photo_token','audio_token','fantasy_pass','outfit','gacha_character')),
 item_key TEXT NOT NULL CHECK(length(trim(item_key))>0),
 quantity INTEGER NOT NULL CHECK(typeof(quantity)='integer' AND quantity>0 AND quantity<=9007199254740991),
 tier TEXT NOT NULL CHECK(tier IN ('common','rare','epic','legendary','mythic')),
 outfit_rarity TEXT CHECK(outfit_rarity IN ('rare','epic','legendary')),
 history_id INTEGER NOT NULL UNIQUE REFERENCES gacha_history(id),
 gem_transaction_id INTEGER UNIQUE REFERENCES gem_transactions(id),
 result_json TEXT NOT NULL CHECK(json_valid(result_json) AND json_type(result_json) IS 'object'
  AND json_type(result_json,'$.success') IS 'true'
  AND json_type(result_json,'$.protocol') IS 'integer' AND json_extract(result_json,'$.protocol')=1
  AND json_type(result_json,'$.request_id') IS 'text' AND json_extract(result_json,'$.request_id')=request_id
  AND json_type(result_json,'$.tier') IS 'text' AND json_extract(result_json,'$.tier')=tier
  AND json_type(result_json,'$.reward_type') IS 'text' AND json_extract(result_json,'$.reward_type')=reward_type
  AND json_type(result_json,'$.item_key') IS 'text' AND json_extract(result_json,'$.item_key')=item_key
  AND json_type(result_json,'$.reward_quantity') IS 'integer' AND json_extract(result_json,'$.reward_quantity')=quantity
  AND json_type(result_json,'$.reward_details') IS 'text'
  AND json_type(result_json,'$.remaining_bonus_gems') IS 'integer'
  AND json_type(result_json,'$.remaining_gems') IS 'integer'
  AND json_type(result_json,'$.remaining_purchased_gems') IS 'integer'
  AND json_type(result_json,'$.is_free_spin') IN ('true','false')
  AND json_extract(result_json,'$.is_free_spin')=json_extract(snapshot_json,'$.is_free_spin')),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()) CHECK(typeof(created_at)='integer' AND created_at>0),
 UNIQUE(user_id,request_id),
 CHECK((reward_type='bonus_gems' AND item_key=CAST(quantity AS TEXT)) OR (reward_type='audio_token' AND quantity IN (1,2)) OR (reward_type NOT IN ('bonus_gems','audio_token') AND quantity=1)),
 CHECK((reward_type='outfit' AND outfit_rarity IS NOT NULL AND json_type(result_json,'$.outfit_rarity') IS 'text'
   AND json_extract(result_json,'$.outfit_rarity')=outfit_rarity)
  OR (reward_type<>'outfit' AND outfit_rarity IS NULL AND json_type(result_json,'$.outfit_rarity') IS 'null')),
 CHECK((json_extract(snapshot_json,'$.cost_gems')=0 AND gem_transaction_id IS NULL)
  OR (json_extract(snapshot_json,'$.cost_gems')=50 AND gem_transaction_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS gacha_operations_user_history ON gacha_spin_operations(user_id,history_id);
CREATE TRIGGER IF NOT EXISTS gacha_operations_no_replace BEFORE INSERT ON gacha_spin_operations
 WHEN EXISTS(SELECT 1 FROM gacha_spin_operations WHERE id=NEW.id OR history_id=NEW.history_id OR (NEW.gem_transaction_id IS NOT NULL AND gem_transaction_id=NEW.gem_transaction_id) OR (user_id=NEW.user_id AND request_id=NEW.request_id))
 BEGIN SELECT RAISE(ABORT,'gacha operation already exists'); END;
CREATE TRIGGER IF NOT EXISTS gacha_operations_evidence BEFORE INSERT ON gacha_spin_operations
 WHEN NOT EXISTS(SELECT 1 FROM gacha_history h WHERE h.id=NEW.history_id AND h.user_id=NEW.user_id
  AND h.cost_gems=json_extract(NEW.snapshot_json,'$.cost_gems') AND h.reward_tier=NEW.tier
  AND h.reward_details=NEW.reward_type||':'||json_extract(NEW.result_json,'$.reward_details'))
 OR (NEW.gem_transaction_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM gem_transactions t
  WHERE t.id=NEW.gem_transaction_id AND t.telegram_id=NEW.user_id AND t.amount=-50 AND t.transaction_type='gacha_spin'))
 BEGIN SELECT RAISE(ABORT,'gacha evidence mismatch'); END;
CREATE TRIGGER IF NOT EXISTS gacha_operations_no_update BEFORE UPDATE ON gacha_spin_operations
 BEGIN SELECT RAISE(ABORT,'gacha operation is immutable'); END;
CREATE TRIGGER IF NOT EXISTS gacha_operations_no_delete BEFORE DELETE ON gacha_spin_operations
 BEGIN SELECT RAISE(ABORT,'gacha operation is durable'); END;
