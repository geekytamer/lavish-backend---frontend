// 1.35.0: store subscriptions, shared by the admin pages (Subscriptions,
// Prices) and the store's "My subscription".
import { Gift, Truck } from 'lucide-react';
import { FEATURE_INFO } from './plans.js';
import { formatCurrencyStr, formatDate } from './formatters.jsx';
import { getLang, t } from '../i18n/index.js';

export const SERVICE_INFO = [
  {
    key: 'delivery', icon: Truck, label: t("Delivery by Lavish"),
    help: t("Lavish collects the order from the store and delivers it to the customer."),
  },
  {
    key: 'packing', icon: Gift, label: t("Packing & wrapping by Lavish"),
    help: t("Lavish bags and wraps the store's orders."),
  },
];

// Features a store can also buy alone, outside a package (same list as the server).
export const EXTRA_FEATURES = ['page_builder', 'promo_codes', 'follower_alerts', 'delete_reviews', 'analytics', 'loyalty_cards'];

export const PLAN_LABELS = { basic: t("Basic"), pro: t("Pro") };

const addMonths = (ymd, months) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
};

/**
 * 1.48.0: what `months` months of a package cost (same rule as the server):
 * months that start inside the new-store offer cost the offer price.
 * `p` is a package from /subscriptions/me (price, normalPrice, offerPrice).
 */
export function packageTotal(p, months, offer, from, discounts) {
  // A store's own price (set by Lavish) has no offer and no 6-month %.
  if (p.price !== p.normalPrice && p.offerPrice == null) return Math.round(p.price * months * 1000) / 1000;
  const pct = months === 6 ? discounts?.six || 0 : months === 12 ? discounts?.year || 0 : 0;
  const normalMonth = p.normalPrice * (1 - pct / 100);
  const start = from || new Date().toISOString().slice(0, 10);
  let total = 0;
  for (let i = 0; i < months; i += 1) {
    const inOffer = p.offerPrice != null && offer?.active && (offer.until ? addMonths(start, i) < offer.until : i < offer.months);
    total += inOffer ? p.offerPrice : normalMonth;
  }
  return Math.round(total * 1000) / 1000;
}

/** 1.48.0: the late-renewal flag colours (admin list and store banner). */
export const LATE_PILL = { yellow: 'amber', orange: 'orange', red: 'danger' };

/** 1.48.0: one line about the new-store offer, or null when it does not apply. */
export function offerText(offer) {
  if (!offer?.active) return null;
  if (!offer.until) return t("New store offer: you pay the offer price for your first {0} months after the app launch.", { 0: offer.months });
  return t("New store offer: you pay the offer price until {0}.", { 0: formatDate(offer.until) });
}

/** Readable name of what a payment is for. */
export function itemLabel(kind, item, plans) {
  if (kind === 'plan') {
    const p = (plans || []).find((x) => x.id === item);
    return t("{0} package", { 0: p ? (getLang() === 'ar' && p.nameAr ? p.nameAr : p.name) : PLAN_LABELS[item] || item });
  }
  if (kind === 'service') return SERVICE_INFO.find((s) => s.key === item)?.label || item;
  return FEATURE_INFO.find((f) => f.key === item)?.label || item;
}

export const STATUS_PILL = {
  pending: ['amber', t("Waiting for payment")],
  paid: ['success', t("Paid · turn on")],
  applied: ['brand', t("On")],
  cancelled: ['subtle', t("Cancelled")],
};

// 1.41.0: what each status means, shown on the admin Payments list.
export const STATUS_HELP = {
  pending: t("The store asked but has not paid by card yet."),
  paid: t("Money received. Press Turn on to give it to the store."),
  applied: t("Paid and turned on. Nothing to do."),
  cancelled: t("Given up or replaced by a newer request. Nothing was charged."),
};

export const METHOD_LABEL = {
  card: t("Card"),
  manual: t("Recorded by Lavish"),
  free: t("Per order, from weekly payment"),
  gift: t("Free time from Lavish"),
};

export function priceText(amount, kind) {
  if (kind === 'service') return t("{0} per order", { 0: formatCurrencyStr(amount) });
  return t("{0} a month", { 0: formatCurrencyStr(amount) });
}

export const isEndingSoon = (until) => {
  if (!until) return false;
  const days = (new Date(until) - Date.now()) / 86400000;
  return days <= 31;
};

/** 1.41.0: "12%" with up to 2 decimals. */
export const pctText = (n) => `${Number(n || 0).toLocaleString('en', { maximumFractionDigits: 2 })}%`;

/**
 * What Lavish takes from one order of `sale` OMR (pickup or delivery), for the
 * example on "My subscription". Same rules as the server's payouts.
 */
export function exampleCut(fees, services, sale = 10, delivery = true) {
  const commission = Math.round(sale * (fees.commissionRate || 0) * 10) / 1000;
  const lines = [{ key: 'commission', label: t("Commission {0}", { 0: pctText(fees.commissionRate) }), amount: commission }];
  SERVICE_INFO.forEach((s) => {
    if (!services?.[s.key] || (s.key === 'delivery' && !delivery)) return;
    lines.push({ key: s.key, label: s.label, amount: fees.services[s.key]?.price || 0 });
  });
  const total = Math.round(lines.reduce((sum, l) => sum + l.amount, 0) * 1000) / 1000;
  return { sale, lines, total, youGet: Math.round((sale - total) * 1000) / 1000 };
}
