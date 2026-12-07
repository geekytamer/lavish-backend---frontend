// Tiny i18n layer for the dashboard: English is the source language and the
// key; Arabic strings live in ./ar.js keyed by the exact English text.
// t('Orders') -> 'الطلبات' when Arabic is on. Placeholders: t('{n} orders', { n: 3 }).
// Missing keys fall back to English, so nothing ever renders blank.
import ar from './ar.js';

const STORAGE_KEY = 'lavish_dashboard_lang';
export const LANGS = ['en', 'ar'];

const readStored = () => {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return LANGS.includes(v) ? v : 'en';
  } catch {
    return 'en';
  }
};

let current = readStored();
const listeners = new Set();

export const getLang = () => current;
export const isRTL = () => current === 'ar';

/** Sets <html lang/dir> so the browser lays the page out right-to-left for Arabic. */
export function applyDocumentLang(lang = current) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

export function setLang(lang) {
  if (!LANGS.includes(lang) || lang === current) return;
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* private mode: language just won't be remembered */
  }
  applyDocumentLang(lang);
  listeners.forEach((fn) => fn(lang));
}

export const subscribeLang = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

const fill = (text, vars) =>
  vars ? text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m)) : text;

/** Translate an English UI string. Non-strings are returned untouched. */
export function t(text, vars) {
  if (typeof text !== 'string') return text;
  const out = current === 'ar' ? ar[text] ?? ar[text.trim()] ?? text : text;
  return fill(out, vars);
}

/** Locale for Intl / date formatting. Arabic UI keeps Western digits (0-9), as is common in Oman dashboards. */
export const intlLocale = () => (current === 'ar' ? 'ar-OM-u-nu-latn' : 'en-US');

applyDocumentLang();
