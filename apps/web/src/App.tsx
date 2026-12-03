import { Navigate, NavLink, Route, BrowserRouter, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './lib/app';
import { LangProvider, useLang } from './lib/i18n';
import { Icon, type IconName } from './lib/icons';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Suppliers from './pages/Suppliers';
import SupplierDetail from './pages/SupplierDetail';
import NewPurchase from './pages/NewPurchase';
import PurchaseDetail from './pages/PurchaseDetail';
import Items from './pages/Items';
import Cashbook from './pages/Cashbook';
import { Customers, CustomerDetail } from './pages/Customers';
import { Returns, ReturnDetail } from './pages/Returns';

function Shell({ children }: { children: React.ReactNode }) {
  const { core, user, logout } = useApp();
  const { lang, setLang, t } = useLang();
  const location = useLocation();
  const canSee = (perm: Parameters<typeof core.session.can>[0]) => core.session.can(perm);

  const navItem = (to: string, icon: IconName, label: string, active: boolean) => (
    <NavLink to={to} className={active ? 'active' : ''}>
      <span className="nav-icon"><Icon name={icon} size={17} /></span>
      {label}
    </NavLink>
  );

  return (
    <div className="shell">
      <div className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Icon name="logo" size={19} /></span>
          <h1>Retail POS</h1>
        </div>
        <div className="who">
          <span className="who-avatar">{(user?.name ?? '?').slice(0, 1).toUpperCase()}</span>
          <span>{user?.name} <span className="who-role">· {user?.role}</span></span>
        </div>
        <nav>
          {navItem('/', 'dashboard', t('nav.dashboard'), location.pathname === '/')}
          {canSee('purchases.manage') ? navItem('/suppliers', 'suppliers', t('nav.suppliers'), location.pathname.startsWith('/suppliers') || location.pathname.startsWith('/purchases')) : null}
          {navItem('/items', 'items', t('nav.items'), location.pathname.startsWith('/items'))}
          {canSee('sales.create') ? navItem('/customers', 'customers', t('nav.customers'), location.pathname.startsWith('/customers')) : null}
          {canSee('cashbook.manage') ? navItem('/cashbook', 'cashbook', t('nav.cashbook'), location.pathname.startsWith('/cashbook')) : null}
          {canSee('sales.refund') ? navItem('/returns', 'returns', t('nav.returns'), location.pathname.startsWith('/returns')) : null}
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
            <Route path="/suppliers" element={<Protected><Suppliers /></Protected>} />
            <Route path="/suppliers/:id" element={<Protected><SupplierDetail /></Protected>} />
            <Route path="/purchases/new" element={<Protected><NewPurchase /></Protected>} />
            <Route path="/purchases/:id" element={<Protected><PurchaseDetail /></Protected>} />
            <Route path="/items" element={<Protected><Items /></Protected>} />
            <Route path="/customers" element={<Protected><Customers /></Protected>} />
            <Route path="/customers/:id" element={<Protected><CustomerDetail /></Protected>} />
            <Route path="/cashbook" element={<Protected><Cashbook /></Protected>} />
            <Route path="/returns" element={<Protected><Returns /></Protected>} />
            <Route path="/returns/:saleId" element={<Protected><ReturnDetail /></Protected>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AppProvider>
    </LangProvider>
  );
}
