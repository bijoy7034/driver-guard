import type { VisionAlert } from "./vision";

export type AccountSummary = {
  id: string;
  email: string;
  display_name: string;
  email_verified: boolean;
  email_alerts_enabled: boolean;
  trusted_contacts: string[];
  email_alert_threshold: number;
  share_location_in_alerts: boolean;
  smtp_configured: boolean;
  consent_accepted_at: string;
};

export type HealthProfile = {
  date_of_birth: string | null;
  emergency_contact_name: string | null;
  emergency_contact_email: string | null;
  conditions: string[];
  allergies: string[];
  medications: string[];
  retention_policy: "no_automatic_expiry";
  updated_at: string | null;
};

export type AlertEvent = {
  event_id: string;
  event_type: VisionAlert["event_type"];
  message: string;
  occurred_at: string;
  email_delivery: "not_enabled" | "sent" | "failed";
  email_error: string | null;
};

export type HealthProfileInput = Omit<
  HealthProfile,
  "retention_policy" | "updated_at"
>;

export type SMTPSettings = {
  configured: boolean;
  host: string | null;
  port: number | null;
  username: string | null;
  sender_email: string | null;
  use_tls: boolean | null;
};

export type SMTPSettingsInput = {
  host: string;
  port: number;
  username: string;
  password: string;
  sender_email: string;
  use_tls: boolean;
};

type RegisterResult = {
  account: AccountSummary;
  verification_email_sent: boolean;
  message: string;
};

const SESSION_KEY = "driveguard_session";
const apiBaseUrl = (
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseAccount(value: unknown): AccountSummary {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.email !== "string" ||
    typeof value.display_name !== "string" ||
    typeof value.email_verified !== "boolean" ||
    typeof value.email_alerts_enabled !== "boolean" ||
    !Array.isArray(value.trusted_contacts) ||
    !value.trusted_contacts.every((item) => typeof item === "string") ||
    typeof value.email_alert_threshold !== "number" ||
    typeof value.share_location_in_alerts !== "boolean" ||
    typeof value.smtp_configured !== "boolean" ||
    typeof value.consent_accepted_at !== "string"
  ) {
    throw new Error("Account service returned invalid account data");
  }
  return value as AccountSummary;
}

function parseProfile(value: unknown): HealthProfile {
  if (
    !isRecord(value) ||
    !(typeof value.date_of_birth === "string" || value.date_of_birth === null) ||
    !(
      typeof value.emergency_contact_name === "string" ||
      value.emergency_contact_name === null
    ) ||
    !(
      typeof value.emergency_contact_email === "string" ||
      value.emergency_contact_email === null
    ) ||
    !Array.isArray(value.conditions) ||
    !value.conditions.every((item) => typeof item === "string") ||
    !Array.isArray(value.allergies) ||
    !value.allergies.every((item) => typeof item === "string") ||
    !Array.isArray(value.medications) ||
    !value.medications.every((item) => typeof item === "string") ||
    value.retention_policy !== "no_automatic_expiry" ||
    !(typeof value.updated_at === "string" || value.updated_at === null)
  ) {
    throw new Error("Account service returned invalid profile data");
  }
  return value as HealthProfile;
}

function parseEvent(value: unknown): AlertEvent {
  if (
    !isRecord(value) ||
    typeof value.event_id !== "string" ||
    (value.event_type !== "PROLONGED_EYE_CLOSURE" &&
      value.event_type !== "SUSTAINED_HEAD_TILT" &&
      value.event_type !== "SUSTAINED_YAWNING") ||
    typeof value.message !== "string" ||
    typeof value.occurred_at !== "string" ||
    (value.email_delivery !== "not_enabled" &&
      value.email_delivery !== "sent" &&
      value.email_delivery !== "failed") ||
    !(typeof value.email_error === "string" || value.email_error === null)
  ) {
    throw new Error("Account service returned invalid alert history");
  }
  return value as AlertEvent;
}

function parseSMTPSettings(value: unknown): SMTPSettings {
  if (
    !isRecord(value) ||
    typeof value.configured !== "boolean" ||
    !(typeof value.host === "string" || value.host === null) ||
    !(typeof value.port === "number" || value.port === null) ||
    !(typeof value.username === "string" || value.username === null) ||
    !(typeof value.sender_email === "string" || value.sender_email === null) ||
    !(typeof value.use_tls === "boolean" || value.use_tls === null)
  ) {
    throw new Error("Account service returned invalid SMTP settings");
  }
  return value as SMTPSettings;
}

