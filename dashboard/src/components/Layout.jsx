import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BadgeDollarSign,
  BarChart3,
  ChevronDown,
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
  ScrollText,
  Store,
  MessageCircle,
  Tag,
  Truck,
  Building2,
  Users,
  Wallet,
  WalletCards,
} from 'lucide-react';
import { useApp } from '../context/app-context.js';
import { version as appVersion } from '../../package.json';
import { t } from '../i18n/index.js';
import { LanguageToggle } from './LanguageToggle.jsx';
import { NotificationBell } from './NotificationBell.jsx';
import { LLMark } from './LLMark.jsx';

// 1.35.0 (owner: "the dashboard is heavy"): fewer, grouped items. Invoices
// open from each order; Analytics (admin) lives in Statistics; Store plans
// are edited from Prices. Those pages still work by their address.
// 1.42.0 (owner, 2026-12-21): the admin menu shows only its sections; tap a
// section to open its pages (one section open at a time). The section of
// the page you are on opens by itself.
const adminGroups = [
  { id: 'overview', label: t("Overview"), icon: LayoutDashboard, items: [
    { to: '/', label: t("Home"), icon: LayoutDashboard, end: true },
    { to: '/statistics', label: t("Statistics"), icon: BarChart3 },
    { to: '/income', label: t("Income"), icon: BadgeDollarSign },
    { to: '/expenses', label: t("Expenses"), icon: WalletCards },
  ] },
  { id: 'sales', label: t("Sales"), icon: Receipt, items: [
    { to: '/orders', label: t("Orders"), icon: Receipt },
    { to: '/deliveries', label: t("Deliveries"), icon: Truck },
    { to: '/payouts', label: t("Payouts"), icon: Wallet },
    { to: '/problems', label: t("Problems & refunds"), icon: LifeBuoy },
    { to: '/coupons', label: t("Discount codes"), icon: Tag },
    { to: '/loyalty', label: t("Loyalty cards"), icon: Stamp },
  ] },
  { id: 'stores', label: t("Stores"), icon: Store, items: [
    { to: '/vendors', label: t("Stores"), icon: Store },
    { to: '/subscriptions', label: t("Subscriptions"), icon: Crown },
    { to: '/prices', label: t("Prices"), icon: BadgeDollarSign },
    { to: '/products', label: t("Products"), icon: Package },
    { to: '/reviews', label: t("Reviews"), icon: MessageSquare },
  ] },
  { id: 'app', label: t("App"), icon: Smartphone, items: [
    { to: '/home-page', label: t("Home page"), icon: LayoutTemplate },
    { to: '/content', label: t("App content & ads"), icon: Megaphone },
    { to: '/phone-widget', label: t("Phone widget"), icon: Smartphone },
    { to: '/messages', label: t("Messages"), icon: MessageCircle },
    { to: '/policies', label: t("Policies"), icon: ScrollText },
  ] },
  { id: 'people', label: t("People"), icon: Users, items: [
    { to: '/users', label: t("Users"), icon: Users },
  ] },
];

// Which section holds this address ("/vendors/abc" belongs to Stores).
const groupOf = (path) =>
  adminGroups.find((g) => g.items.some((i) => (i.end ? path === i.to : path === i.to || path.startsWith(`${i.to}/`))))?.id || null;

function NavItem({ item, nested }) {
  return (
    <NavLink to={item.to} end={item.end} className={({ isActive }) => `nav-link ${nested ? 'nested' : ''} ${isActive ? 'active' : ''}`}>
      <item.icon size={nested ? 16 : 18} />
      <span className="truncate">{item.label}</span>
    </NavLink>
  );
}

function AdminNav({ path }) {
  const current = groupOf(path);
  const [open, setOpen] = useState(current || 'overview');
  // Moving to a page in another section (a link inside a page) opens it.
  const [lastGroup, setLastGroup] = useState(current);
  if (current !== lastGroup) {
    setLastGroup(current);
    if (current) setOpen(current);
  }
  return (
    <nav className="nav">
      {adminGroups.map((g) => {
        const isOpen = open === g.id;
        const holdsPage = current === g.id;
        return (
          <div key={g.id} className={`nav-group ${isOpen ? 'open' : ''}`}>
            <button
              type="button"
              className={`nav-group-head ${holdsPage ? 'current' : ''}`}
              aria-expanded={isOpen}
              aria-controls={`nav-${g.id}`}
              onClick={() => setOpen(isOpen ? null : g.id)}
            >
              <g.icon size={18} />
              <span className="truncate">{g.label}</span>
              <span className="nav-group-count">{g.items.length}</span>
              <ChevronDown size={16} className="nav-group-chevron" />
            </button>
            <div id={`nav-${g.id}`} className="nav-group-items" hidden={!isOpen}>
              {g.items.map((item) => <NavItem key={item.to} item={item} nested />)}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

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
  '/income': t("Income"),
  '/expenses': t("Expenses"),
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
  '/policies': t("Policies"),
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
        {isAdmin ? <AdminNav path={path} /> : (
          <nav className="nav">
            {vendorNav.map((item) =>
              item.section ? (
                <div key={item.section} className="nav-section">
                  {item.section}
                </div>
              ) : (
                <NavItem key={item.to} item={item} />
              ),
            )}
          </nav>
        )}
        <div className="sidebar-foot">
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
