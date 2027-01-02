import { useEffect, useState } from "react";
import {
  Activity,
  Cable,
  Camera,
  HeartPulse,
  History,
  LayoutDashboard,
  Menu,
  Moon,
  Settings,
  Sun,
  X,
} from "lucide-react";

import AccountPanel, { type AccountPage } from "./components/AccountPanel";
import EcgPanel from "./components/EcgPanel";
import VisionPanel from "./components/VisionPanel";
import {
  clearSession,
  fetchCurrentAccount,
  getSessionToken,
  type AccountSummary,
  type AlertEvent,
} from "./services/account";
import "./App.css";

type AppPage = "overview" | "vision" | "ecg" | AccountPage;
type AuthenticationState = "checking" | "signed_in" | "signed_out";
type Theme = "light" | "dark";

function ThemeToggle({
  theme,
  onToggle,
  className = "",
}: {
  theme: Theme;
  onToggle: () => void;
  className?: string;
}) {
  const Icon = theme === "dark" ? Sun : Moon;
  const label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button
      className={`theme-toggle ${className}`}
      type="button"
      aria-label={label}
      aria-pressed={theme === "dark"}
      onClick={onToggle}
    >
      <Icon size={16} />
      <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
    </button>
  );
}

const navigation: Array<{
  id: AppPage;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "vision", label: "Local vision", icon: Camera },
  { id: "ecg", label: "ECG graph", icon: Cable },
  { id: "health", label: "Health profile", icon: HeartPulse },
  { id: "alerts", label: "Alert history", icon: History },
  { id: "settings", label: "Settings", icon: Settings },
];

function pageFromHash(): AppPage {
  const page = window.location.hash.slice(1);
  return navigation.some((item) => item.id === page)
    ? (page as AppPage)
    : "overview";
}

function App() {
  const [page, setPage] = useState<AppPage>(pageFromHash);
  const [theme, setTheme] = useState<Theme>(() =>
    window.localStorage.getItem("driveguard-theme") === "dark" ? "dark" : "light",
  );
  const [newAlert, setNewAlert] = useState<AlertEvent | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [authentication, setAuthentication] =
    useState<AuthenticationState>("checking");
  const [currentAccount, setCurrentAccount] = useState<AccountSummary | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem("driveguard-theme", theme);
  }, [theme]);

  function toggleTheme() {
    setTheme((current) => (current === "dark" ? "light" : "dark"));
  }

  useEffect(() => {
    let active = true;
    const token = getSessionToken();
    if (!token) {
      setAuthentication("signed_out");
      window.location.hash = "signin";
      return () => {
        active = false;
      };
    }

    void fetchCurrentAccount(token)
      .then((account) => {
        if (active) {
          setCurrentAccount(account);
          setAuthentication("signed_in");
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        clearSession();
        setAuthError(
          error instanceof Error ? error.message : "Please sign in to continue.",
        );
        setAuthentication("signed_out");
        window.location.hash = "signin";
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const syncPage = () => setPage(pageFromHash());
    window.addEventListener("hashchange", syncPage);
    return () => window.removeEventListener("hashchange", syncPage);
  }, []);

  function handleAuthenticated(account: AccountSummary) {
    setCurrentAccount(account);
    setAuthError(null);
    setAuthentication("signed_in");
    setPage("overview");
    window.location.hash = "overview";
  }

  function handleSignedOut() {
    setCurrentAccount(null);
    setAuthentication("signed_out");
    setPage("overview");
    window.location.hash = "signin";
  }

  if (authentication === "checking") {
    return (
      <main className="auth-loading" aria-live="polite">
        {/* <span className="brand-mark"><Activity size={21} strokeWidth={2.5} /></span> */}
        <p>Checking your account…</p>
      </main>
    );
  }

  if (authentication === "signed_out") {
    return (
      <main className="auth-page">
        <ThemeToggle
          theme={theme}
          onToggle={toggleTheme}
          className="auth-theme-toggle"
        />
        <a className="brand auth-brand" href="#signin" aria-label="DriveGuard">
          {/* <span className="brand-mark"><Activity size={21} strokeWidth={2.5} /></span> */}
          <span>driveguard<span className="brand-ai">.ai</span></span>
        </a>
        <div className="auth-content">
          <div className="auth-welcome">
            <p className="eyebrow">YOUR DRIVEGUARD ACCOUNT</p>
            <h1>Welcome back.</h1>
            <p>Sign in to view your recent activity and manage your monitoring profile.</p>
          </div>
          <AccountPanel
            page="signin"
            newAlert={null}
            authError={authError}
            onAuthenticated={handleAuthenticated}
            onSignedOut={handleSignedOut}
          />
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      {mobileNavOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside className={`app-sidebar ${mobileNavOpen ? "open" : ""}`}>
        <a className="brand" href="#overview" aria-label="DriveGuard home">
          {/* <span className="brand-mark"><Activity size={21} strokeWidth={2.5} /></span> */}
          <span>driveguard<span className="brand-ai">.ai</span></span>
        </a>
        <p className="sidebar-label">WORKSPACE</p>
        <nav className="app-navigation" aria-label="Main navigation">
          {navigation.map(({ id, label, icon: Icon }) => (
            <a
              key={id}
              className={`navigation-link ${page === id ? "active" : ""}`}
              href={`#${id}`}
              aria-current={page === id ? "page" : undefined}
              onClick={() => setMobileNavOpen(false)}
            >
              <Icon size={17} />
              {label}
            </a>
          ))}
        </nav>
        <p className="sidebar-footer-label">Your monitoring workspace</p>
      </aside>

      <div className="app-content">
      <header className="topbar">
        <div className="topbar-title">
          <button
            className="mobile-menu-button"
            aria-label={mobileNavOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            {mobileNavOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
          <span>{navigation.find((item) => item.id === page)?.label}</span>
        </div>
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </header>
      {page !== "vision" && page !== "ecg" && (
        <section className="page-heading">
          <p className="eyebrow">{page === "overview" ? "DASHBOARD" : "DRIVEGUARD"}</p>
          <h1>
            {page === "overview"
              ? "Recent activity"
              : page === "health"
                ? "Health profile"
                : page === "alerts"
                  ? "Alert history"
                  : "Settings and privacy"}
          </h1>
          <p>
            {page === "overview"
              ? "Your recent eye-closure, head-tilt, and possible-yawn alerts."
              : page === "health"
                ? "Manage optional health information associated with your account."
                : page === "alerts"
                  ? "Review camera alerts saved to your account."
                  : "Manage email notifications and your personal data."}
          </p>
        </section>
      )}

      {page === "vision" && (
        <VisionPanel
          onClose={() => {
            window.location.hash = "overview";
          }}
          onAlertSaved={setNewAlert}
          emailAlertsEnabled={currentAccount?.email_alerts_enabled ?? false}
          emailAlertThreshold={currentAccount?.email_alert_threshold ?? 1}
          trustedContactCount={currentAccount?.trusted_contacts.length ?? 0}
          shareLocationInAlerts={
            currentAccount?.share_location_in_alerts ?? false
          }
        />
      )}

      {page === "ecg" && <EcgPanel />}

      {(page === "overview" || page === "health" || page === "alerts" || page === "settings") && (
        <AccountPanel
          page={page}
          newAlert={newAlert}
          onAccountUpdated={setCurrentAccount}
          onAuthenticated={handleAuthenticated}
          onSignedOut={handleSignedOut}
        />
      )}

      <footer className="page-footer">
        <span><Activity size={14} /> DriveGuard</span>
      </footer>
      </div>
    </main>
  );
}

export default App;
