import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  FileText,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Package,
  Receipt,
  Store,
  Tag,
  Users,
  Wallet,
} from 'lucide-react';
import { useApp } from '../context/app-context.js';
import { version as appVersion } from '../../package.json';

const adminNav = [
  { section: 'Overview' },
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/statistics', label: 'Statistics', icon: BarChart3 },
  { to: '/analytics', label: 'Analytics', icon: Activity },
  { section: 'Sales' },
  { to: '/orders', label: 'Orders', icon: Receipt },
  { to: '/invoices', label: 'Invoices', icon: FileText },
  { to: '/payouts', label: 'Payouts', icon: Wallet },
  { to: '/coupons', label: 'Coupons', icon: Tag },
  { section: 'Marketplace' },
  { to: '/vendors', label: 'Merchants', icon: Store },
  { to: '/products', label: 'Products', icon: Package },
  { to: '/reviews', label: 'Reviews', icon: MessageSquare },
  { to: '/content', label: 'App content & ads', icon: Megaphone },
  { section: 'People' },
  { to: '/users', label: 'Users', icon: Users },
];

const vendorNav = [
  { section: 'Overview' },
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/analytics', label: 'Analytics', icon: Activity },
  { section: 'Store' },
  { to: '/products', label: 'Products', icon: Package },
  { to: '/orders', label: 'Orders', icon: Receipt },
  { to: '/invoices', label: 'Invoices', icon: FileText },
  { to: '/payouts', label: 'My payments', icon: Wallet },
  { to: '/vendor/profile', label: 'Store profile', icon: Store },
];

const titles = {
  '/statistics': 'Statistics',
  '/': 'Dashboard',
  '/orders': 'Orders',
  '/invoices': 'Invoices',
  '/vendors': 'Merchants',
  '/products': 'Products',
  '/payouts': 'Payouts',
  '/content': 'App content & ads',
  '/coupons': 'Coupons',
  '/reviews': 'Reviews',
  '/users': 'Users',
  '/analytics': 'Analytics',
  '/vendor/profile': 'Store profile',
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
  const title = path.startsWith('/vendors/') ? 'Merchant profile' : titles[path] || 'Dashboard';

  useEffect(() => {
    document.title = `${title} · Lavish ${isAdmin ? 'Admin' : 'Merchant'}`;
  }, [title, isAdmin]);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${navOpen ? 'open' : ''}`} aria-label="Main navigation">
        <Link to="/" className="brand">
          <div className="brand-mark">L</div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">Lavish</div>
            <div className="brand-subtitle">{isAdmin ? 'Super admin' : 'Merchant dashboard'}</div>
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
          <button type="button" className="nav-link danger-hover" onClick={() => {
              qc.clear();
              logout();
            }} style={{ width: '100%', border: 'none', background: 'none', cursor: 'pointer', font: 'inherit' }}>
            <LogOut size={18} />
            <span>Sign out</span>
          </button>
          <div className="muted xs" style={{ padding: '0 12px' }}>Version {appVersion}</div>
        </div>
      </aside>
      {navOpen ? <div className="scrim" onClick={() => setNavOpen(false)} aria-hidden="true" /> : null}
      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="icon-btn menu-btn" onClick={() => setNavOpen(true)} aria-label="Open menu">
              <Menu size={18} />
            </button>
            <div style={{ minWidth: 0 }}>
              <p className="eyebrow">{isAdmin ? 'Super admin' : 'Merchant'}</p>
              <h1 className="page-title truncate">{title}</h1>
            </div>
          </div>
          <div className="topbar-actions">
            <div className="user-chip" title={email || undefined}>
              <div className="avatar">{(email || role || '?')[0].toUpperCase()}</div>
              <div style={{ minWidth: 0, maxWidth: 200 }}>
                <div className="chip-subtitle truncate">{email || (isAdmin ? 'Admin' : 'Merchant')}</div>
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
