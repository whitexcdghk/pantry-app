-- Hidden names a product is also found by, in Italian and English, separated by commas.
ALTER TABLE products ADD COLUMN aka TEXT NOT NULL DEFAULT '';
UPDATE products SET aka = CASE id
  WHEN 'loose-apples' THEN 'mele, mela' WHEN 'loose-aubergines' THEN 'melanzane, eggplants' WHEN 'loose-bananas' THEN 'banane'
  WHEN 'loose-bread' THEN 'pane' WHEN 'loose-broccoli' THEN 'broccoli, broccoletti' WHEN 'loose-carrots' THEN 'carote'
  WHEN 'loose-courgettes' THEN 'zucchine, zucchini' WHEN 'loose-deli-cheese' THEN 'formaggio del banco' WHEN 'loose-deli-meat' THEN 'affettati, salumi, cold cuts'
  WHEN 'loose-fresh-fish' THEN 'pesce fresco' WHEN 'loose-fresh-herbs' THEN 'erbe fresche, erbe aromatiche, odori' WHEN 'loose-fresh-meat' THEN 'carne fresca'
  WHEN 'loose-garlic' THEN 'aglio' WHEN 'loose-grapes' THEN 'uva' WHEN 'loose-leftovers' THEN 'avanzi' WHEN 'loose-lemons' THEN 'limoni'
  WHEN 'loose-mushrooms' THEN 'funghi, fungo' WHEN 'loose-onions' THEN 'cipolle' WHEN 'loose-oranges' THEN 'arance, arancia' WHEN 'loose-pears' THEN 'pere'
  WHEN 'loose-peppers' THEN 'peperoni' WHEN 'loose-potatoes' THEN 'patate' WHEN 'loose-salad' THEN 'insalata' WHEN 'loose-tomatoes' THEN 'pomodori'
  ELSE '' END;
