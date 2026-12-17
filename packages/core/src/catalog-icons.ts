/**
 * A product has no photo most of the time (a small shop never gets round to photographing every
 * SKU), so the UI needs something nicer than a bare initial on a grey square. This infers a
 * category from the product's name and picks a bright, candy-style accent colour -- the same two
 * decisions for every app (customer, POS, web) so a "Lays Chips" card looks the same everywhere.
 *
 * The icon is returned as a neutral `IconKey`, not an Ionicons glyph name, so this module stays
 * free of any UI library; each app's own icon-mapping table (see `theme.ts` in customer/pos) turns
 * a key into the glyph it actually renders.
 */

export type IconKey =
  | 'snack'
  | 'drink'
  | 'dairy'
  | 'grocery'
  | 'bakery'
  | 'produce'
  | 'personalCare'
  | 'household'
  | 'spice'
  | 'egg'
  | 'generic';

/** Ordered keyword -> category rules, checked top to bottom; the first match wins. */
const RULES: ReadonlyArray<{ icon: IconKey; words: readonly string[] }> = [
  { icon: 'egg', words: ['egg'] },
  {
    icon: 'drink',
    words: ['cola', 'sprite', 'pepsi', 'juice', 'water', 'drink', 'soda', 'shake', 'energy drink'],
  },
  { icon: 'dairy', words: ['milk', 'yogurt', 'yoghurt', 'cheese', 'butter', 'cream'] },
  {
    icon: 'snack',
    words: ['chips', 'biscuit', 'cookie', 'wafer', 'candy', 'chocolate', 'namkeen', 'slanty', 'crisps'],
  },
  { icon: 'bakery', words: ['bread', 'bun', 'rusk', 'cake', 'naan', 'roti'] },
  {
    icon: 'produce',
    words: ['tomato', 'onion', 'potato', 'fruit', 'vegetable', 'apple', 'banana', 'orange'],
  },
  {
    icon: 'spice',
    words: ['masala', 'spice', 'namak', 'salt', 'custard', 'tea', 'chai', 'coffee', 'sugar'],
  },
  {
    icon: 'personalCare',
    words: ['soap', 'shampoo', 'toothpaste', 'toothbrush', 'lotion', 'tissue', 'diaper', 'sanitary'],
  },
  {
    icon: 'household',
    words: ['detergent', 'surf', 'powder', 'spray', 'insect', 'cleaner', 'bleach', 'mop'],
  },
  {
    icon: 'grocery',
    words: ['rice', 'atta', 'flour', 'oil', 'ghee', 'pulses', 'daal', 'dal', 'beans', 'cereal'],
  },
];

/** Guesses the kind of product from its name, for an icon when there is no photo. */
export function categoryIconKey(name: string): IconKey {
  const n = name.toLowerCase();
  for (const rule of RULES) {
    if (rule.words.some((w) => n.includes(w))) return rule.icon;
  }
  return 'generic';
}

export interface Swatch {
  bg: string;
  fg: string;
}

/**
 * Bright, candy-style tile colours (quick-commerce style: saturated pastel background, a matching
 * solid foreground for the icon) -- more variety than a muted brand-neutral palette so a grid of
 * cards reads as lively rather than flat.
 */
export const vividPalette: readonly Swatch[] = [
  { bg: '#FFE1D6', fg: '#E85D2C' }, // coral
  { bg: '#DFF3E3', fg: '#1E9E57' }, // mint
  { bg: '#E3E6FB', fg: '#4D5FD1' }, // periwinkle
  { bg: '#FFF1BF', fg: '#C98A00' }, // butter
  { bg: '#D9F0F7', fg: '#0E8FAE' }, // sky
  { bg: '#F6DFF0', fg: '#B23E92' }, // orchid
  { bg: '#FBE3DA', fg: '#C8502A' }, // clay
  { bg: '#E1F3D8', fg: '#3F8F2F' }, // leaf
];

/** Same id always lands on the same swatch, so a product's colour never flickers between renders. */
export function swatchFor(id: string, palette: readonly Swatch[] = vividPalette): Swatch {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return palette[h % palette.length]!;
}

/**
 * A real-world photo search term for each category -- deliberately generic nouns (not a brand name)
 * so a stock-photo search for them returns an actual milk carton for dairy, an actual soap bar for
 * personal care, and so on, instead of something unrelated.
 */
const SEARCH_TERM_BY_ICON: Record<IconKey, string> = {
  egg: 'eggs',
  drink: 'soft-drink-bottle',
  dairy: 'milk-carton',
  snack: 'potato-chips',
  bakery: 'bread-loaf',
  produce: 'fresh-vegetables',
  spice: 'spices',
  personalCare: 'soap-bar',
  household: 'laundry-detergent',
  grocery: 'rice-grocery',
  generic: 'grocery-shelf',
};

/**
 * A stable, hotlinkable photo URL for a product, picked from its NAME (via `categoryIconKey`), not
 * at random -- a "Nestle Milk Pack" always gets a milk photo, a "Lifebuoy Soap" always gets a soap
 * photo, and the same product always gets the same photo (no reshuffle on reload). Backed by
 * loremflickr.com (free, no key, real Flickr photos by keyword); `lock` pins one specific photo id
 * per name instead of a random one of the keyword's matches.
 */
export function nameMatchedPhotoUrl(name: string, w: number, h: number): string {
  const icon = categoryIconKey(name);
  const term = SEARCH_TERM_BY_ICON[icon];
  let h2 = 0;
  for (let i = 0; i < name.length; i++) h2 = (h2 * 31 + name.charCodeAt(i)) >>> 0;
  const lock = (h2 % 200) + 1;
  return `https://loremflickr.com/${w}/${h}/${encodeURIComponent(term)}?lock=${lock}`;
}

/**
 * Same idea as `nameMatchedPhotoUrl`, but for a whole CATEGORY tile ("Dairy", "Snacks", ...) rather
 * than one product -- so the category "home" grid shows an actual milk photo on the Dairy tile and
 * an actual soap photo on the Personal Care tile, not an unrelated stock photo (a tiger, the Eiffel
 * Tower) that happened to share a random seed. `variant` picks a different (still on-topic) photo
 * for the same category so e.g. the "All" tile and a real category don't look identical.
 */
export function categoryPhotoUrl(icon: IconKey, w: number, h: number, variant = 0): string {
  const term = SEARCH_TERM_BY_ICON[icon];
  const lock = (Math.abs(variant) % 50) + 1;
  return `https://loremflickr.com/${w}/${h}/${encodeURIComponent(term)}?lock=${lock}`;
}
