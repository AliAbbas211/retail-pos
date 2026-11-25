import { Navigate, NavLink, Route, BrowserRouter, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './lib/app';
import { LangProvider, useLang } from './lib/i18n';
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

  return (
    <div className="shell">
      <div className="sidebar">
        <h1>Retail POS</h1>
        <div className="who">{user?.name} · {user?.role}</div>
        <nav>
          <NavLink to="/" className={location.pathname === '/' ? 'active' : ''}>{t('nav.dashboard')}</NavLink>
          {canSee('purchases.manage') ? <NavLink to="/suppliers" className={location.pathname.startsWith('/suppliers') || location.pathname.startsWith('/purchases') ? 'active' : ''}>{t('nav.suppliers')}</NavLink> : null}
          <NavLink to="/items" className={location.pathname.startsWith('/items') ? 'active' : ''}>{t('nav.items')}</NavLink>
          {canSee('sales.create') ? <NavLink to="/customers" className={location.pathname.startsWith('/customers') ? 'active' : ''}>{t('nav.customers')}</NavLink> : null}
          {canSee('cashbook.manage') ? <NavLink to="/cashbook" className={location.pathname.startsWith('/cashbook') ? 'active' : ''}>{t('nav.cashbook')}</NavLink> : null}
          {canSee('sales.refund') ? <NavLink to="/returns" className={location.pathname.startsWith('/returns') ? 'active' : ''}>{t('nav.returns')}</NavLink> : null}
        </nav>
        <div style={{ display: 'flex', gap: 6, marginTop: 14 }}>
          <span className={`chip ${lang === 'ur' ? 'active' : ''}`} onClick={() => setLang('ur')}>Roman Urdu</span>
          <span className={`chip ${lang === 'en' ? 'active' : ''}`} onClick={() => setLang('en')}>English</span>
        </div>
        <div className="spacer" />
        <button className="navlike" onClick={logout}>{t('nav.logout')}</button>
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
