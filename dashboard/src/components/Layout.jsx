import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  KeyRound,
  BadgeDollarSign,
  BarChart3,
  Crown,
  LayoutDashboard,
  LayoutTemplate,
  LifeBuoy,
  PanelsTopLeft,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Package,
  Smartphone,
  Stamp,
  Receipt,
  Store,
  MessageCircle,
  Tag,
  Truck,
  Building2,
  Users,
  Wallet,
} from 'lucide-react';
import { useApp } from '../context/app-context.js';
import { version as appVersion } from '../../package.json';
import { t } from '../i18n/index.js';
import { LanguageToggle } from './LanguageToggle.jsx';
import { NotificationBell } from './NotificationBell.jsx';
import { LLMark } from './LLMark.jsx';
import { ChangePasswordDialog } from './ChangePasswordDialog.jsx';

// 1.35.0 (owner: "the dashboard is heavy"): fewer, grouped items. Invoices
// open from each order; Analytics (admin) lives in Statistics; Store plans
// are edited from Prices. Those pages still work by their address.
const adminNav = [
  { section: t("Overview") },
  { to: '/', label: t("Home"), icon: LayoutDashboard, end: true },
  { to: '/statistics', label: t("Statistics"), icon: BarChart3 },
  { section: t("Sales") },
  { to: '/orders', label: t("Orders"), icon: Receipt },
  { to: '/deliveries', label: t("Deliveries"), icon: Truck },
  { to: '/payouts', label: t("Payouts"), icon: Wallet },
  { to: '/problems', label: t("Problems & refunds"), icon: LifeBuoy },
  { to: '/coupons', label: t("Discount codes"), icon: Tag },
  { to: '/loyalty', label: t("Loyalty cards"), icon: Stamp },
  { section: t("Stores") },
  { to: '/vendors', label: t("Stores"), icon: Store },
  { to: '/subscriptions', label: t("Subscriptions"), icon: Crown },
  { to: '/prices', label: t("Prices"), icon: BadgeDollarSign },
  { to: '/products', label: t("Products"), icon: Package },
  { to: '/reviews', label: t("Reviews"), icon: MessageSquare },
  { section: t("App") },
  { to: '/home-page', label: t("Home page"), icon: LayoutTemplate },
  { to: '/content', label: t("App content & ads"), icon: Megaphone },
  { to: '/phone-widget', label: t("Phone widget"), icon: Smartphone },
  { to: '/messages', label: t("Messages"), icon: MessageCircle },
  { section: t("People") },
  { to: '/users', label: t("Users"), icon: Users },
];

const vendorNav = [
  { section: t("My store") },
  { to: '/', label: t("Home"), icon: LayoutDashboard, end: true },
  { to: '/orders', label: t("Orders"), icon: Receipt },
  { to: '/deliveries', label: t("Deliveries"), icon: Truck },
  { to: '/products', label: t("Products"), icon: Package },
  { to: '/payouts', label: t("My payments"), icon: Wallet },
  { to: '/problems', label: t("Problems & refunds"), icon: LifeBuoy },
  { section: t("Grow") },
  { to: '/coupons', label: t("Discount codes"), icon: Tag },
  { to: '/loyalty', label: t("Loyalty card"), icon: Stamp },
  { to: '/reviews', label: t("Reviews"), icon: MessageSquare },
  { to: '/analytics', label: t("Analytics"), icon: Activity },
  { section: t("Settings") },
  { to: '/vendor/profile', label: t("Store profile"), icon: Store },
  { to: '/store-page', label: t("Store Home page"), icon: PanelsTopLeft },
  { to: '/delivery-companies', label: t("Delivery companies"), icon: Building2 },
  { to: '/subscription', label: t("My subscription"), icon: Crown },
];

