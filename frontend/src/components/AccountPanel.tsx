import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Download,
  LogIn,
  LogOut,
  Mail,
  Save,
  ShieldCheck,
  Trash2,
  UserPlus,
} from "lucide-react";

import {
  clearSession,
  deleteSMTPSettings,
  deleteAccount,
  exportAccountData,
  fetchAlertHistory,
  fetchCurrentAccount,
  fetchHealthProfile,
  fetchSMTPSettings,
  getSessionToken,
  loginAccount,
  logoutAccount,
  registerAccount,
  resendVerification,
  saveAlertSettings,
  saveSMTPSettings,
  saveHealthProfile,
  setEmailAlerts,
  verifyEmail,
  type AccountSummary,
  type AlertEvent,
  type HealthProfileInput,
  type SMTPSettingsInput,
} from "../services/account";

type AuthMode = "login" | "register";

export type AccountPage = "overview" | "health" | "alerts" | "settings";
type AccountPanelPage = AccountPage | "signin";

type AccountPanelProps = {
  page: AccountPanelPage;
  newAlert: AlertEvent | null;
  authError?: string | null;
  onAuthenticated: (account: AccountSummary) => void;
  onAccountUpdated?: (account: AccountSummary) => void;
  onSignedOut: () => void;
};

const EMPTY_PROFILE: HealthProfileInput = {
  date_of_birth: null,
  emergency_contact_name: null,
  emergency_contact_email: null,
  conditions: [],
  allergies: [],
  medications: [],
};

const EMPTY_SMTP_FORM: SMTPSettingsInput = {
  host: "smtp.gmail.com",
  port: 587,
  username: "",
  password: "",
  sender_email: "",
  use_tls: true,
};

