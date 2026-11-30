-- Apply once, after 036. No existing user/history rows are rewritten.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
CREATE TEMP TABLE linguistic_install_guard(ok INTEGER);
CREATE TEMP TRIGGER linguistic_install_assert BEFORE INSERT ON linguistic_install_guard
WHEN NEW.ok IS NOT 1 BEGIN SELECT RAISE(ROLLBACK,'037 preflight or verification failed'); END;
INSERT INTO linguistic_install_guard SELECT CASE WHEN
 EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='telegram_id')
 AND (
  EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='telegram_id' AND pk>0
   AND (SELECT count(*) FROM pragma_table_info('users') WHERE pk>0)=1)
  OR EXISTS(SELECT 1 FROM pragma_index_list('users') AS ix WHERE ix."unique"=1 AND ix.partial=0
   AND (SELECT count(*) FROM pragma_index_info(ix.name))=1
   AND EXISTS(SELECT 1 FROM pragma_index_info(ix.name) WHERE name='telegram_id'))
 )
 AND NOT EXISTS(SELECT 1 FROM sqlite_master WHERE name='user_linguistic_preferences')
 THEN 1 ELSE 0 END;
CREATE TABLE user_linguistic_preferences (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(telegram_id) ON DELETE CASCADE,
 language TEXT NOT NULL CHECK(language IN ('es','en')),
 es_female TEXT NOT NULL CHECK(length(es_female) BETWEEN 1 AND 64),
 es_male TEXT NOT NULL CHECK(length(es_male) BETWEEN 1 AND 64),
 en_female TEXT NOT NULL CHECK(length(en_female) BETWEEN 1 AND 64),
 en_male TEXT NOT NULL CHECK(length(en_male) BETWEEN 1 AND 64),
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>=1)
);
INSERT INTO linguistic_install_guard SELECT CASE WHEN
 (SELECT count(*) FROM pragma_table_info('user_linguistic_preferences'))=7
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
 AND (SELECT integrity_check FROM pragma_integrity_check LIMIT 1)='ok'
 THEN 1 ELSE 0 END;
DROP TRIGGER linguistic_install_assert;
DROP TABLE linguistic_install_guard;
COMMIT;
