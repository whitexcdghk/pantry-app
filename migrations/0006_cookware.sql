-- What there is in the kitchen to cook with, so that recipes fit it. A removed one stays, with deleted_at, so that it can be undone.
CREATE TABLE cookware (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',          -- one free line: size, material, limits
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX cookware_name ON cookware(name COLLATE NOCASE) WHERE deleted_at IS NULL;
-- What a recipe needs, as JSON: ["Large pot"]
ALTER TABLE recipes ADD COLUMN equipment TEXT NOT NULL DEFAULT '[]';