const ALERT_SERIES: Array<{
  type: AlertEvent["event_type"];
  label: string;
  color: string;
}> = [
  { type: "PROLONGED_EYE_CLOSURE", label: "Eye closure", color: "#df655f" },
  { type: "SUSTAINED_HEAD_TILT", label: "Head tilt", color: "#4b8aa2" },
  { type: "SUSTAINED_YAWNING", label: "Possible yawn", color: "#8a6aa8" },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function EventActivityCharts({ events }: { events: AlertEvent[] }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (6 - index));
    return {
      date,
      key: dateKey(date),
      label: date.toLocaleDateString(undefined, { weekday: "short" }),
      counts: Object.fromEntries(
        ALERT_SERIES.map(({ type }) => [type, 0]),
      ) as Record<AlertEvent["event_type"], number>,
    };
  });
  const dayLookup = new Map(days.map((day) => [day.key, day]));

  for (const event of events) {
    const day = dayLookup.get(dateKey(new Date(event.occurred_at)));
    if (day) day.counts[event.event_type] += 1;
  }

  const dayMax = Math.max(
    1,
    ...days.map((day) =>
      ALERT_SERIES.reduce((sum, item) => sum + day.counts[item.type], 0),
    ),
  );
  const chartMax = Math.max(4, Math.ceil(dayMax / 4) * 4);
  const plot = { left: 44, top: 17, width: 620, height: 154 };
  const barWidth = 13;
  const barGap = 4;
  const groupWidth =
    ALERT_SERIES.length * barWidth + (ALERT_SERIES.length - 1) * barGap;
  const groupGap = (plot.width - days.length * groupWidth) / days.length;

  const monthAgo = new Date(today);
  monthAgo.setDate(today.getDate() - 29);
  const recentEvents = events.filter(
    (event) => new Date(event.occurred_at) >= monthAgo,
  );
  const recentTypeCounts = ALERT_SERIES.map((item) => ({
    ...item,
    count: recentEvents.filter((event) => event.event_type === item.type).length,
  }));
  const totalRecent = recentTypeCounts.reduce((sum, item) => sum + item.count, 0);
  const circumference = 2 * Math.PI * 48;
  let donutOffset = 0;

  return (
    <div className="activity-charts-grid">
      <section className="activity-chart-card" aria-labelledby="weekly-alerts-title">
        <div className="subsection-heading">
          <div>
            <h3 id="weekly-alerts-title">Alerts by day</h3>
            <p>Daily counts for the last seven days.</p>
          </div>
          <span className="chart-period">7 days</span>
        </div>
        <div className="activity-chart-scroll">
          <svg
            className="weekly-alert-chart"
            viewBox="0 0 700 220"
            role="img"
            aria-label={`Alert counts by day for the last seven days. ${totalRecent} alerts in the last 30 days.`}
          >
            {[0, 1, 2, 3, 4].map((line) => {
              const y = plot.top + (plot.height / 4) * line;
              const value = Math.round(chartMax * (1 - line / 4));
              return (
                <g key={line}>
                  <line
                    x1={plot.left}
                    y1={y}
                    x2={plot.left + plot.width}
                    y2={y}
                    className="chart-grid-line"
                  />
                  <text x="30" y={y + 3} className="chart-axis-label" textAnchor="end">
                    {value}
                  </text>
                </g>
              );
            })}
            {days.map((day, dayIndex) => {
              const groupLeft =
                plot.left + dayIndex * (groupWidth + groupGap) + groupGap / 2;
              return (
                <g key={day.key}>
                  {ALERT_SERIES.map((item, seriesIndex) => {
                    const count = day.counts[item.type];
                    const height = count === 0 ? 0 : (count / chartMax) * plot.height;
                    const x = groupLeft + seriesIndex * (barWidth + barGap);
                    return (
                      <rect
                        key={item.type}
                        x={x}
                        y={plot.top + plot.height - height}
                        width={barWidth}
                        height={height}
                        rx="4"
                        fill={item.color}
                      >
                        <title>{`${day.label}: ${count} ${item.label.toLowerCase()} alerts`}</title>
                      </rect>
                    );
                  })}
                  <text
                    x={groupLeft + groupWidth / 2}
                    y={plot.top + plot.height + 24}
                    className="chart-axis-label"
                    textAnchor="middle"
                  >
                    {day.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        <ul className="chart-legend">
          {ALERT_SERIES.map((item) => (
            <li key={item.type}>
              <span style={{ backgroundColor: item.color }} />
              {item.label}
            </li>
          ))}
        </ul>
      </section>

      <section className="activity-chart-card type-chart-card" aria-labelledby="alert-types-title">
        <div className="subsection-heading">
          <div>
            <h3 id="alert-types-title">Alert types</h3>
            <p>Breakdown for the last 30 days.</p>
          </div>
          <span className="chart-period">30 days</span>
        </div>
        <div className="donut-chart-wrap">
          <svg
            className="alert-type-donut"
            viewBox="0 0 140 140"
            role="img"
            aria-label={`Alert types in the last 30 days: ${recentTypeCounts.map((item) => `${item.label} ${item.count}`).join(", ")}`}
          >
            <circle
              cx="70"
              cy="70"
              r="48"
              fill="none"
              stroke="var(--chart-track)"
              strokeWidth="17"
            />
            {totalRecent > 0 &&
              recentTypeCounts.map((item) => {
                const length = (item.count / totalRecent) * circumference;
                const currentOffset = donutOffset;
                donutOffset += length;
                return (
                  <circle
                    key={item.type}
                    cx="70"
                    cy="70"
                    r="48"
                    fill="none"
                    stroke={item.color}
                    strokeWidth="17"
                    strokeDasharray={`${length} ${circumference - length}`}
                    strokeDashoffset={-currentOffset}
                    transform="rotate(-90 70 70)"
                  />
                );
              })}
            <text x="70" y="67" className="donut-total" textAnchor="middle">
              {totalRecent}
            </text>
            <text x="70" y="83" className="donut-caption" textAnchor="middle">
              alerts
            </text>
          </svg>
        </div>
        <ul className="type-count-list">
          {recentTypeCounts.map((item) => (
            <li key={item.type}>
              <span className="type-count-label">
                <span style={{ backgroundColor: item.color }} />
                {item.label}
              </span>
              <strong>{item.count}</strong>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function AccountPanel({
  page,
  newAlert,
  authError = null,
  onAuthenticated,
  onAccountUpdated,
  onSignedOut,
}: AccountPanelProps) {
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [profile, setProfile] = useState<HealthProfileInput>(EMPTY_PROFILE);
  const [events, setEvents] = useState<AlertEvent[]>([]);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [smtpForm, setSmtpForm] = useState<SMTPSettingsInput>(EMPTY_SMTP_FORM);
  const [smtpPersonalConfigured, setSmtpPersonalConfigured] = useState(false);
  const [trustedContactsText, setTrustedContactsText] = useState("");
  const [emailAlertThreshold, setEmailAlertThreshold] = useState("1");
  const [shareLocationInAlerts, setShareLocationInAlerts] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(authError);
  const verificationRequestRef = useRef<Promise<string> | null>(null);

  useEffect(() => {
    let active = true;

    async function initialize(): Promise<void> {
      const url = new URL(window.location.href);
      const verificationToken = url.searchParams.get("verify");
      if (verificationToken) {
        url.searchParams.delete("verify");
        window.history.replaceState(
          {},
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
        verificationRequestRef.current ??= verifyEmail(verificationToken);
      }
      if (verificationRequestRef.current) {
        try {
          const verificationMessage = await verificationRequestRef.current;
          if (active) setMessage(verificationMessage);
        } catch (verificationError) {
          if (active) setError(errorMessage(verificationError));
        }
      }

      const token = getSessionToken();
      if (!token) {
        if (active) setLoading(false);
        return;
      }
      let currentAccount: AccountSummary;
      try {
        currentAccount = await fetchCurrentAccount(token);
      } catch (accountError) {
        if (active) {
          setError(errorMessage(accountError));
          clearSession();
        }
        if (active) setLoading(false);
        return;
      }
      if (!active) return;
      setAccount(currentAccount);
      setTrustedContactsText(currentAccount.trusted_contacts.join("\n"));
      setEmailAlertThreshold(String(currentAccount.email_alert_threshold));
      setShareLocationInAlerts(currentAccount.share_location_in_alerts);
      try {
        const [savedProfile, savedEvents] = await Promise.all([
          fetchHealthProfile(token),
          fetchAlertHistory(token),
        ]);
        if (!active) return;
        setProfile({
          date_of_birth: savedProfile.date_of_birth,
          emergency_contact_name: savedProfile.emergency_contact_name,
          emergency_contact_email: savedProfile.emergency_contact_email,
          conditions: savedProfile.conditions,
          allergies: savedProfile.allergies,
          medications: savedProfile.medications,
        });
        setEvents(savedEvents);
      } catch (dataError) {
        if (active) setError(errorMessage(dataError));
      } finally {
        if (active) setLoading(false);
      }
    }

    void initialize();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (page !== "settings") return;
    let active = true;
    const token = getSessionToken();
    if (!token) return;

    void fetchSMTPSettings(token)
      .then((settings) => {
        if (!active) return;
        setSmtpPersonalConfigured(settings.configured);
        setSmtpForm({
          host: settings.host ?? "smtp.gmail.com",
          port: settings.port ?? 587,
          username: settings.username ?? account?.email ?? "",
          password: "",
          sender_email: settings.sender_email ?? account?.email ?? "",
          use_tls: settings.use_tls ?? true,
        });
      })
      .catch((settingsError: unknown) => {
        if (active) setError(errorMessage(settingsError));
      });

    return () => {
      active = false;
    };
  }, [page, account?.email]);

  useEffect(() => {
    if (newAlert) {
      setEvents((current) => [
        newAlert,
        ...current.filter((event) => event.event_id !== newAlert.event_id),
      ]);
    }
  }, [newAlert]);

  async function submitAuthentication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      if (authMode === "register") {
        const result = await registerAccount({
          email,
          password,
          display_name: displayName,
          consent_accepted: consentAccepted,
        });
        setMessage(result.message);
        setAuthMode("login");
        setPassword("");
        return;
      }

      const signedIn = await loginAccount(email, password);
      setAccount(signedIn);
      setPassword("");
      onAuthenticated(signedIn);
    } catch (authenticationError) {
      setError(errorMessage(authenticationError));
    } finally {
      setPending(false);
    }
  }

  async function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = getSessionToken();
    if (!token) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const savedProfile = await saveHealthProfile(token, profile);
      setProfile({
        date_of_birth: savedProfile.date_of_birth,
        emergency_contact_name: savedProfile.emergency_contact_name,
        emergency_contact_email: savedProfile.emergency_contact_email,
        conditions: savedProfile.conditions,
        allergies: savedProfile.allergies,
        medications: savedProfile.medications,
      });
      setMessage("Health profile saved.");
    } catch (profileError) {
      setError(errorMessage(profileError));
    } finally {
      setPending(false);
    }
  }

  async function updateNotifications(enabled: boolean) {
    const token = getSessionToken();
    if (!token) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const updatedAccount = await setEmailAlerts(token, enabled);
      setAccount(updatedAccount);
      onAccountUpdated?.(updatedAccount);
      setMessage(enabled ? "Email alerts enabled." : "Email alerts disabled.");
    } catch (preferenceError) {
      setError(errorMessage(preferenceError));
    } finally {
      setPending(false);
    }
  }

  async function submitAlertSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = getSessionToken();
    if (!token) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const updatedAccount = await saveAlertSettings(token, {
        trusted_contacts: trustedContactsText
          .split(/[\n,;]+/)
          .map((emailAddress) => emailAddress.trim())
          .filter(Boolean),
        email_alert_threshold: Number(emailAlertThreshold),
        share_location_in_alerts: shareLocationInAlerts,
      });
      setAccount(updatedAccount);
      setTrustedContactsText(updatedAccount.trusted_contacts.join("\n"));
      setEmailAlertThreshold(String(updatedAccount.email_alert_threshold));
      setShareLocationInAlerts(updatedAccount.share_location_in_alerts);
      onAccountUpdated?.(updatedAccount);
      setMessage("Trusted contacts and alert preferences saved.");
    } catch (settingsError) {
      setError(errorMessage(settingsError));
    } finally {
      setPending(false);
    }
  }

  async function resendVerificationEmail() {
    const token = getSessionToken();
    if (!token) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await resendVerification(token));
    } catch (verificationError) {
      setError(errorMessage(verificationError));
    } finally {
      setPending(false);
    }
  }

  async function submitSMTPSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = getSessionToken();
    if (!token) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const saved = await saveSMTPSettings(token, smtpForm);
      setSmtpPersonalConfigured(saved.configured);
      setSmtpForm((current) => ({ ...current, password: "" }));
      setAccount((current) =>
        current ? { ...current, smtp_configured: true } : current,
      );
      setMessage(
        "SMTP test email sent. Your settings are encrypted in your account storage.",
      );
    } catch (smtpError) {
      setError(errorMessage(smtpError));
    } finally {
      setPending(false);
    }
  }

  async function removeSMTPSettings() {
    const token = getSessionToken();
    if (!token) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      await deleteSMTPSettings(token);
      setSmtpPersonalConfigured(false);
      setSmtpForm(EMPTY_SMTP_FORM);
      setAccount(await fetchCurrentAccount(token));
      setMessage("Personal SMTP settings removed.");
    } catch (smtpError) {
      setError(errorMessage(smtpError));
    } finally {
      setPending(false);
    }
  }

  async function exportData() {
    const token = getSessionToken();
    if (!token) return;
    setPending(true);
    setError(null);
    try {
      const file = await exportAccountData(token);
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "driveguard-account-export.json";
      link.click();
      URL.revokeObjectURL(url);
      setMessage("Account data exported.");
    } catch (exportError) {
      setError(errorMessage(exportError));
    } finally {
      setPending(false);
    }
  }

  async function removeAccount() {
    const token = getSessionToken();
    if (!token || !window.confirm("Permanently delete your account, profile, and alert history?")) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      await deleteAccount(token, deletePassword);
      setAccount(null);
      setProfile(EMPTY_PROFILE);
      setEvents([]);
      setDeletePassword("");
      setMessage("Your account and stored data were deleted.");
      onSignedOut();
    } catch (deleteError) {
      setError(errorMessage(deleteError));
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    const token = getSessionToken();
    if (token) {
      try {
        await logoutAccount(token);
      } catch (logoutError) {
        setError(errorMessage(logoutError));
        clearSession();
      }
    }
    setAccount(null);
    setProfile(EMPTY_PROFILE);
    setEvents([]);
    setMessage("Signed out.");
    onSignedOut();
  }

  function updateList(
    field: "conditions" | "allergies" | "medications",
    text: string,
  ) {
    setProfile((current) => ({
      ...current,
      [field]: text.split("\n").map((item) => item.trim()).filter(Boolean),
    }));
  }

  if (loading) {
    return (
      <section className="account-panel" aria-live="polite">
        <p>Loading account status…</p>
      </section>
    );
  }

  return (
    <section className="account-panel" aria-labelledby="account-panel-title">
      <header className="account-panel-header">
        <div>
          <p className="eyebrow">{page === "signin" ? "ACCOUNT ACCESS" : "PERSONAL ACCOUNT"}</p>
          <h2 id="account-panel-title">
            {page === "signin"
              ? "Sign in to DriveGuard"
              : page === "overview"
                ? "Recent activity"
                : page === "health"
                  ? "Health profile"
                  : page === "alerts"
                    ? "Alert history"
                    : "Notifications and privacy"}
          </h2>
        </div>
        {account && (
          <button className="secondary-button" onClick={() => void signOut()}>
            <LogOut size={15} /> Sign out
          </button>
        )}
      </header>

      {message && <p className="account-feedback" role="status">{message}</p>}
      {error && <p className="account-error" role="alert">{error}</p>}

      {!account ? (
        <form className="account-form" onSubmit={(event) => void submitAuthentication(event)}>
          {authMode === "register" && (
            <label>
              Name
              <input
                autoComplete="name"
                required
                maxLength={80}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </label>
          )}
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete={authMode === "register" ? "new-password" : "current-password"}
              required
              minLength={authMode === "register" ? 12 : 1}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {authMode === "register" && (
              <small>Use at least 12 characters.</small>
            )}
          </label>
          {authMode === "register" && (
            <label className="consent-label">
              <input
                type="checkbox"
                checked={consentAccepted}
                onChange={(event) => setConsentAccepted(event.target.checked)}
                required
              />
              <span>
                I agree to store my account and optional health details. I can
                export or delete them. Health details are optional and are not
                automatically expired.
              </span>
            </label>
          )}
          <div className="account-actions">
            <button className="primary-button" type="submit" disabled={pending}>
              {authMode === "register" ? <UserPlus size={15} /> : <LogIn size={15} />}
              {authMode === "register" ? "Create account" : "Sign in"}
            </button>
            <button
              className="text-button"
              type="button"
              onClick={() => {
                setAuthMode(authMode === "register" ? "login" : "register");
                setError(null);
                setMessage(null);
              }}
            >
              {authMode === "register" ? "Already registered? Sign in" : "Create an account"}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="account-summary">
            <span className="account-avatar"><ShieldCheck size={18} /></span>
            <div>
              <strong>{account.display_name}</strong>
              <span>{account.email}</span>
            </div>
            <span className={`account-verified ${account.email_verified ? "verified" : ""}`}>
              {account.email_verified ? "Email verified" : "Email not verified"}
            </span>
          </div>

          {!account.email_verified && (
            <div className="account-notice">
              <p>
                {account.smtp_configured
                  ? "Verify your account email before enabling email alerts."
                  : "Set up a sender in Settings, then resend verification to enable email alerts."}
              </p>
              <button
                className="secondary-button"
                disabled={pending || !account.smtp_configured}
                onClick={() => void resendVerificationEmail()}
              >
                <Mail size={15} /> Resend verification
              </button>
            </div>
          )}

          {page === "health" && (
          <form className="health-profile-form" onSubmit={(event) => void submitProfile(event)}>
            <h3>Optional health details</h3>
            <p>Only enter information you choose to share. Leave fields blank if you do not want them stored.</p>
            <div className="profile-form-grid">
              <label>
                Date of birth
                <input
                  type="date"
                  value={profile.date_of_birth ?? ""}
                  onChange={(event) =>
                    setProfile((current) => ({
                      ...current,
                      date_of_birth: event.target.value || null,
                    }))
                  }
                />
              </label>
              <label>
                Emergency contact name
                <input
                  maxLength={80}
                  value={profile.emergency_contact_name ?? ""}
                  onChange={(event) =>
                    setProfile((current) => ({
                      ...current,
                      emergency_contact_name: event.target.value || null,
                    }))
                  }
                />
              </label>
              <label>
                Emergency contact email
                <input
                  type="email"
                  maxLength={254}
                  value={profile.emergency_contact_email ?? ""}
                  onChange={(event) =>
                    setProfile((current) => ({
                      ...current,
                      emergency_contact_email: event.target.value || null,
                    }))
                  }
                />
              </label>
              <label>
                Conditions, optional (one per line)
                <textarea
                  rows={3}
                  value={profile.conditions.join("\n")}
                  onChange={(event) => updateList("conditions", event.target.value)}
                />
              </label>
              <label>
                Allergies, optional (one per line)
                <textarea
                  rows={3}
                  value={profile.allergies.join("\n")}
                  onChange={(event) => updateList("allergies", event.target.value)}
                />
              </label>
              <label>
                Medications, optional (one per line)
                <textarea
                  rows={3}
                  value={profile.medications.join("\n")}
                  onChange={(event) => updateList("medications", event.target.value)}
                />
              </label>
            </div>
            <button className="primary-button" type="submit" disabled={pending}>
              <Save size={15} /> Save health profile
            </button>
          </form>
          )}

          {page === "settings" && (
          <>
          <section className="account-subsection smtp-settings">
            <h3>Personal email sender</h3>
            <p>
              Enter your SMTP server and sender. The app sends a test email to
              your account address before saving. Credentials are encrypted in
              MongoDB and are never returned to the browser. For Gmail, use an
              app password, not your Google account password.
            </p>
            <form className="smtp-settings-form" onSubmit={(event) => void submitSMTPSettings(event)}>
              <div className="smtp-settings-grid">
                <label>
                  SMTP server
                  <input
                    required
                    autoComplete="off"
                    maxLength={253}
                    value={smtpForm.host}
                    onChange={(event) =>
                      setSmtpForm((current) => ({ ...current, host: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Port
                  <input
                    required
                    type="number"
                    min={1}
                    max={65535}
                    value={smtpForm.port}
                    onChange={(event) =>
                      setSmtpForm((current) => ({
                        ...current,
                        port: Number(event.target.value),
                      }))
                    }
                  />
                </label>
                <label>
                  SMTP username
                  <input
                    autoComplete="username"
                    maxLength={254}
                    value={smtpForm.username}
                    onChange={(event) =>
                      setSmtpForm((current) => ({
                        ...current,
                        username: event.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  SMTP password / app password
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={512}
                    required={Boolean(smtpForm.username)}
                    placeholder={
                      smtpPersonalConfigured
                        ? "Re-enter to update the saved password"
                        : "Required when the server uses authentication"
                    }
                    value={smtpForm.password}
                    onChange={(event) =>
                      setSmtpForm((current) => ({
                        ...current,
                        password: event.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  Sender email address
                  <input
                    required
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    value={smtpForm.sender_email}
                    onChange={(event) =>
                      setSmtpForm((current) => ({
                        ...current,
                        sender_email: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="toggle-label smtp-tls-toggle">
                  <input
                    type="checkbox"
                    checked={smtpForm.use_tls}
                    onChange={(event) =>
                      setSmtpForm((current) => ({
                        ...current,
                        use_tls: event.target.checked,
                      }))
                    }
                  />
                  <span>Use encrypted TLS connection</span>
                </label>
              </div>
              <div className="account-actions">
                <button className="primary-button" type="submit" disabled={pending}>
                  <Mail size={15} /> Save and send test email
                </button>
                {smtpPersonalConfigured && (
                  <button
                    className="danger-button"
                    type="button"
                    disabled={pending}
                    onClick={() => void removeSMTPSettings()}
                  >
                    Remove personal sender
                  </button>
                )}
              </div>
            </form>
            <p className="muted-note">
              Credentials are encrypted using the server’s APP_SECRET_KEY.
              Set a unique key before saving SMTP settings. After verification
              and opt-in, drowsiness alerts go only to your trusted contacts.
            </p>
          </section>

          <section className="account-subsection">
            <h3>Trusted contacts and alert rules</h3>
            <p>
              Drowsiness alert emails go to these contacts only, not to your
              account email. Add one email address per line. Ask contacts for
              permission before adding them.
            </p>
            <form className="alert-settings-form" onSubmit={(event) => void submitAlertSettings(event)}>
              <label>
                Trusted contact email addresses
                <textarea
                  rows={4}
                  maxLength={2540}
                  placeholder={"friend@example.com\nfamily@example.com"}
                  value={trustedContactsText}
                  onChange={(event) => setTrustedContactsText(event.target.value)}
                />
                <small>Up to 10 addresses. Your own account email cannot be added.</small>
              </label>
              <label>
                Send an email after this many detected alerts in one monitoring session
                <input
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={emailAlertThreshold}
                  onChange={(event) => setEmailAlertThreshold(event.target.value)}
                />
                <small>
                  For example, 3 sends one email when the third alert is detected.
                  The count resets when monitoring restarts.
                </small>
              </label>
              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={shareLocationInAlerts}
                  onChange={(event) => setShareLocationInAlerts(event.target.checked)}
                />
                <span>
                  Share my current location in contact alert emails. Location is
                  requested only at the email threshold, requires browser permission,
                  and is not saved to alert history.
                </span>
              </label>
              <button className="secondary-button" type="submit" disabled={pending}>
                <Save size={15} /> Save contact settings
              </button>
            </form>
          </section>

          <section className="account-subsection">
            <h3>Email notifications</h3>
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={account.email_alerts_enabled}
                disabled={
                  pending ||
                  !account.email_verified ||
                  !account.smtp_configured ||
                  account.trusted_contacts.length === 0
                }
                onChange={(event) => void updateNotifications(event.target.checked)}
              />
              <span>Send monitoring alerts to my trusted contacts, not to me.</span>
            </label>
            {account.trusted_contacts.length === 0 && (
              <p className="muted-note">Add at least one trusted contact above to enable alert emails.</p>
            )}
            {!account.smtp_configured && (
              <p className="muted-note">Configure a personal sender above before enabling alert emails.</p>
            )}
          </section>

          <section className="account-subsection privacy-controls">
            <h3>Your data</h3>
            <p>Export includes your account, optional health profile, and alert history. Data is not automatically expired.</p>
            <button className="secondary-button" disabled={pending} onClick={() => void exportData()}>
              <Download size={15} /> Export my data
            </button>
            <label>
              Confirm password to delete account and all stored data
              <input
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
              />
            </label>
            <button
              className="danger-button"
              disabled={pending || !deletePassword}
              onClick={() => void removeAccount()}
            >
              <Trash2 size={15} /> Delete account and data
            </button>
          </section>
          </>
          )}

          {page === "overview" && <EventActivityCharts events={events} />}

          {(page === "alerts" || page === "overview") && (
          <section className="account-subsection">
            <div className="subsection-heading">
              <div>
                <h3>{page === "overview" ? "Recent activity" : "Alert history"}</h3>
                <p>
                  {page === "overview"
                    ? "Your latest local monitoring alerts."
                    : "Alerts are stored without automatic expiry until you delete them."}
                </p>
              </div>
              <span className="history-count">{events.length}</span>
            </div>
            {events.length === 0 ? (
              <p className="muted-note">No alerts have been saved to this account.</p>
            ) : (
              <ul className="event-list">
                {events.slice(0, page === "overview" ? 5 : events.length).map((event) => (
                  <li key={event.event_id}>
                    <div>
                      <strong>
                        {event.event_type === "PROLONGED_EYE_CLOSURE"
                          ? "Prolonged eye closure"
                          : event.event_type === "SUSTAINED_HEAD_TILT"
                            ? "Sustained head tilt"
                            : "Possible yawn"}
                      </strong>
                      <span>{new Date(event.occurred_at).toLocaleString()}</span>
                      <p>{event.message}</p>
                    </div>
                    <span className={`delivery-state ${event.email_delivery}`}>
                      {event.email_delivery === "sent"
                        ? "Email sent"
                        : event.email_delivery === "failed"
                          ? "Email failed"
                          : "Saved"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {page === "overview" && events.length > 5 && (
              <a className="text-button view-all-link" href="#alerts">
                View all alerts
              </a>
            )}
          </section>
          )}
        </>
      )}
    </section>
  );
}

export default AccountPanel;
