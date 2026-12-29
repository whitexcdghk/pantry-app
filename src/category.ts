// What kind of food something is: from the product database's tags, otherwise from its name (Italian or English).
export const CATEGORIES = ['vegetables', 'fruit', 'meat', 'fish', 'dairy', 'bread', 'cereals', 'tins', 'sauces', 'sweets', 'snacks', 'drinks', 'ready', 'other'] as const;
export type Category = typeof CATEGORIES[number];
export const isCategory = (v: unknown): v is Category => CATEGORIES.includes(v as Category);

// First match wins. Tags are compared by whole words, so "wine-vinegars" must reach sauces before drinks.
const TAGS: [Category, string][] = [
  ['sweets', 'chocolate|biscuit|confectioner|confectionery|confectioneries|candy|candies|ice-cream|sweet-snack|dessert|honey|jam|marmalade|sweet-spread'],
  ['snacks', 'snack|cracker|chip|crisp|popcorn|nut|dried-fruit'],
  ['sweets', 'cake'],              // after snacks: rice cakes
  ['ready', 'pizza|meal|soup|sandwich|sandwiche'],
  ['tins', 'canned|preserve|pickle'],
  ['sauces', 'sauce|passata|tomato-puree|pesto|condiment|vinegar|olive-oil|vegetable-oil|spice|salt|mayonnaise|ketchup|mustard|broth|sugar|sweetener'],
  ['drinks', 'juice|water|soda|soft-drink|beer|wine|coffee|tea|herbal-tea|alcoholic-beverage|plant-based-beverage'],
  ['dairy', 'eggs'],              // before meat: "chicken-eggs"; not "egg-pastas"
  ['fish', 'fish|fishe|seafood|tuna|salmon'],
  ['meat', 'meat|ham|prosciutto|salami|sausage|charcuterie|poultry|poultries|chicken|beef|pork'],
  ['dairy', 'dairy|dairie|milk|cheese|yogurt|yoghurt|kefir|butter|cream|mozzarella|ricotta'],
  ['bread', 'bread|focaccia|toast|bakery'],
  ['cereals', 'pasta|rice|cereal|flour|couscous|noodle|polenta|gnocchi|oat'],
  ['tins', 'legume|pulse|lentil|chickpea'],
  ['vegetables', 'vegetable|vegetables-based|potato|potatoe|tomato|tomatoe|salad|mushroom'],
  ['fruit', 'fruit|fruits-based|berry|berrie'],
];
// Wide parent groups that would put half the shop under the wrong heading.
const WIDE = /^(?:plant-based-foods-and-beverages|fruits-and-vegetables-based-foods|cereals-and-potatoes|beverages-and-beverages-preparations)$/;

