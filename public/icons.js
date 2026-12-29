// Kinds of food, in the order they are shown, and a picture for each product. Only emoji that Windows 10 can draw.
const KINDS = {
  vegetables: ['🥦', 'Vegetables'], fruit: ['🍎', 'Fruit'], meat: ['🥩', 'Meat and cold cuts'], fish: ['🐟', 'Fish'], dairy: ['🧀', 'Dairy and eggs'],
  bread: ['🍞', 'Bread and bakery'], cereals: ['🌾', 'Pasta, rice and cereals'], tins: ['🥫', 'Tins, jars and legumes'], sauces: ['🧂', 'Sauces, spices and baking'],
  sweets: ['🍫', 'Sweets'], snacks: ['🍿', 'Snacks'], drinks: ['🥤', 'Drinks'], ready: ['🍲', 'Ready meals and leftovers'], other: ['📦', 'Other'],
};
const kindOf = p => KINDS[p?.category] ? p.category : 'other';
// Within its kind, a closer picture when the name says what it is.
const PICTURES = {
  vegetables: [['🍅', 'tomato|pomodor'], ['🥕', 'carrot|carot'], ['🥔', 'potato|patat'], ['🧅', 'onion|cipoll'], ['🧄', 'garlic|aglio'], ['🍄', 'mushroom|fung'], ['🍆', 'aubergine|melanzan'], ['🥒', 'courgette|zucchin|cucumber|cetriol'],
    ['🌶️', 'pepper|peperon'], ['🥬', 'salad|insalat|lettuce|spinac|cavol|cabbage|rucola|radicchio'], ['🌿', 'herb|basil|prezzemol|parsley'], ['🌽', 'corn|mais'], ['🥑', 'avocado'], ['🎃', 'zucca|pumpkin']],
  fruit: [['🍌', 'banan'], ['🍊', 'orange|aranc|mandarin|clementin'], ['🍋', 'lemon|limon|lime'], ['🍐', 'pear|pera|pere'], ['🍇', 'grape|uva'], ['🍓', 'strawberr|fragol'], ['🥝', 'kiwi'], ['🍑', 'peach|pesc|apricot|albicocc'],
    ['🍍', 'pineapple|ananas'], ['🥭', 'mango'], ['🍒', 'cherr|cilieg'], ['🍉', 'watermelon|anguri'], ['🍈', 'melon']],
  meat: [['🍗', 'chicken|pollo|turkey|tacchino'], ['🥓', 'bacon|pancetta|guanciale|speck|deli|prosciutt|salam|mortadell|bresaola'], ['🌭', 'wurstel|sausage|salsicc'], ['🍔', 'burger']],
  fish: [['🦐', 'shrimp|prawn|gamber']],
  dairy: [['🥚', 'egg|uov'], ['🧈', 'butter|burro'], ['🥛', 'milk|latte|yogurt|yoghurt|kefir|panna|cream']],
  bread: [['🥐', 'croissant|cornett|brioche']],
  cereals: [['🍝', 'pasta|spaghett|penne|fusilli|rigaton|farfall|linguin|tagliatell'], ['🍚', 'riso|rice'], ['🥣', 'cereal|muesli|flakes|avena|oat']],
  tins: [['🐟', 'tuna|tonno|salmon|sardin|acciug|anchov'], ['🍅', 'tomato|pomodor|pelati'], ['🌽', 'corn|mais'], ['🌰', 'bean|fagiol|ceci|chickpea|lentic|lentil']],
  sauces: [['🍅', 'tomato|pomodor|passata|sugo|ketchup'], ['🌿', 'pesto|origano|basil']],
  sweets: [['🍪', 'biscott|biscuit|cookie'], ['🍯', 'miele|honey|marmellat|confettur|jam'], ['🍨', 'gelat|ice cream'], ['🍰', 'cake|torta|crostat|merendin']],
  snacks: [['🥜', 'nut|noci|nocciol|mandorl|almond|arachid|pistac|anacard|cashew'], ['🍟', 'patatin|chips|crisp'], ['🥨', 'cracker|grissin|tarall|pretzel']],
  drinks: [['☕', 'caff|coffee|tea|tisan|\\bte\\b'], ['💧', 'acqua|water'], ['🍺', 'birr|beer'], ['🍷', 'vino|wine|prosecco'], ['🧃', 'succ|juice|spremut']],
  ready: [['🍕', 'pizza']],
};
function iconFor(p) {
  const kind = kindOf(p), name = (p?.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return (PICTURES[kind] || []).find(([, words]) => new RegExp(words).test(name))?.[0] || KINDS[kind][0];
}
