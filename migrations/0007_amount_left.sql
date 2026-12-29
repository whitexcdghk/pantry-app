-- What is left in this one package, as said: "6", "half", "200 g". Null when nobody said. The size of a full one is products.size.
ALTER TABLE items ADD COLUMN amount_left TEXT;