const NAMES: [Category, string][] = [
  ['drinks', '(?:coca )?cola|pepsi|sprite|fanta|monster'],
  ['sauces', 'lievito'],                              // "lievito per pane" is not bread
  ['dairy', 'latte (?:di|d) \\w+|latte (?:intero|fresco|parzialmente|scremato)'],   // also oat and almond milk
  ['bread', 'pane|bread|piadin\\w*|focacci\\w*|toast|panini|cornett\\w*|croissants?|brioche|fette biscottate|pangrattato|breadcrumbs'],
  ['ready', 'pizza|lasagn\\w*|minestr\\w*|zupp\\w*|soup|leftovers?|avanzi|parmigiana|sugo pronto|\\w*burger con \\w+|veggie burger|polpette vegetali'],
  ['sweets', 'cioccolat\\w*|chocolate|gianduiott\\w*|nutella|biscott\\w*|biscuits?|cookies?|torta|cake|merendin\\w*|crostat\\w*|caramell\\w*|candy|gelat\\w*|ice cream|miele|honey|marmellat\\w*|confettur\\w*|jam|frollin\\w*|ciobar|cacao|cocoa|wafer|marshmallows?'],
  ['snacks', 'patatine|chips|crisps|snacks?|crackers?|grissini|taralli|noci|nuts|mandorl\\w*|almonds?|nocciol\\w*|hazelnuts?|pop ?corn|pistacch\\w*|pistachios?|anacard\\w*|cashews?|arachid\\w*|peanuts?|riccioli di mais|triangolini|tortilla chips|nachos'],
  ['cereals', 'pasta|spaghetti|penne|fusilli|rigatoni|farfalle|linguine|tagliatelle|gnocchi|riso|rice|risotto|farina|flour|cereal\\w*|cornflakes|muesli|avena|oats|couscous|cous|orzo|farro|quinoa|polenta|noodles|stelline|ditalini|orecchiette|bucatini|paccheri|maccheron\\w*|quadrucci|udon|ramen|fiocchi'],
  ['sauces', 'sals[ae]|sauce|sugo|passata|pesto|ketchup|maionese|mayonnaise|senape|mustard|aceto|vinegar|olio|oil|sale|salt|pepe|spezie|spices?|zucchero|sugar|dado|brodo|broth|stock|curry|paprika|origano|soy sauce|besciamell\\w*|lievito|yeast|maizena|amido|fecola|starch|dolcificante|vaniglia|bicarbonato'],
  ['tins', 'tonno|tuna|pelati|ceci|chickpeas|fagioli|beans|lenticchie|lentils|piselli in scatola|mais|sweetcorn|olive|olives|sottaceti|pickles|sottolio|capperi|capers|legumi|polpa|polpe'],
  ['drinks', 'acqua|water|succ[oh]\\w*|juice|birr[ae]|beer|vino|wine|caffe|coffee|te|tea|tisan\\w*|cola|aranciata|limonata|spremuta|monster|red bull|energy drink|sprite|fanta|spritz|gin|amaro|liquore|rum|vodka'],
  ['dairy', 'latte|milk|formaggi\\w*|cheese|yogurt|yoghurt|burro|butter|panna|cream|uov[ao]|eggs?|mozzarell\\w*|ricotta|parmigiano|grana|pecorino|stracchino|mascarpone|gorgonzola|feta|kefir'],
  ['fish', 'pesce|fish|salmone|salmon|merluzzo|cod|gamber\\w*|shrimps?|prawns?|vongole|cozze|acciughe|anchovies|orata|branzino|sashimi|sushi|surimi|calamar\\w*|polpo|sgombro|tonno fresco|trota'],
  ['meat', 'carne|meat|pollo|chicken|manzo|beef|maiale|pork|tacchino|turkey|prosciutto|ham|salame|salami|salsicc\\w*|sausages?|speck|bresaola|mortadella|pancetta|guanciale|bacon|wurstel|hamburger|macinato di \\w+|lonza|lombo|fettin\\w*|bistecc\\w*|arrosto|cotolett\\w*|polpette|wurst'],
  ['vegetables', 'verdur\\w*|vegetables?|insalat\\w*|salad|lettuce|pomodor\\w*|tomato(?:es)?|zucchin\\w*|courgettes?|melanzan\\w*|aubergines?|peperon\\w*|peppers?|carot\\w*|carrots?|patat\\w*|potato(?:es)?|cipoll\\w*|onions?|aglio|garlic|fung\\w*|mushrooms?|broccol\\w*|cavol\\w*|cabbage|cauliflower|spinac\\w*|sedano|celery|finocchi\\w*|fennel|zucca|pumpkin|cetriol\\w*|cucumbers?|piselli|peas|asparag\\w*|rucola|radicchio|basilico|basil|prezzemolo|parsley|porr[oi]|leeks?|avocado\\w*|herbs|ravanell\\w*|carciof\\w*|artichokes?'],
  ['fruit', 'frutta|fruit|mel[ae]|apples?|banan\\w*|aranc[ei]\\w*|oranges?|limon[ei]|lemons?|per[ae]|pears?|uva|grapes?|fragol\\w*|strawberr\\w*|kiwi\\w*|pesch[ea]|peach(?:es)?|albicocch\\w*|apricots?|ananas|pineapple|mango\\w*|mirtill\\w*|blueberr\\w*|lampon\\w*|raspberr\\w*|cilieg\\w*|cherr\\w*|melon[ei]|angurie?|watermelon|mandarin\\w*|clementin\\w*|prugn\\w*|plums?|fich[io]|figs?|limes?'],
];

export function categoryOf(name: string, tags: string[] = []): Category {
  const t = tags.map(x => x.replace(/^\w\w:/, '')).filter(x => !WIDE.test(x)).map(x => `-${x}-`).join(' ');
  for (const [c, re] of TAGS) if (new RegExp(`-(?:${re})(?:s|es)?-`).test(t)) return c;
  const n = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  for (const [c, re] of NAMES) if (new RegExp(` (?:${re}) `).test(` ${n} `)) return c;
  return 'other';
}
