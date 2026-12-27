import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useMatch } from 'react-router-dom';
import type { Organisation } from '../../shared/types.ts';
import { api, onUnauthorized } from './api.ts';
import { ErrorBanner } from './components.tsx';
import { errorMessage } from './lib.ts';
import { OrgLogo } from './logos.tsx';
import { OrgLayout, OrganisationsProvider } from './org.tsx';
import { ActualsPage } from './pages/Actuals.tsx';
import { BackupPage } from './pages/Backup.tsx';
import { BudgetPage } from './pages/Budget.tsx';
import { ComparePage } from './pages/Compare.tsx';
import { DashboardPage } from './pages/Dashboard.tsx';
import { DataPage } from './pages/Data.tsx';
import { LoginPage } from './pages/Login.tsx';
import { MasterActualsPage } from './pages/MasterActuals.tsx';
import { MasterBudgetPage } from './pages/MasterBudget.tsx';
import { MasterComparePage } from './pages/MasterCompare.tsx';
import { MasterDashboardPage } from './pages/MasterDashboard.tsx';
import { MasterReportsPage } from './pages/MasterReports.tsx';
import { PlannerPage } from './pages/Planner.tsx';
import { RecurringPage } from './pages/Recurring.tsx';
import { RiderPricesPage } from './pages/RiderPrices.tsx';
import { ReportsPage } from './pages/Reports.tsx';
import { NARROW_QUERY, useEdgeSwipe, useMediaQuery } from './responsive.ts';

type AuthState = 'checking' | 'signed-in' | 'signed-out';

const MASTER_NAV = [
  { to: '/master', label: 'Master dashboard', end: true },
  { to: '/master/reports', label: 'Combined reports', end: false },
  { to: '/master/actuals', label: 'Plan vs actual', end: false },
  { to: '/master/compare', label: 'Compare', end: false },
  { to: '/master/budget', label: 'Budget model', end: false },
];

const ORG_NAV = [
  { suffix: '', label: 'Dashboard', end: true },
  { suffix: '/planner', label: 'Weekly planner', end: false },
  { suffix: '/recurring', label: 'Recurring costs', end: false },
  { suffix: '/rider-prices', label: 'Rider prices', end: false },
  { suffix: '/reports', label: 'Reports', end: false },
  { suffix: '/actuals', label: 'Plan vs actual', end: false },
  { suffix: '/compare', label: 'Compare', end: false },
  { suffix: '/budget', label: 'Budget model', end: false },
  { suffix: '/data', label: 'Import & export', end: false },
];

