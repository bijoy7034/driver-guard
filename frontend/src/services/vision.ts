export type VisionAlert = {
  event_id: string;
  event_type: "PROLONGED_EYE_CLOSURE" | "SUSTAINED_HEAD_TILT";
  message: string;
  occurred_at: string;
};

export type VisionFrameResult = {
  face_state: "detected" | "not_detected";
  eye_state: "open" | "closed" | "unknown";
  eye_aspect_ratio: number | null;
  head_tilt_degrees: number | null;
  alert: VisionAlert | null;
  message: string;
  processed_at: string;
};

const apiBaseUrl = (
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

function isVisionFrameResult(value: unknown): value is VisionFrameResult {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  const alert = result.alert;
  const validAlert =
    alert === null ||
    (typeof alert === "object" &&
      alert !== null &&
      "event_id" in alert &&
      typeof alert.event_id === "string" &&
      "event_type" in alert &&
      (alert.event_type === "PROLONGED_EYE_CLOSURE" ||
        alert.event_type === "SUSTAINED_HEAD_TILT") &&
      "message" in alert &&
      typeof alert.message === "string" &&
      "occurred_at" in alert &&
      typeof alert.occurred_at === "string");
  return (
    (result.face_state === "detected" || result.face_state === "not_detected") &&
    (result.eye_state === "open" ||
      result.eye_state === "closed" ||
      result.eye_state === "unknown") &&
    (typeof result.eye_aspect_ratio === "number" ||
      result.eye_aspect_ratio === null) &&
    (typeof result.head_tilt_degrees === "number" ||
      result.head_tilt_degrees === null) &&
    validAlert &&
    typeof result.message === "string" &&
    typeof result.processed_at === "string"
  );
}

export async function analyzeVisionFrame(
  image: Blob,
  signal: AbortSignal,
): Promise<VisionFrameResult> {
  const payload = new FormData();
  payload.append("frame", image, "camera-frame.jpg");
  const response = await fetch(`${apiBaseUrl}/api/v1/vision/frame`, {
    method: "POST",
    body: payload,
    signal,
  });
  const body: unknown = await response.json();

  if (!response.ok) {
    const detail =
      typeof body === "object" && body !== null && "detail" in body
        ? String(body.detail)
        : `Vision request failed (${response.status})`;
    throw new Error(detail);
  }
  if (!isVisionFrameResult(body)) {
    throw new Error("Vision service returned an unexpected response");
  }
  return body;
}

export async function resetVision(signal: AbortSignal): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/api/v1/vision/reset`, {
    method: "POST",
    signal,
  });
  if (!response.ok) {
    throw new Error(`Could not reset the local vision session (${response.status})`);
  }
}
