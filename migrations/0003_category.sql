-- What kind of food it is, to group the inventory within fridge, freezer and pantry. The list is in src/category.ts.
ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT 'other';
UPDATE products SET category = 'fruit' WHERE id IN ('loose-apples','loose-bananas','loose-oranges','loose-lemons','loose-pears','loose-grapes');
UPDATE products SET category = 'vegetables' WHERE id IN ('loose-tomatoes','loose-salad','loose-courgettes','loose-aubergines','loose-peppers','loose-carrots',
  'loose-potatoes','loose-onions','loose-garlic','loose-mushrooms','loose-broccoli','loose-fresh-herbs');
UPDATE products SET category = 'meat' WHERE id IN ('loose-deli-meat','loose-fresh-meat');
UPDATE products SET category = 'fish' WHERE id = 'loose-fresh-fish';
UPDATE products SET category = 'dairy' WHERE id = 'loose-deli-cheese';
UPDATE products SET category = 'bread' WHERE id = 'loose-bread';
UPDATE products SET category = 'ready' WHERE id = 'loose-leftovers';
