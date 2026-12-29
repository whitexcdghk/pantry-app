-- Recipes the user liked, saved through Claude. A deleted one stays, with deleted_at, so that it can be undone.
CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  servings INTEGER,
  ingredients TEXT NOT NULL,              -- JSON: [{"item":"spaghetti","amount":"200 g"}]
  steps TEXT NOT NULL,                    -- JSON: ["..."]
  notes TEXT NOT NULL DEFAULT '',
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  tags TEXT NOT NULL DEFAULT '[]',        -- JSON: ["quick"]
  cooked INTEGER NOT NULL DEFAULT 0,      -- on how many days
  cooked_on TEXT,                         -- the last one
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX recipes_name ON recipes(name COLLATE NOCASE) WHERE deleted_at IS NULL;