const titles = {
  '/statistics': t("Statistics"),
  '/': t("Home"),
  '/subscriptions': t("Store subscriptions"),
  '/prices': t("Prices"),
  '/loyalty': t("Loyalty cards"),
  '/subscription': t("My subscription"),
  '/orders': t("Orders"),
  '/invoices': t("Invoices"),
  '/deliveries': t("Deliveries"),
  '/delivery-companies': t("Delivery companies"),
  '/vendors': t("Stores"),
  '/products': t("Products"),
  '/payouts': t("Payouts"),
  '/content': t("App content & ads"),
  '/home-page': t("Home page"),
  '/phone-widget': t("Phone widget"),
  '/messages': t("Messages"),
  '/coupons': t("Discount codes"),
  '/plans': t("Store plans"),
  '/reviews': t("Reviews"),
  '/problems': t("Problems & refunds"),
  '/users': t("Users"),
  '/analytics': t("Analytics"),
  '/vendor/profile': t("Store profile"),
  '/store-page': t("Store Home page"),
  '/notifications': t("Notifications"),
};

export default function Layout() {
  const { logout, role, email } = useApp();
  const location = useLocation();
  const qc = useQueryClient();
  const [navOpen, setNavOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const isAdmin = role === 'admin';

  // Close the mobile drawer on navigation.
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    setNavOpen(false);
  }

  const path = location.pathname;
  const title = path === '/loyalty' && !isAdmin ? t("Loyalty card") : path.endsWith('/store-page') ? t("Store Home page") : path.startsWith('/vendors/') ? t("Merchant profile") : titles[path] || t("Dashboard");

  useEffect(() => {
    document.title = t("{0} · Lavish Look {1}", { 0: title, 1: isAdmin ? t("Admin") : t("Merchant") });
  }, [title, isAdmin]);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${navOpen ? 'open' : ''}`} aria-label={t("Main navigation")}>
        <Link to="/" className="brand">
          <div className="brand-mark"><LLMark size={40} first="#ffffff" second="#C7A2F0" /></div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">{t("Lavish Look")}</div>
            <div className="brand-subtitle">{isAdmin ? t("Super admin") : t("Merchant dashboard")}</div>
          </div>
        </Link>
        <nav className="nav">
          {(isAdmin ? adminNav : vendorNav).map((item) =>
            item.section ? (
              <div key={item.section} className="nav-section">
                {item.section}
              </div>
            ) : (
              <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                <item.icon size={18} />
                <span className="truncate">{item.label}</span>
              </NavLink>
            ),
          )}
        </nav>
        <div className="sidebar-foot">
          <button type="button" className="nav-link" onClick={() => setPasswordOpen(true)} style={{ width: '100%', border: 'none', background: 'none', cursor: 'pointer', font: 'inherit' }}>
            <KeyRound size={18} />
            <span>{t("Change password")}</span>
          </button>
          <button type="button" className="nav-link danger-hover" onClick={() => {
              qc.clear();
              logout();
            }} style={{ width: '100%', border: 'none', background: 'none', cursor: 'pointer', font: 'inherit' }}>
            <LogOut size={18} />
            <span>{t("Sign out")}</span>
          </button>
          <div className="muted xs" style={{ padding: '0 12px' }}>{t("Version")} {appVersion}</div>
        </div>
      </aside>
      <ChangePasswordDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      {navOpen ? <div className="scrim" onClick={() => setNavOpen(false)} aria-hidden="true" /> : null}
      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="icon-btn menu-btn" onClick={() => setNavOpen(true)} aria-label={t("Open menu")}>
              <Menu size={18} />
            </button>
            <div style={{ minWidth: 0 }}>
              <p className="eyebrow">{isAdmin ? t("Super admin") : t("Merchant")}</p>
              <h1 className="page-title truncate">{title}</h1>
            </div>
          </div>
          <div className="topbar-actions">
            <NotificationBell />
            <LanguageToggle />
            <div className="user-chip" title={email || undefined}>
              <div className="avatar">{(email || role || '?')[0].toUpperCase()}</div>
              <div style={{ minWidth: 0, maxWidth: 200 }}>
                <div className="chip-subtitle truncate">{email || (isAdmin ? t("Admin") : t("Merchant"))}</div>
              </div>
            </div>
          </div>
        </header>
        <main className="page" key={path}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
