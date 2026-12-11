-- Solo lectura. Exigir verified_040=1. El operador también compara las definiciones completas.
SELECT CASE WHEN
 EXISTS(SELECT 1 FROM sqlite_schema WHERE type='index' AND name='proactive_one_open'
        AND tbl_name='proactive_deliveries' AND instr(sql,'WHERE state IN(''pending'',''claimed'')')>0)
 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='proactive_initial'
            AND tbl_name='proactive_deliveries' AND instr(sql,'$.templateVersion')>0
            AND instr(sql,'$.activityStamp')>0 AND instr(sql,'c.is_active=1')=0)
 AND EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='conversation_style')
 AND EXISTS(SELECT 1 FROM pragma_table_info('chat_operations') WHERE name='conversation_style')
 AND EXISTS(SELECT 1 FROM pragma_table_info('conversation_history') WHERE name='display_bubbles_json')
 AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='chat_style_immutable' AND tbl_name='chat_operations')
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)
 AND NOT EXISTS(SELECT 1 FROM pragma_integrity_check WHERE integrity_check<>'ok')
 THEN 1 ELSE 0 END AS verified_040;