async function request(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<unknown> {
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers,
  });
  if (response.status === 204) return null;

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Account service returned an unreadable response (${response.status})`);
  }
  if (!response.ok) {
    const detail =
      isRecord(payload) && typeof payload.detail === "string"
        ? payload.detail
        : `Account request failed (${response.status})`;
    throw new Error(detail);
  }
  return payload;
}

export function getSessionToken(): string | null {
  return typeof window === "undefined"
    ? null
    : window.sessionStorage.getItem(SESSION_KEY);
}

export function clearSession(): void {
  window.sessionStorage.removeItem(SESSION_KEY);
}

export async function registerAccount(input: {
  email: string;
  password: string;
  display_name: string;
  consent_accepted: boolean;
}): Promise<RegisterResult> {
  const payload = await request("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (
    !isRecord(payload) ||
    typeof payload.verification_email_sent !== "boolean" ||
    typeof payload.message !== "string"
  ) {
    throw new Error("Account service returned invalid registration data");
  }
  return {
    account: parseAccount(payload.account),
    verification_email_sent: payload.verification_email_sent,
    message: payload.message,
  };
}

export async function loginAccount(
  email: string,
  password: string,
): Promise<AccountSummary> {
  const payload = await request("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (
    !isRecord(payload) ||
    typeof payload.access_token !== "string" ||
    typeof window === "undefined"
  ) {
    throw new Error("Account service returned invalid sign-in data");
  }
  window.sessionStorage.setItem(SESSION_KEY, payload.access_token);
  return parseAccount(payload.account);
}

export async function fetchCurrentAccount(token: string): Promise<AccountSummary> {
  return parseAccount(await request("/api/v1/auth/me", {}, token));
}

export async function verifyEmail(token: string): Promise<string> {
  const payload = await request("/api/v1/auth/verify", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
  if (!isRecord(payload) || typeof payload.message !== "string") {
    throw new Error("Account service returned invalid verification data");
  }
  return payload.message;
}

export async function resendVerification(token: string): Promise<string> {
  const payload = await request(
    "/api/v1/auth/resend-verification",
    { method: "POST" },
    token,
  );
  if (!isRecord(payload) || typeof payload.message !== "string") {
    throw new Error("Account service returned invalid verification data");
  }
  return payload.message;
}

export async function setEmailAlerts(
  token: string,
  enabled: boolean,
): Promise<AccountSummary> {
  return parseAccount(
    await request(
      "/api/v1/auth/notifications",
      {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      },
      token,
    ),
  );
}

export async function saveAlertSettings(
  token: string,
  settings: {
    trusted_contacts: string[];
    email_alert_threshold: number;
    share_location_in_alerts: boolean;
  },
): Promise<AccountSummary> {
  return parseAccount(
    await request(
      "/api/v1/auth/alert-settings",
      {
        method: "PUT",
        body: JSON.stringify(settings),
      },
      token,
    ),
  );
}

export async function fetchSMTPSettings(token: string): Promise<SMTPSettings> {
  return parseSMTPSettings(await request("/api/v1/auth/smtp", {}, token));
}

export async function saveSMTPSettings(
  token: string,
  settings: SMTPSettingsInput,
): Promise<SMTPSettings> {
  return parseSMTPSettings(
    await request(
      "/api/v1/auth/smtp",
      {
        method: "PUT",
        body: JSON.stringify(settings),
      },
      token,
    ),
  );
}

export async function deleteSMTPSettings(token: string): Promise<SMTPSettings> {
  return parseSMTPSettings(
    await request("/api/v1/auth/smtp", { method: "DELETE" }, token),
  );
}

export async function fetchHealthProfile(token: string): Promise<HealthProfile> {
  return parseProfile(await request("/api/v1/account/profile", {}, token));
}

export async function saveHealthProfile(
  token: string,
  profile: HealthProfileInput,
): Promise<HealthProfile> {
  return parseProfile(
    await request(
      "/api/v1/account/profile",
      {
        method: "PUT",
        body: JSON.stringify(profile),
      },
      token,
    ),
  );
}

export async function fetchAlertHistory(token: string): Promise<AlertEvent[]> {
  const payload = await request("/api/v1/events?limit=500", {}, token);
  if (!isRecord(payload) || !Array.isArray(payload.events)) {
    throw new Error("Account service returned invalid alert history");
  }
  return payload.events.map(parseEvent);
}

export async function saveAlertEvent(
  alert: VisionAlert,
): Promise<AlertEvent | null> {
  const token = getSessionToken();
  if (!token) return null;
  return parseEvent(
    await request(
      "/api/v1/events",
      {
        method: "POST",
        body: JSON.stringify(alert),
      },
      token,
    ),
  );
}

export async function exportAccountData(token: string): Promise<Blob> {
  const response = await fetch(`${apiBaseUrl}/api/v1/account/export`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    let detail = `Data export failed (${response.status})`;
    try {
      const payload: unknown = await response.json();
      if (isRecord(payload) && typeof payload.detail === "string") {
        detail = payload.detail;
      }
    } catch {
      throw new Error(detail);
    }
    throw new Error(detail);
  }
  return response.blob();
}

export async function deleteAccount(
  token: string,
  password: string,
): Promise<void> {
  await request(
    "/api/v1/account",
    {
      method: "DELETE",
      body: JSON.stringify({ password }),
    },
    token,
  );
  clearSession();
}

export async function logoutAccount(token: string): Promise<void> {
  await request("/api/v1/auth/logout", { method: "POST" }, token);
  clearSession();
}
