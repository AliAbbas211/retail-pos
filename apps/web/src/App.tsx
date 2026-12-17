import { Navigate, NavLink, Route, BrowserRouter, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './lib/app';
import { LangProvider, useLang } from './lib/i18n';
import { Icon, type IconName } from './lib/icons';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Sale from './pages/Sale';
import Settings from './pages/Settings';
import Suppliers from './pages/Suppliers';
import SupplierDetail from './pages/SupplierDetail';
import NewPurchase from './pages/NewPurchase';
import PurchaseDetail from './pages/PurchaseDetail';
import Items from './pages/Items';
import Reports from './pages/Reports';
import Orders from './pages/Orders';
import ActivityLog from './pages/ActivityLog';
import Cashbook from './pages/Cashbook';
import { Customers, CustomerDetail } from './pages/Customers';
import { Returns, ReturnDetail } from './pages/Returns';

function Shell({ children }: { children: React.ReactNode }) {
  const { core, user, logout } = useApp();
  const { lang, setLang, t } = useLang();
  const location = useLocation();
  const canSee = (perm: Parameters<typeof core.session.can>[0]) => core.session.can(perm);

  const navItem = (to: string, icon: IconName, label: string, active: boolean) => (
    <NavLink key={to} to={to} className={active ? 'active' : ''}>
      <span className="nav-icon"><Icon name={icon} size={17} /></span>
      {label}
    </NavLink>
  );

  // Same list drives the desktop sidebar and the mobile bottom tab bar -- one source of truth for
  // what a cashier can reach, since the cashier doing the actual selling is most likely on a phone.
  const items: Array<[string, IconName, string, boolean]> = [];
  items.push(['/', 'dashboard', t('nav.dashboard'), location.pathname === '/']);
  if (canSee('sales.create')) items.push(['/sale', 'receipt', t('nav.sale'), location.pathname.startsWith('/sale')]);
  if (canSee('purchases.manage')) items.push(['/suppliers', 'suppliers', t('nav.suppliers'), location.pathname.startsWith('/suppliers') || location.pathname.startsWith('/purchases')]);
  items.push(['/items', 'items', t('nav.items'), location.pathname.startsWith('/items')]);
  if (canSee('sales.create')) items.push(['/customers', 'customers', t('nav.customers'), location.pathname.startsWith('/customers')]);
  if (canSee('cashbook.manage')) items.push(['/cashbook', 'cashbook', t('nav.cashbook'), location.pathname.startsWith('/cashbook')]);
  if (canSee('sales.refund')) items.push(['/returns', 'returns', t('nav.returns'), location.pathname.startsWith('/returns')]);
  if (canSee('orders.manage')) items.push(['/orders', 'orders', t('nav.orders'), location.pathname.startsWith('/orders')]);
  if (canSee('reports.view')) items.push(['/reports', 'reports', t('nav.reports'), location.pathname.startsWith('/reports')]);
  if (canSee('reports.view')) items.push(['/activity-log', 'activity', t('nav.activityLog'), location.pathname.startsWith('/activity-log')]);
  if (core.session.can('settings.manage') || user?.role !== 'CASHIER') items.push(['/settings', 'settings', t('nav.settings'), location.pathname.startsWith('/settings')]);

  return (
    <div className="shell">
      <div className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Icon name="logo" size={19} /></span>
          <h1>Retail POS</h1>
          <button className="navlike mobile-logout" onClick={logout}><Icon name="logout" size={18} /></button>
        </div>
        <div className="who">
          <span className="who-avatar">{(user?.name ?? '?').slice(0, 1).toUpperCase()}</span>
          <span>{user?.name} <span className="who-role">· {user?.role}</span></span>
        </div>
        <nav className="desktop-nav">
          {items.map(([to, icon, label, active]) => navItem(to, icon, label, active))}
        </nav>
        <div style={{ display: 'flex', gap: 6, marginTop: 14 }}>
          <span className={`chip ${lang === 'ur' ? 'active' : ''}`} onClick={() => setLang('ur')}>Roman Urdu</span>
          <span className={`chip ${lang === 'en' ? 'active' : ''}`} onClick={() => setLang('en')}>English</span>
        </div>
        <div className="spacer" />
        <button className="navlike" onClick={logout}>
          <span className="nav-icon"><Icon name="logout" size={17} /></span>
          {t('nav.logout')}
        </button>
      </div>
      <div className="main">{children}</div>
      <nav className="mobile-nav">
        {items.map(([to, icon, label, active]) => (
          <NavLink key={to} to={to} className={active ? 'active' : ''}>
            <Icon name={icon} size={20} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function Protected({ children }: { children: React.ReactNode }) {
  const { signedIn } = useApp();
  if (!signedIn) return <Navigate to="/login" replace />;
  return <Shell>{children}</Shell>;
}

function LoadingFallback() {
  const { t } = useLang();
  return <div className="empty">{t('common.loading')}</div>;
}

export default function App() {
  return (
    <LangProvider>
      <AppProvider fallback={<LoadingFallback />}>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<Protected><Dashboard /></Protected>} />
            <Route path="/sale" element={<Protected><Sale /></Protected>} />
            <Route path="/suppliers" element={<Protected><Suppliers /></Protected>} />
            <Route path="/suppliers/:id" element={<Protected><SupplierDetail /></Protected>} />
            <Route path="/purchases/new" element={<Protected><NewPurchase /></Protected>} />
            <Route path="/purchases/:id" element={<Protected><PurchaseDetail /></Protected>} />
            <Route path="/items" element={<Protected><Items /></Protected>} />
            <Route path="/reports" element={<Protected><Reports /></Protected>} />
            <Route path="/orders" element={<Protected><Orders /></Protected>} />
            <Route path="/activity-log" element={<Protected><ActivityLog /></Protected>} />
            <Route path="/customers" element={<Protected><Customers /></Protected>} />
            <Route path="/customers/:id" element={<Protected><CustomerDetail /></Protected>} />
            <Route path="/cashbook" element={<Protected><Cashbook /></Protected>} />
            <Route path="/returns" element={<Protected><Returns /></Protected>} />
            <Route path="/returns/:saleId" element={<Protected><ReturnDetail /></Protected>} />
            <Route path="/settings" element={<Protected><Settings /></Protected>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AppProvider>
    </LangProvider>
  );
}
