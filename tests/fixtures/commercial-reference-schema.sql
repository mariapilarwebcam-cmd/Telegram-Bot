-- DDL ONLY from the user-provided snapshot; no records, secrets or commercial history.
CREATE TABLE content_tags (
  photo_id INTEGER,
  tag TEXT,
  PRIMARY KEY (photo_id, tag)
);

CREATE TABLE conversation_heat (
    telegram_id TEXT NOT NULL,
    character_id INTEGER NOT NULL,
    heat_score INTEGER DEFAULT 0,
    last_offer_at TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    PRIMARY KEY (telegram_id, character_id)
);

CREATE TABLE gem_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  delta INTEGER NOT NULL,
  kind TEXT NOT NULL, -- 'purchase', 'unlock_gems', 'unlock_token', 'unlock_free'
  ref TEXT NOT NULL, -- 'offer:ID'
  created_at INTEGER DEFAULT (unixepoch()),
  UNIQUE (kind, ref)
);

CREATE TABLE gem_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  transaction_type TEXT NOT NULL,
  description TEXT,
  created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
, charge_id TEXT);

CREATE TABLE image_generations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id TEXT NOT NULL,
    character_id INTEGER NOT NULL,
    tag_key TEXT NOT NULL,
    model TEXT NOT NULL,
    level INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE learned_triggers (
    word TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'heat', -- 'heat' o 'purchase'
    weight INTEGER DEFAULT 1,
    PRIMARY KEY (word, type)
);

CREATE TABLE locked_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id TEXT NOT NULL,
    character_id INTEGER NOT NULL,
    image_url TEXT NOT NULL,       -- La URL real en R2 (la que no ve el usuario)
    tag_key TEXT,                  -- Para saber si es del pool
    unlock_price INTEGER NOT NULL, -- Precio en gemas
    status TEXT DEFAULT 'locked',  -- 'locked', 'unlocked', 'expired'
    expires_at TEXT,               -- Para el FOMO (ej. 1 hora)
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE photo_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  image_id INTEGER NOT NULL,
  character_id INTEGER NOT NULL,
  price_gems INTEGER NOT NULL,
  source TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'locked',
  paid_with TEXT,
  created_at INTEGER DEFAULT (unixepoch()),
  unlocked_at INTEGER,
  UNIQUE (user_id, image_id)
);

CREATE TABLE pool_image_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pool_image_id INTEGER NOT NULL,
    telegram_id TEXT NOT NULL,
    character_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(pool_image_id, telegram_id)
);

CREATE TABLE spend_state (
  user_id TEXT PRIMARY KEY,
  level TEXT DEFAULT 'green',
  rest_until INTEGER,
  daily_limit_gems INTEGER DEFAULT NULL,
  gems_spent_24h INTEGER DEFAULT 0,
  last_updated INTEGER DEFAULT (unixepoch())
);

CREATE TABLE subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    stars_paid INTEGER NOT NULL,
    telegram_charge_id TEXT UNIQUE NOT NULL,
    started_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    status TEXT DEFAULT 'active',
    cancelled_at TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE user_tag_scores (
  user_id TEXT,
  tag TEXT,
  score REAL DEFAULT 0,
  updated_at INTEGER DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, tag)
);

CREATE UNIQUE INDEX gem_transactions_charge
ON gem_transactions(charge_id);

CREATE INDEX idx_gem_transactions_created       ON gem_transactions(created_at DESC);

CREATE INDEX idx_gem_transactions_telegram      ON gem_transactions(telegram_id);

CREATE INDEX idx_img_gen_user_date
    ON image_generations(telegram_id, created_at DESC);

CREATE INDEX idx_img_gen_user_tag
    ON image_generations(telegram_id, tag_key);

CREATE INDEX idx_locked_photos_user
ON locked_photos(telegram_id, status);

CREATE INDEX idx_pool_views_image ON pool_image_views(pool_image_id);

CREATE INDEX idx_pool_views_user ON pool_image_views(telegram_id, character_id);

CREATE INDEX idx_subscriptions_expires
    ON subscriptions(expires_at, status);

CREATE INDEX idx_subscriptions_telegram
    ON subscriptions(telegram_id, status);
