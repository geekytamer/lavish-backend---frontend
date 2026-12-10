import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { fetchAllOrders } from '../lib/stats.js';
import { t } from '../i18n/index.js';

/**
 * Orders for the signed-in role, normalised to one shape:
 * admin  -> every order (paged through the API), items from vendorReceipts
 * vendor -> only this merchant's orders and items, with their own subtotal
 */
export function useOrders() {
  const api = useApiClient();
  const { role, vendorId, isAdmin } = useApp();

  const orders = useQuery({
    queryKey: ['orders', api.base, role, vendorId],
    queryFn: () =>
      isAdmin ? fetchAllOrders(api) : api.get(`/vendors/${vendorId}/orders`).then((d) => d.orders || []),
  });
  // Admin order items carry only product ids; fetch names once.
  const products = useQuery({
    queryKey: ['products', api.base, role, vendorId],
    queryFn: () => api.get('/products').then((d) => d.products || []),
    enabled: isAdmin,
  });
  const vendors = useQuery({
    queryKey: ['vendors', api.base],
    queryFn: () => api.get('/vendors').then((d) => d.vendors || []),
    enabled: isAdmin,
  });

  const data = useMemo(() => {
    const productName = Object.fromEntries((products.data || []).map((p) => [p.id, p.name]));
    const vendorName = Object.fromEntries((vendors.data || []).map((v) => [v.id, v.name]));
    return (orders.data || []).map((o) => {
      const rawItems = isAdmin
        ? Object.values(o.vendorReceipts || {}).flatMap((r) => r.items || [])
        : o.items || [];
      const items = rawItems.map((it) => ({
        ...it,
        product_name: it.product_name || productName[it.product_id] || t("Removed product"),
        vendor_name: vendorName[it.vendor_id] || it.vendor_id,
      }));
      const itemsTotal = items.reduce((s, it) => s + (Number(it.line_total) || 0), 0);
      // A merchant's fulfilment status is the status of their own items.
      const vendorStatus = !isAdmin && items[0]?.status ? items[0].status : null;
      // Pickup or delivery per store, with that store's delivery fee and tax.
      const stores = isAdmin
        ? Object.entries(o.vendorReceipts || {}).map(([vId, r]) => ({
          vendorId: vId, name: vendorName[vId] || vId, mode: r.fulfillment || 'delivery',
          deliveryFee: Number(r.deliveryFee) || 0, taxAmount: Number(r.taxAmount) || 0,
          pickupAddress: r.pickupAddress || null, pickupHours: r.pickupHours || null,
        }))
        : [{ vendorId, name: '', mode: o.fulfillment?.mode || 'delivery', deliveryFee: Number(o.fulfillment?.deliveryFee) || 0, taxAmount: Number(o.fulfillment?.taxAmount) || 0 }];
      const own = isAdmin ? null : stores[0];
      return {
        ...o,
        items,
        itemCount: items.reduce((s, it) => s + (Number(it.quantity) || 0), 0),
        itemsTotal,
        stores,
        ownDeliveryFee: own ? own.deliveryFee : 0,
        ownTax: own ? own.taxAmount : 0,
        // Amount this viewer bills: full order total for admin, own items for a merchant.
        amount: isAdmin ? Number(o.total) || 0 : (Number(o.subtotal ?? itemsTotal) || 0) + (own ? own.deliveryFee + own.taxAmount : 0),
        status: String(vendorStatus || o.status || 'pending').toLowerCase(),
        payment_status: String(o.payment_status || 'initiated').toLowerCase(),
      };
    });
  }, [orders.data, products.data, vendors.data, isAdmin, vendorId]);

  return { ...orders, data, orders: data };
}
