-- Read-only. Both values must be 1 before enabling comparison.
SELECT CASE WHEN (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN('conversation_projection_admissions','narrative_memories'))=2
 AND EXISTS(SELECT 1 FROM pragma_table_info('narrative_memories') WHERE name='conversation_json')
 THEN 1 ELSE 0 END AS prerequisites_ok;
SELECT count(*)=2 AS schema_ok FROM sqlite_schema WHERE
 (name='conversation_learning_jobs' AND type='table' AND replace(sql,char(13),'')='CREATE TABLE conversation_learning_jobs (
 operation_id TEXT PRIMARY KEY REFERENCES conversation_projection_admissions(operation_id),
 source_id INTEGER NOT NULL CHECK(source_id>0),
 admitted_order INTEGER NOT NULL CHECK(admitted_order>0),
 epoch TEXT NOT NULL CHECK(length(epoch)=32),
 profile TEXT NOT NULL CHECK(profile IN(''recurring_free'',''new_free'',''occasional'',''habitual'',''vip'')),
 mode TEXT NOT NULL CHECK(mode IN(''compare'',''active'')),
 priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 3),
 status TEXT NOT NULL DEFAULT ''pending'' CHECK(status IN(''pending'',''compared'',''applied'',''rejected'',''stale'',''exhausted'')),
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 finished_at INTEGER,
 next_at INTEGER NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 4),
 lease TEXT,
 seen INTEGER NOT NULL DEFAULT 0,
 verified INTEGER NOT NULL DEFAULT 0,
 legacy INTEGER NOT NULL DEFAULT 0,
 overlap INTEGER NOT NULL DEFAULT 0,
 promoted INTEGER NOT NULL DEFAULT 0
)')
 OR (name='conversation_learning_due' AND type='index' AND sql='CREATE INDEX conversation_learning_due ON conversation_learning_jobs(status,next_at,priority DESC,source_id)');