export function App() {
  const [auth, setAuth] = useState<AuthState>('checking');

  useEffect(() => {
    onUnauthorized(() => setAuth('signed-out'));
    api
      .me()
      .then((r) => setAuth(r.authenticated ? 'signed-in' : 'signed-out'))
      .catch(() => setAuth('signed-out'));
  }, []);

  if (auth === 'checking') return null;
  if (auth === 'signed-out') return <LoginPage onSignedIn={() => setAuth('signed-in')} />;
  return <Shell onSignOut={() => setAuth('signed-out')} />;
}

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const [orgs, setOrgs] = useState<Organisation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // On a narrow screen the menu is hidden until it is asked for. On a wide one it is always there.
  const narrow = useMediaQuery(NARROW_QUERY);
  const [menuOpen, setMenuOpen] = useState(false);
  const open = narrow && menuOpen;
  const menuButton = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  // Inside a company's pages the whole app wears that company's colour.
  const orgMatch = useMatch('/o/:org/*');
  const themeOrg = orgs?.find((o) => o.slug === orgMatch?.params.org);
  const openMenu = useCallback(() => setMenuOpen(true), []);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useEdgeSwipe({ enabled: narrow, open, onOpen: openMenu, onClose: closeMenu });

  // Going to another page closes the menu, and so does turning the screen wide.
  useEffect(() => setMenuOpen(false), [pathname, narrow]);

  // While the menu covers the page: Escape closes it (focus goes back to the button) and the page behind does not scroll.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    document.getElementById('sidebar')?.querySelector('a')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  useEffect(() => {
    api
      .organisations()
      .then(setOrgs)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  const signOut = async () => {
    await api.logout().catch(() => undefined);
    onSignOut();
  };

  if (error) return <ErrorBanner message={error} />;
  if (!orgs) return null;

  return (
    <OrganisationsProvider value={orgs}>
      <div
        className={['shell', narrow && 'narrow', themeOrg && 'themed'].filter(Boolean).join(' ')}
        data-org={themeOrg?.slug}
        style={themeOrg ? ({ '--org': themeOrg.color } as CSSProperties) : undefined}
      >
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {narrow && (
          <header className="topbar">
            <button
              ref={menuButton}
              type="button"
              className="menu-button"
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
              aria-controls="sidebar"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <span aria-hidden="true">☰</span>
            </button>
            <span className="topbar-title">
              Soiree<span>HQ</span>
            </span>
          </header>
        )}
        <Sidebar orgs={orgs} onSignOut={signOut} hidden={narrow && !open} open={open} />
        {open && <div className="scrim" onClick={closeMenu} aria-hidden="true" />}
        <main id="main" tabIndex={-1}>
          <Routes>
            <Route path="/master" element={<MasterDashboardPage />} />
            <Route path="/master/reports" element={<MasterReportsPage />} />
            <Route path="/master/actuals" element={<MasterActualsPage />} />
            <Route path="/master/compare" element={<MasterComparePage />} />
            <Route path="/master/budget" element={<MasterBudgetPage />} />
            <Route path="/backup" element={<BackupPage />} />
            <Route path="/o/:org" element={<OrgLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="planner" element={<PlannerPage />} />
              <Route path="planner/:weekId" element={<PlannerPage />} />
              <Route path="recurring" element={<RecurringPage />} />
              <Route path="rider-prices" element={<RiderPricesPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="actuals" element={<ActualsPage />} />
              <Route path="compare" element={<ComparePage />} />
              <Route path="budget" element={<BudgetPage />} />
              <Route path="data" element={<DataPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/master" replace />} />
          </Routes>
        </main>
      </div>
    </OrganisationsProvider>
  );
}

function Sidebar({ orgs, onSignOut, hidden, open }: { orgs: Organisation[]; onSignOut: () => void; hidden: boolean; open: boolean }) {
  const orgMatch = useMatch('/o/:org/*');
  const current = orgs.find((o) => o.slug === orgMatch?.params.org);

  return (
    // `inert` keeps a menu that is slid out of sight out of reach of the keyboard and screen readers.
    <aside id="sidebar" className={open ? 'sidebar open' : 'sidebar'} inert={hidden}>
      <div className="brand">
        Soiree<span>HQ</span>
      </div>

      <nav aria-label="Organisation">
        <ul className="org-switch">
          <li>
            <NavLink to="/master">
              <span className="dot" style={{ background: '#475569' }} aria-hidden="true" />
              All organisations
            </NavLink>
          </li>
          {orgs.map((o) => (
            <li key={o.slug}>
              <NavLink to={`/o/${o.slug}`}>
                <OrgLogo slug={o.slug} name={o.name} height={36} decorative transparent />
                <span className="sr-only">{o.name}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <nav aria-label={current ? `${current.name} pages` : 'Master pages'}>
        <ul>
          {current
            ? ORG_NAV.map((n) => (
                <li key={n.suffix}>
                  <NavLink to={`/o/${current.slug}${n.suffix}`} end={n.end}>
                    {n.label}
                  </NavLink>
                </li>
              ))
            : MASTER_NAV.map((n) => (
                <li key={n.to}>
                  <NavLink to={n.to} end={n.end}>
                    {n.label}
                  </NavLink>
                </li>
              ))}
        </ul>
      </nav>

      <nav aria-label="Data safety">
        <ul>
          <li>
            <NavLink to="/backup">Backup &amp; restore</NavLink>
          </li>
        </ul>
      </nav>

      <button type="button" className="link-button signout" onClick={onSignOut}>
        Sign out
      </button>
    </aside>
  );
}
