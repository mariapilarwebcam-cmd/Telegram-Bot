-- 009: resultados de operaciones de inventario, intentos externos, publicación
-- y auditoría de reemplazos. Aditiva y reaplicable. No activa nada ni crea derechos.
--
-- Las transiciones, la recuperación y la revisión viven en
-- lib/inventory-operations.ts mediante transacciones y actualizaciones
-- condicionales; aquí solo se garantizan identidades únicas y tipos válidos.
-- Requiere 007/008 aplicadas antes (relación lógica con la reserva, sin FK).

CREATE TABLE IF NOT EXISTS inventory_operation_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL CHECK (length(trim(user_id)) > 0),
    operation_kind TEXT NOT NULL CHECK (operation_kind IN ('image','audio')),
    operation_key TEXT NOT NULL
        CHECK (length(trim(operation_key)) > 0 AND length(operation_key) <= 200),
    operation_source TEXT NOT NULL CHECK (operation_source IN ('client','server')),
    character_id INTEGER CHECK (character_id IS NULL OR
        (typeof(character_id)='integer' AND character_id > 0)),
    request_fingerprint TEXT NOT NULL CHECK (length(trim(request_fingerprint)) > 0),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','succeeded','failed','review')),
    inventory_reservation_id INTEGER UNIQUE
        CHECK (inventory_reservation_id IS NULL OR
              (typeof(inventory_reservation_id) = 'integer' AND inventory_reservation_id > 0)),
    refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0,1)),
    resolution_code TEXT CHECK (resolution_code IS NULL OR resolution_code IN
        ('published','non_delivery_refund','operator_refund','goodwill_replacement','operator_rejected')),

    -- Intento externo: se escribe ANTES de invocar al proveedor.
    provider_started_at INTEGER CHECK (provider_started_at IS NULL OR
        (typeof(provider_started_at)='integer' AND provider_started_at > 0)),
    provider_attempt_id TEXT CHECK (provider_attempt_id IS NULL OR length(trim(provider_attempt_id)) > 0),
    provider_reference TEXT CHECK (provider_reference IS NULL OR length(trim(provider_reference)) > 0),
    provider_finished_at INTEGER CHECK (provider_finished_at IS NULL OR
        (typeof(provider_finished_at)='integer' AND provider_finished_at > 0)),

    -- Fases persistentes
    generated_at INTEGER CHECK (generated_at IS NULL OR (typeof(generated_at)='integer' AND generated_at > 0)),
    stored_at    INTEGER CHECK (stored_at    IS NULL OR (typeof(stored_at)='integer'    AND stored_at > 0)),
    published_at INTEGER CHECK (published_at IS NULL OR (typeof(published_at)='integer' AND published_at > 0)),
    delivered_at INTEGER CHECK (delivered_at IS NULL OR (typeof(delivered_at)='integer' AND delivered_at > 0)),

    -- Resultado imagen
    image_url TEXT,
    r2_key TEXT,
    blur_r2_key TEXT,
    image_id INTEGER,
    offer_id INTEGER,
    message_id INTEGER UNIQUE,
    locked INTEGER CHECK (locked IS NULL OR locked IN (0,1)),

    -- Resultado audio
    audio_r2_key TEXT,
    audio_message_id INTEGER UNIQUE,

    -- Revisión de operaciones ambiguas y sustituto auditado
    review_reason TEXT CHECK (review_reason IS NULL OR length(trim(review_reason)) > 0),
    review_deadline INTEGER CHECK (review_deadline IS NULL OR
        (typeof(review_deadline)='integer' AND review_deadline > 0)),
    reviewed_at INTEGER CHECK (reviewed_at IS NULL OR (typeof(reviewed_at)='integer' AND reviewed_at > 0)),
    reviewed_by TEXT,

    -- Claim temporal del cron / recuperación inline
    claim_token TEXT CHECK (claim_token IS NULL OR length(trim(claim_token)) > 0),
    lease_until INTEGER CHECK (lease_until IS NULL OR (typeof(lease_until)='integer' AND lease_until > 0)),
    attempt_count INTEGER NOT NULL DEFAULT 0
        CHECK (typeof(attempt_count)='integer' AND attempt_count >= 0),

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (length(trim(created_at)) > 0),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (length(trim(updated_at)) > 0),

    UNIQUE (user_id, operation_kind, operation_key),
    CHECK ((operation_kind='image' AND audio_r2_key IS NULL AND audio_message_id IS NULL)
        OR (operation_kind='audio' AND image_url IS NULL AND r2_key IS NULL AND blur_r2_key IS NULL
            AND image_id IS NULL AND offer_id IS NULL AND message_id IS NULL AND locked IS NULL))
);

CREATE INDEX IF NOT EXISTS inventory_operation_results_pending
    ON inventory_operation_results (status, created_at);
CREATE INDEX IF NOT EXISTS inventory_operation_results_review
    ON inventory_operation_results (status, review_deadline);
CREATE INDEX IF NOT EXISTS inventory_operation_results_claim
    ON inventory_operation_results (status, lease_until);

-- Auditoría de sustituciones de buena fe: máximo una por usuario cada 30 días.
-- La concesión de la unidad se realiza en la misma transacción que este registro.
CREATE TABLE IF NOT EXISTS inventory_goodwill_grants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL CHECK (length(trim(user_id)) > 0),
    operation_result_id INTEGER NOT NULL UNIQUE
        CHECK (typeof(operation_result_id)='integer' AND operation_result_id > 0),
    item_type TEXT NOT NULL CHECK (item_type IN ('photo_token','audio_token','fantasy_pass')),
    item_key TEXT,
    granted_at INTEGER NOT NULL CHECK (typeof(granted_at)='integer' AND granted_at > 0),
    reason TEXT NOT NULL CHECK (reason IN ('ambiguous_review_deadline','ambiguous_operator_override')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP CHECK (length(trim(created_at)) > 0)
);

CREATE INDEX IF NOT EXISTS inventory_goodwill_grants_user
    ON inventory_goodwill_grants (user_id, granted_at);

CREATE TRIGGER IF NOT EXISTS inventory_goodwill_grants_window
BEFORE INSERT ON inventory_goodwill_grants
WHEN EXISTS (SELECT 1 FROM inventory_goodwill_grants
    WHERE user_id = NEW.user_id AND granted_at > NEW.granted_at - 2592000)
BEGIN
    SELECT RAISE(ABORT, 'goodwill window active');
END;

CREATE TRIGGER IF NOT EXISTS inventory_goodwill_grants_no_update
BEFORE UPDATE ON inventory_goodwill_grants
BEGIN
    SELECT RAISE(ABORT, 'goodwill grant is immutable');
END;

CREATE TRIGGER IF NOT EXISTS inventory_goodwill_grants_no_delete
BEFORE DELETE ON inventory_goodwill_grants
BEGIN
    SELECT RAISE(ABORT, 'goodwill grant is immutable');
END;
