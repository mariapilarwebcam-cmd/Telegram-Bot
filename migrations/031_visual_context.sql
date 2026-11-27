-- Independent local migration. No changes to prior migrations or economic contracts.
CREATE TABLE visual_context_states (
 user_id TEXT NOT NULL,
 character_id INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(revision)='integer' AND revision BETWEEN 0 AND 9007199254740991),
 through_id INTEGER NOT NULL DEFAULT 0 CHECK(typeof(through_id)='integer' AND through_id BETWEEN 0 AND 9007199254740991),
 operation_id TEXT,
 memory_stamp TEXT NOT NULL,
 state_json TEXT NOT NULL DEFAULT '{"v":1,"fields":{}}'
 CHECK(json_valid(state_json) AND coalesce(json_extract(state_json,'$.v')=1,0) AND length(CAST(state_json AS BLOB))<=4096),
 PRIMARY KEY(user_id,character_id),
 FOREIGN KEY(character_id) REFERENCES user_characters(id) ON DELETE CASCADE,
 FOREIGN KEY(user_id) REFERENCES users(telegram_id) ON DELETE CASCADE
);
