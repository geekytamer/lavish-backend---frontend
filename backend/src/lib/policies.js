// Customer policies (server 1.42.0, app 2.38.0). The admin edits them in the
// dashboard page "Policies" (English + Arabic); the app shows them on its
// first launch ("Before you start" + I agree) and in the side menu.
//
// Until the admin saves, everyone gets the text in policiesDefault.json, the
// same words app 2.35.0 has built in. Saved as JSON in app_settings.policies.
//
// Shape:
//   { version, updatedAt,
//     summary:  [{ icon, titleEn, titleAr, textEn, textAr }]   (first launch)
//     sections: [{ id, icon, titleEn, titleAr, items: [item] }] (full text) }
//   item: { type, textEn, textAr, boldEn?, boldAr?, detailEn?, detailAr?, badgeEn?, badgeAr? }
//     note       a highlighted sentence in a light purple box
//     heading    small bold heading
//     paragraph  plain text
//     bullet     a point; bold words in front are optional ("Gifts:")
//     row        a case (text), what you get (detail) and a small pill (badge, "7 days")
//     step       a numbered step; the app numbers them 1, 2, 3 by itself
//
// `version` goes up only when the admin ticks "Ask customers to agree again":
// the app then shows the "I agree" page once more to everyone.
const { getSetting, setSetting } = require('./settings');
const DEFAULTS = require('./policiesDefault.json');

const KEY = 'policies';
const ICONS = ['refunds', 'terms', 'privacy', 'phone', 'shield', 'bag', 'bell', 'flag', 'truck', 'gift', 'card', 'chat', 'star', 'info'];
const ITEM_TYPES = ['note', 'heading', 'paragraph', 'bullet', 'row', 'step'];
const MAX_SECTIONS = 20;
const MAX_ITEMS = 80;
const MAX_SUMMARY = 8;
const MAX_TITLE = 120;
const MAX_TEXT = 2000;
const MAX_SHORT = 60;

const defaults = () => JSON.parse(JSON.stringify(DEFAULTS));

function load(db) {
  const raw = getSetting(db, KEY, null);
  if (!raw) return { ...defaults(), custom: false };
  try {
    const saved = JSON.parse(raw);
    if (saved && Array.isArray(saved.sections)) return { ...saved, custom: true };
  } catch (e) {
    /* broken setting: fall back to the defaults below */
  }
  return { ...defaults(), custom: false };
}

const str = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);
const icon = (v, fallback) => (ICONS.includes(v) ? v : fallback);

// Turns whatever the dashboard sent into a clean policy, or returns
// { error } with a message the dashboard shows.
function clean(body) {
  if (!body || typeof body !== 'object') return { error: 'policies must be an object' };
  const sections = Array.isArray(body.sections) ? body.sections : null;
  if (!sections) return { error: 'sections must be a list' };
  if (sections.length > MAX_SECTIONS) return { error: `At most ${MAX_SECTIONS} sections` };
  const summary = Array.isArray(body.summary) ? body.summary : [];
  if (summary.length > MAX_SUMMARY) return { error: `At most ${MAX_SUMMARY} points on the first page` };

  const outSummary = [];
  for (const s of summary) {
    const p = {
      icon: icon(s?.icon, 'info'),
      titleEn: str(s?.titleEn, MAX_TITLE),
      titleAr: str(s?.titleAr, MAX_TITLE),
      textEn: str(s?.textEn, MAX_TEXT),
      textAr: str(s?.textAr, MAX_TEXT),
    };
    if (!p.titleEn && !p.titleAr && !p.textEn && !p.textAr) continue; // empty point: drop it
    outSummary.push(p);
  }

  const outSections = [];
  const ids = new Set();
  for (const [i, s] of sections.entries()) {
    const titleEn = str(s?.titleEn, MAX_TITLE);
    const titleAr = str(s?.titleAr, MAX_TITLE);
    if (!titleEn && !titleAr) return { error: `Section ${i + 1} needs a title` };
    let id = str(s?.id, 40).toLowerCase().replace(/[^a-z0-9_-]/g, '') || `section-${i + 1}`;
    while (ids.has(id)) id = `${id}-${i + 1}`;
    ids.add(id);
    const items = Array.isArray(s?.items) ? s.items : [];
    if (items.length > MAX_ITEMS) return { error: `At most ${MAX_ITEMS} lines in a section` };
    const outItems = [];
    for (const it of items) {
      const type = ITEM_TYPES.includes(it?.type) ? it.type : 'paragraph';
      const line = { type, textEn: str(it?.textEn, MAX_TEXT), textAr: str(it?.textAr, MAX_TEXT) };
      if (type === 'bullet') {
        const boldEn = str(it?.boldEn, MAX_SHORT * 2);
        const boldAr = str(it?.boldAr, MAX_SHORT * 2);
        if (boldEn || boldAr) Object.assign(line, { boldEn, boldAr });
      }
      if (type === 'row') {
        Object.assign(line, {
          detailEn: str(it?.detailEn, MAX_TITLE * 2),
          detailAr: str(it?.detailAr, MAX_TITLE * 2),
          badgeEn: str(it?.badgeEn, MAX_SHORT),
          badgeAr: str(it?.badgeAr, MAX_SHORT),
        });
      }
      if (!line.textEn && !line.textAr && !line.boldEn && !line.boldAr) continue; // empty line: drop it
      outItems.push(line);
    }
    outSections.push({ id, icon: icon(s?.icon, 'terms'), titleEn, titleAr, items: outItems });
  }
  return { summary: outSummary, sections: outSections };
}

// Saves the admin's text. askAgain: everyone must tap "I agree" again.
function save(db, body) {
  const c = clean(body);
  if (c.error) return c;
  const before = load(db);
  const version = (Number(before.version) || 1) + (body.askAgain ? 1 : 0);
  const policy = { version, updatedAt: new Date().toISOString(), summary: c.summary, sections: c.sections };
  setSetting(db, KEY, JSON.stringify(policy));
  return { ...policy, custom: true };
}

// Back to the original words. Keeps the version so nobody is asked again.
function reset(db) {
  const before = load(db);
  const policy = { ...defaults(), version: Number(before.version) || 1, updatedAt: new Date().toISOString() };
  setSetting(db, KEY, JSON.stringify(policy));
  return { ...policy, custom: true };
}

const publicPolicy = (p) => ({ version: p.version, updatedAt: p.updatedAt, summary: p.summary, sections: p.sections });

module.exports = { load, save, reset, clean, defaults, publicPolicy, ICONS, ITEM_TYPES };
