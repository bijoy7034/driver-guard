export type ComponentHealth = {
  status: "ok" | "unavailable";
  detail: string;
};

export type HealthResponse = {
  status: "ok" | "degraded";
  service: string;
  database: ComponentHealth;
  checked_at: string;
};

const apiBaseUrl = (
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== "object" || value === null) return false;
  const health = value as Record<string, unknown>;
  if (health.status !== "ok" && health.status !== "degraded") return false;
  if (typeof health.service !== "string" || typeof health.checked_at !== "string") {
    return false;
  }
  if (typeof health.database !== "object" || health.database === null) return false;
  const database = health.database as Record<string, unknown>;
  return (
    (database.status === "ok" || database.status === "unavailable") &&
    typeof database.detail === "string"
  );
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(`${apiBaseUrl}/api/v1/health`, { signal });
  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    throw new Error(`API returned an unreadable response (${response.status})`);
  }

  if (!isHealthResponse(payload)) {
    throw new Error("API returned an unexpected health response");
  }

  if (!response.ok && response.status !== 503) {
    throw new Error(`API health check failed (${response.status})`);
  }
  return payload;
}
