-- F independent, manual only. Requires 015. Does not activate F.
ALTER TABLE commercial_controls ADD COLUMN context_revision INTEGER NOT NULL DEFAULT 0 CHECK(typeof(context_revision)='integer' AND context_revision BETWEEN 0 AND 9007199254740991);
ALTER TABLE commercial_controls ADD COLUMN context_json TEXT NOT NULL DEFAULT '{"v":1,"pace":{"value":"usual","source":0},"preferences":[],"control_source":0}' CHECK(json_valid(context_json) AND COALESCE(json_extract(context_json,'$.v')=1,0) AND length(CAST(context_json AS BLOB))<=2048);
