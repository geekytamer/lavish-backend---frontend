import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import { RequireAuth, RequireRole } from './components/Guards.jsx';
import { SkeletonRows } from './components/States.jsx';
import { AuthPage } from './pages/AuthPage.jsx';
import { useApp } from './context/app-context.js';
import { ADMIN_BASE } from './lib/config.js';

// Route-level code splitting keeps the first load small.
const page = (loader, name) => lazy(() => loader().then((m) => ({ default: m[name] })));
// 1.23.0: the store build (VITE_PORTAL=store) leaves the admin-only pages out
// completely, so nothing about the admin side is downloaded by stores.
const WITH_ADMIN = import.meta.env.VITE_PORTAL !== 'store';
const adminPage = (loader, name) => (WITH_ADMIN ? page(loader, name) : null);
const OverviewPage = adminPage(() => import('./pages/OverviewPage.jsx'), 'OverviewPage');
const MerchantOverviewPage = page(() => import('./pages/MerchantOverviewPage.jsx'), 'MerchantOverviewPage');
const OrdersPage = page(() => import('./pages/OrdersPage.jsx'), 'OrdersPage');
const InvoicesPage = page(() => import('./pages/InvoicesPage.jsx'), 'InvoicesPage');
const VendorsPage = adminPage(() => import('./pages/VendorsPage.jsx'), 'VendorsPage');
const VendorProfilePage = page(() => import('./pages/VendorProfilePage.jsx'), 'VendorProfilePage');
const ProductsPage = page(() => import('./pages/ProductsPage.jsx'), 'ProductsPage');
const PayoutsPage = page(() => import('./pages/PayoutsPage.jsx'), 'PayoutsPage');
const ContentPage = adminPage(() => import('./pages/ContentPage.jsx'), 'ContentPage');
const HomePage = adminPage(() => import('./pages/HomePage.jsx'), 'HomePage');
const PhoneWidgetPage = adminPage(() => import('./pages/PhoneWidgetPage.jsx'), 'PhoneWidgetPage');
const MessagesPage = adminPage(() => import('./pages/MessagesPage.jsx'), 'MessagesPage');
// 1.42.0: the customer policies the app shows, edited by the admin.
const PoliciesPage = adminPage(() => import('./pages/PoliciesPage.jsx'), 'PoliciesPage');
// 1.32.0: stores make their own discount codes too.
const CouponsPage = page(() => import('./pages/CouponsPage.jsx'), 'CouponsPage');
// 1.45.0: Lavish Look's own running costs (admin only).
const ExpensesPage = adminPage(() => import('./pages/ExpensesPage.jsx'), 'ExpensesPage');
const IncomePage = adminPage(() => import('./pages/IncomePage.jsx'), 'IncomePage');
const PlansPage = adminPage(() => import('./pages/PlansPage.jsx'), 'PlansPage');
// 1.35.0: store subscriptions (admin), all prices (admin), and the store's own page.
const SubscriptionsPage = adminPage(() => import('./pages/SubscriptionsPage.jsx'), 'SubscriptionsPage');
const PricesPage = adminPage(() => import('./pages/PricesPage.jsx'), 'PricesPage');
const MySubscriptionPage = page(() => import('./pages/MySubscriptionPage.jsx'), 'MySubscriptionPage');
// 1.36.0: loyalty cards (store page + admin page).
const LoyaltyPage = page(() => import('./pages/LoyaltyPage.jsx'), 'LoyaltyPage');
const AdminLoyaltyPage = adminPage(() => import('./pages/LoyaltyPage.jsx'), 'AdminLoyaltyPage');
// 1.37.0: order problems (complaints, returns, refunds) for stores and the admin.
const ProblemsPage = page(() => import('./pages/ProblemsPage.jsx'), 'ProblemsPage');
const ReviewsPage = page(() => import('./pages/ReviewsPage.jsx'), 'ReviewsPage');
const AnalyticsPage = page(() => import('./pages/AnalyticsPage.jsx'), 'AnalyticsPage');
const StatisticsPage = adminPage(() => import('./pages/StatisticsPage.jsx'), 'StatisticsPage');
const UsersPage = adminPage(() => import('./pages/UsersPage.jsx'), 'UsersPage');
const StorePagePage = page(() => import('./pages/StorePagePage.jsx'), 'StorePagePage');
const DeliveriesPage = page(() => import('./pages/DeliveriesPage.jsx'), 'DeliveriesPage');
const DeliveryCompaniesPage = page(() => import('./pages/DeliveryCompaniesPage.jsx'), 'DeliveryCompaniesPage');
const NotificationsPage = page(() => import('./pages/NotificationsPage.jsx'), 'NotificationsPage');

function Home() {
  const { isVendor } = useApp();
  return isVendor || !OverviewPage ? <MerchantOverviewPage /> : <OverviewPage />;
}

export default function App() {
  const { portal } = useApp();
  // Admins live under /admin, store owners at the root. The basename keeps
  // every link inside the right door without changing each page.
  return (
    <BrowserRouter basename={portal === 'admin' ? ADMIN_BASE : undefined}>
      <Suspense fallback={<div style={{ padding: 32 }}><SkeletonRows rows={6} /></div>}>
        <Routes>
          <Route path="/login" element={<AuthPage />} />
          <Route element={<RequireAuth />}>
            <Route element={<Layout />}>
              <Route path="/" element={<Home />} />
              <Route path="/orders" element={<OrdersPage />} />
              <Route path="/invoices" element={<InvoicesPage />} />
              <Route path="/deliveries" element={<DeliveriesPage />} />
              <Route path="/products" element={<ProductsPage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/payouts" element={<PayoutsPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/reviews" element={<ReviewsPage />} />
              <Route path="/problems" element={<ProblemsPage />} />
              <Route path="/coupons" element={<CouponsPage />} />

              {portal === 'store' ? (
              <Route element={<RequireRole roles={['vendor']} />}>
                <Route path="/vendor/profile" element={<VendorProfilePage />} />
                <Route path="/store-page" element={<StorePagePage />} />
                <Route path="/delivery-companies" element={<DeliveryCompaniesPage />} />
                <Route path="/subscription" element={<MySubscriptionPage />} />
                <Route path="/loyalty" element={<LoyaltyPage />} />
              </Route>
              ) : null}

              {WITH_ADMIN && portal === 'admin' ? (
              <Route element={<RequireRole roles={['admin']} />}>
                <Route path="/statistics" element={<StatisticsPage />} />
                <Route path="/income" element={<IncomePage />} />
                <Route path="/expenses" element={<ExpensesPage />} />
                <Route path="/vendors" element={<VendorsPage />} />
                <Route path="/vendors/:id" element={<VendorProfilePage />} />
                <Route path="/vendors/:id/store-page" element={<StorePagePage />} />
                <Route path="/content" element={<ContentPage />} />
                <Route path="/home-page" element={<HomePage />} />
                <Route path="/phone-widget" element={<PhoneWidgetPage />} />
                <Route path="/messages" element={<MessagesPage />} />
                <Route path="/policies" element={<PoliciesPage />} />
                <Route path="/plans" element={<PlansPage />} />
                <Route path="/subscriptions" element={<SubscriptionsPage />} />
                <Route path="/prices" element={<PricesPage />} />
                <Route path="/loyalty" element={<AdminLoyaltyPage />} />
                <Route path="/users" element={<UsersPage />} />
              </Route>
              ) : null}

              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
