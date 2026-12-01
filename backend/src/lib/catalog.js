// Shared visibility rules for the public catalog.
// A product is public when it is active AND its store is active.
const ACTIVE_VENDOR_SQL = "(status IS NULL OR status = 'active')";
const PUBLIC_PRODUCT_SQL =
  "(products.status IS NULL OR products.status = 'active') AND products.vendor_id IN (SELECT id FROM vendors WHERE status IS NULL OR status = 'active')";

module.exports = { ACTIVE_VENDOR_SQL, PUBLIC_PRODUCT_SQL };
