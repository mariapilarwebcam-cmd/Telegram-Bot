-- Read-only; contains no conversation, user identifiers, preferences or credentials.
PRAGMA integrity_check;
PRAGMA foreign_key_check;
SELECT name,type,sql FROM sqlite_master WHERE name='user_linguistic_preferences' OR tbl_name='user_linguistic_preferences';
SELECT name,type,"notnull",pk FROM pragma_table_info('user_linguistic_preferences');
SELECT "table","from","to",on_delete FROM pragma_foreign_key_list('user_linguistic_preferences');
SELECT count(*) AS preference_rows FROM user_linguistic_preferences;
-- Empty is expected just after installation; existing users receive read-time defaults.
SELECT name FROM sqlite_temp_master WHERE name LIKE 'linguistic_install_%';
