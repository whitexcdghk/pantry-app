-- Spices and condiments: not counted in packages, only whether there is some. state NULL = on the list of common ones, not tracked.
CREATE TABLE spices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  aka TEXT NOT NULL DEFAULT '',           -- other names, for finding it by voice (Italian)
  kind TEXT NOT NULL DEFAULT 'spice' CHECK (kind IN ('spice','condiment')),
  code TEXT UNIQUE,                       -- barcode, once one was scanned for it
  state TEXT CHECK (state IN ('have','low','out')),
  changed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX spices_name ON spices(name COLLATE NOCASE);
-- One running low or out puts itself on the shopping list; ticking it off there means it was bought.
ALTER TABLE shopping ADD COLUMN spice_id TEXT REFERENCES spices(id);
INSERT INTO spices (id, name, aka, created_at)
SELECT 'spice-' || lower(replace(replace(column1, ', ', '-'), ' ', '-')), column1, column2, '2026-12-22T00:00:00.000Z' FROM (VALUES
 ('Salt','sale fino'),('Coarse salt','sale grosso'),('Black pepper','pepe nero'),('Chilli flakes','peperoncino'),('Oregano','origano'),
 ('Basil, dried','basilico'),('Rosemary','rosmarino'),('Thyme','timo'),('Sage','salvia'),('Bay leaves','alloro'),('Parsley, dried','prezzemolo'),
 ('Mixed herbs','erbe aromatiche'),('Cinnamon','cannella'),('Nutmeg','noce moscata'),('Cloves','chiodi di garofano'),('Cumin','cumino'),
 ('Curry powder','curry'),('Paprika','paprika dolce'),('Smoked paprika','paprika affumicata'),('Turmeric','curcuma'),('Ginger, ground','zenzero'),
 ('Garlic powder','aglio in polvere'),('Onion powder','cipolla in polvere'),('Fennel seeds','semi di finocchio'),('Saffron','zafferano'),
 ('Vanilla','vaniglia'),('Stock cubes','dado'));
INSERT INTO spices (id, name, aka, kind, created_at)
SELECT 'condiment-' || lower(replace(column1, ' ', '-')), column1, column2, 'condiment', '2026-12-22T00:00:00.000Z' FROM (VALUES
 ('Olive oil','olio extravergine'),('Seed oil','olio di semi'),('Balsamic vinegar','aceto balsamico'),('Wine vinegar','aceto di vino'),
 ('Soy sauce','salsa di soia'),('Ketchup',''),('Mayonnaise','maionese'),('Mustard','senape'),('Hot sauce','salsa piccante'),
 ('Worcestershire sauce',''),('Honey','miele'),('Sugar','zucchero'),('Capers','capperi'),('Lemon juice','succo di limone'));
