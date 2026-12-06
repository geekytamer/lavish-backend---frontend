// Preset fashion colours for the product colour picker. Products store plain
// colour names (the mobile app reads names); when the API supports
// `colorSwatches` we also send the hex so custom colours keep their shade.

export const PRESET_COLORS = [
  { name: 'Black', hex: '#111111' },
  { name: 'White', hex: '#ffffff' },
  { name: 'Off White', hex: '#f5f0e6' },
  { name: 'Beige', hex: '#d9c4a3' },
  { name: 'Camel', hex: '#b8875a' },
  { name: 'Brown', hex: '#6b4226' },
  { name: 'Grey', hex: '#8e8e93' },
  { name: 'Navy', hex: '#1f2a44' },
  { name: 'Blue', hex: '#2f6fde' },
  { name: 'Sky Blue', hex: '#8ec5ff' },
  { name: 'Green', hex: '#2e8b57' },
  { name: 'Olive', hex: '#6b7a3a' },
  { name: 'Red', hex: '#d62f2f' },
  { name: 'Burgundy', hex: '#7a1f35' },
  { name: 'Pink', hex: '#f6a6c1' },
  { name: 'Purple', hex: '#7e57c2' },
  { name: 'Yellow', hex: '#f4c430' },
  { name: 'Orange', hex: '#f28c28' },
  { name: 'Gold', hex: '#c9a227' },
  { name: 'Silver', hex: '#c0c0c8' },
];

const byName = new Map(PRESET_COLORS.map((c) => [c.name.toLowerCase(), c.hex]));
const EXTRA = {
  ivory: '#fffff0', cream: '#fffdd0', khaki: '#c3b091', maroon: '#800000', teal: '#008080',
  turquoise: '#40e0d0', mint: '#98ff98', lavender: '#b57edc', coral: '#ff7f50', rose: '#e8a0a8',
  nude: '#e3bc9a', charcoal: '#36454f', tan: '#d2b48c', mustard: '#e1ad01', lilac: '#c8a2c8',
};

const isHex = (v) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v || '');

/** Best-effort hex for a colour name; null when unknown. */
export function colorHex(name, swatches = []) {
  if (!name) return null;
  const s = (swatches || []).find((w) => w?.name?.toLowerCase() === String(name).toLowerCase());
  if (s && isHex(s.hex)) return s.hex;
  if (isHex(name)) return name;
  const key = String(name).trim().toLowerCase();
  return byName.get(key) || EXTRA[key] || null;
}

export { isHex };
