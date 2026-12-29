CREATE TABLE products (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE,                       -- NULL for loose items (fruit, vegetables...)
  name TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL CHECK (location IN ('fridge','freezer','pantry')),
  shelf_days INTEGER NOT NULL,            -- suggested days until expiry; follows the last choice
  staple INTEGER NOT NULL DEFAULT 0,      -- goes on the shopping list when it runs out
  source TEXT NOT NULL,                   -- off | manual | loose
  created_at TEXT NOT NULL
);
-- One row per package.
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  location TEXT NOT NULL CHECK (location IN ('fridge','freezer','pantry')),
  added_at TEXT NOT NULL,
  expires_on TEXT,
  expires_kind TEXT NOT NULL DEFAULT 'estimate',  -- estimate | typed | photo
  opened_at TEXT,
  used_at TEXT,
  used_reason TEXT                        -- used | thrown
);
CREATE INDEX items_stock ON items(product_id) WHERE used_at IS NULL;
CREATE TABLE shopping (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES products(id),
  text TEXT NOT NULL,
  auto INTEGER NOT NULL DEFAULT 0,
  added_at TEXT NOT NULL,
  done_at TEXT
);
CREATE INDEX shopping_open ON shopping(added_at) WHERE done_at IS NULL;
-- What happened, newest last. op makes a repeated request harmless; data is what undo needs.
CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  op TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  who TEXT NOT NULL,
  action TEXT NOT NULL,                   -- add | use | throw
  item_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  undone_at TEXT
);
-- Counter bumped by every change, so screens can poll cheaply.
CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL);
INSERT INTO meta VALUES (1, 1);

INSERT INTO products (id, code, name, location, shelf_days, source, created_at)
SELECT 'loose-' || lower(replace(column1, ' ', '-')), NULL, column1, column2, column3, 'loose', '2026-12-21T00:00:00.000Z' FROM (VALUES
 ('Apples','fridge',21),('Bananas','pantry',5),('Oranges','fridge',14),('Lemons','fridge',21),
 ('Pears','fridge',7),('Grapes','fridge',7),('Tomatoes','pantry',6),('Salad','fridge',4),
 ('Courgettes','fridge',7),('Aubergines','fridge',7),('Peppers','fridge',8),('Carrots','fridge',21),
 ('Potatoes','pantry',30),('Onions','pantry',30),('Garlic','pantry',45),('Mushrooms','fridge',4),
 ('Broccoli','fridge',5),('Fresh herbs','fridge',5),('Bread','pantry',3),('Deli meat','fridge',4),
 ('Deli cheese','fridge',10),('Fresh meat','fridge',2),('Fresh fish','fridge',1),('Leftovers','fridge',3));
