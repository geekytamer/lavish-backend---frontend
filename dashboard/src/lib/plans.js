// 1.32.0: store plans shared by the Plans page, store editor and store profile.
import { useQuery } from '@tanstack/react-query';
import { BarChart3, BellRing, NotebookPen, Package, PanelsTopLeft, Stamp, Tag, TicketPercent, Trash2 } from 'lucide-react';
import { useApiClient } from './api.js';
import { getLang, t } from '../i18n/index.js';

export const FEATURE_INFO = [
  { key: 'promo_codes', icon: TicketPercent, label: t("Discount codes"), help: t("The store makes its own codes for its products, with a start and end time.") },
  { key: 'page_builder', icon: PanelsTopLeft, label: t("Store Home page designer"), help: t("The store designs its own Home page in the app.") },
  { key: 'delete_reviews', icon: Trash2, label: t("Delete bad reviews"), help: t("The store can delete customer reviews of its own products.") },
  { key: 'analytics', icon: BarChart3, label: t("Analytics page"), help: t("Views, likes, shares and carts of the store's products.") },
  { key: 'show_stock', icon: Package, label: t("Show stock count"), help: t("The store may show customers how many pieces are left.") },
  { key: 'old_price', icon: Tag, label: t("Old price / sale"), help: t("The store may show an old price crossed out, with the % off.") },
  { key: 'customer_notes', icon: NotebookPen, label: t("Customer notes"), help: t("Customers can add a note to a product, for example a length.") },
  { key: 'follower_alerts', icon: BellRing, label: t("\"New in\" alerts to followers"), help: t("Followers get a phone alert when the store adds new products.") },
  { key: 'loyalty_cards', icon: Stamp, label: t("Loyalty card"), help: t("The store gives customers a stamp card: after a few paid orders, a discount on the next one.") },
];

// A store with no plan keeps what it had before plans (both admin switches off).
export const NO_PLAN_FEATURES = Object.fromEntries(FEATURE_INFO.map((f) => [f.key, !['page_builder', 'delete_reviews', 'loyalty_cards'].includes(f.key)]));

export function usePlans(enabled = true) {
  const api = useApiClient();
  return useQuery({ queryKey: ['plans', api.base], queryFn: () => api.get('/admin/plans'), enabled });
}

export const planName = (plan) => (plan ? (getLang() === 'ar' && plan.nameAr ? plan.nameAr : plan.name) : t("No plan"));

export const productLimitText = (n) => (n ? t("Up to {0} products", { 0: n }) : t("Unlimited products"));

/** The base features of a plan id ('' = no plan). */
export function planFeatures(plans, planId) {
  const plan = (plans || []).find((p) => p.id === planId);
  return plan ? plan.features : NO_PLAN_FEATURES;
}

