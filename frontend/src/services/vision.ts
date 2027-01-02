export type VisionAlert = {
  event_id: string;
  event_type:
    | "PROLONGED_EYE_CLOSURE"
    | "SUSTAINED_HEAD_TILT"
    | "SUSTAINED_YAWNING";
  message: string;
  occurred_at: string;
  monitoring_session_id?: string;
  location?: {
    latitude: number;
    longitude: number;
  };
};

export type VisionConfig = {
  ear_closed_threshold: number;
  blink_max_duration_seconds: number;
  prolonged_closure_seconds: number;
  head_tilt_threshold_degrees: number;
  sustained_tilt_seconds: number;
  mouth_open_threshold: number;
  yawn_sustained_seconds: number;
};

const apiBaseUrl = (
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

function isVisionConfig(value: unknown): value is VisionConfig {
  if (typeof value !== "object" || value === null) return false;
  const config = value as Record<string, unknown>;
  return (
    typeof config.ear_closed_threshold === "number" &&
    typeof config.blink_max_duration_seconds === "number" &&
    typeof config.prolonged_closure_seconds === "number" &&
    typeof config.head_tilt_threshold_degrees === "number" &&
    typeof config.sustained_tilt_seconds === "number" &&
    typeof config.mouth_open_threshold === "number" &&
    typeof config.yawn_sustained_seconds === "number"
  );
}

export async function fetchVisionConfig(
  signal: AbortSignal,
): Promise<VisionConfig> {
  const response = await fetch(`${apiBaseUrl}/api/v1/vision/config`, { signal });
  const body: unknown = await response.json();

  if (!response.ok) {
    const detail =
      typeof body === "object" && body !== null && "detail" in body
        ? String(body.detail)
        : `Vision request failed (${response.status})`;
    throw new Error(detail);
  }
  if (!isVisionConfig(body)) {
    throw new Error("Vision service returned invalid local analysis settings");
  }
  return body;
}
