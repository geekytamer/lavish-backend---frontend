// Arabic for common category and store-tag names (1.17.0). Used once to fill
// the new Arabic fields; after that the admin types them in the dashboard.
// Keys are lower case with "and" written as "&" (same list as the app).
const NAMES_AR = {
  abaya: 'عبايات',
  abayas: 'عبايات',
  accessories: 'إكسسوارات',
  activewear: 'ملابس رياضية',
  athleisure: 'ملابس رياضية',
  bags: 'حقائب',
  beauty: 'الجمال',
  children: 'أطفال',
  clothes: 'ملابس',
  clothing: 'ملابس',
  denim: 'جينز',
  dresses: 'فساتين',
  evening: 'ملابس السهرة',
  'evening dresses': 'فساتين السهرة',
  'evening wear': 'ملابس السهرة',
  footwear: 'أحذية',
  formal: 'ملابس رسمية',
  fragrances: 'عطور',
  gifts: 'هدايا',
  jewellery: 'مجوهرات',
  jewelry: 'مجوهرات',
  kids: 'أطفال',
  luxury: 'فاخر',
  makeup: 'المكياج',
  'makeup & beauty': 'المكياج والجمال',
  men: 'رجال',
  menswear: 'ملابس رجالية',
  perfume: 'عطور',
  perfumes: 'عطور',
  shoes: 'أحذية',
  skincare: 'العناية بالبشرة',
  sportswear: 'ملابس رياضية',
  streetwear: 'ملابس كاجوال',
  unisex: 'للجنسين',
  watches: 'ساعات',
  women: 'نساء',
  womenswear: 'ملابس نسائية',
};

function arabicFor(name) {
  const key = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/ and /g, ' & ');
  return NAMES_AR[key] || null;
}

module.exports = { arabicFor, NAMES_AR };
