-- Audio 3.3. Apply after 007/008/009; additive, no activation or balances.
CREATE TABLE IF NOT EXISTS inventory_audio_details (
 operation_id INTEGER PRIMARY KEY REFERENCES inventory_operation_results(id) ON DELETE RESTRICT,
 snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
 phrase_state TEXT NOT NULL DEFAULT 'queued' CHECK (phrase_state IN ('queued','started','finished')),
 phrase_text TEXT,
 emotion TEXT,
 exaggeration REAL,
 tts_state TEXT NOT NULL DEFAULT 'queued' CHECK (tts_state IN ('queued','started','finished')),
 CHECK (phrase_state != 'finished' OR (length(trim(phrase_text)) > 0 AND emotion IS NOT NULL
   AND exaggeration BETWEEN 0 AND 1)),
 CHECK (tts_state = 'queued' OR phrase_state = 'finished')
);
