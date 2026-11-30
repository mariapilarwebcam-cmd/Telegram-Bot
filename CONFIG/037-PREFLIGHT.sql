-- Read-only. Owner must check every result before installing 037.
PRAGMA integrity_check;
PRAGMA foreign_key_check;
SELECT name,type,sql FROM sqlite_master WHERE name IN
 ('users','user_linguistic_preferences','photo_pool_match_index','visual_wardrobe_states') ORDER BY name;
SELECT * FROM pragma_table_info('users') WHERE name='telegram_id';
SELECT name,"unique",partial FROM pragma_index_list('users');
-- If user_linguistic_preferences exists: do not rerun 037; inspect its definition.
