import type { VisionAlert } from "./vision";

export type EvaluationLighting = "bright" | "normal" | "dim";
export type EvaluationEyewear = "none" | "glasses" | "sunglasses";
export type EyeSampleState = "open" | "closed" | "unknown";

export type EyeStateSample = {
  atMs: number;
  state: EyeSampleState;
};

export type EvaluationConditions = {
  lighting: EvaluationLighting;
  eyewear: EvaluationEyewear;
};

export type EvaluationThresholds = {
  earClosedThreshold: number;
  blinkMaxDurationSeconds: number;
  prolongedClosureSeconds: number;
  mouthOpenThreshold: number;
  yawnSustainedSeconds: number;
  headTiltThresholdDegrees: number;
  sustainedTiltSeconds: number;
};

export type EvaluationSession = {
  id: string;
  completedAt: string;
  durationMs: number;
  conditions: EvaluationConditions;
  thresholds: EvaluationThresholds | null;
  groundTruthEvents: Array<{ startMs: number; endMs: number }>;
  detections: Array<{ atMs: number; eventType: VisionAlert["event_type"] }>;
};

export type EvaluationStats = {
  sessions: number;
  actualEvents: number;
  detectedEvents: number;
  missedEvents: number;
  falseAlarms: number;
  negativeHours: number;
  falseAlarmsPerHour: number | null;
  meanDetectionDelaySeconds: number | null;
};

export const EVALUATION_STORAGE_KEY = "driveguard.vision-evaluation.v1";
export const PERCLOS_WINDOW_MS = 60_000;
const MAX_SAMPLE_DURATION_MS = 100;
const MIN_OBSERVED_DURATION_MS = 5_000;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function isConditions(value: unknown): value is EvaluationConditions {
  if (typeof value !== "object" || value === null) return false;
  const conditions = value as Record<string, unknown>;
  return (
    (conditions.lighting === "bright" ||
      conditions.lighting === "normal" ||
      conditions.lighting === "dim") &&
    (conditions.eyewear === "none" ||
      conditions.eyewear === "glasses" ||
      conditions.eyewear === "sunglasses")
  );
}

function isThresholds(value: unknown): value is EvaluationThresholds | null {
  if (value === null) return true;
  if (typeof value !== "object") return false;
  const thresholds = value as Record<string, unknown>;
  return (
    isFiniteNumber(thresholds.earClosedThreshold) &&
    isFiniteNumber(thresholds.blinkMaxDurationSeconds) &&
    isFiniteNumber(thresholds.prolongedClosureSeconds) &&
    isFiniteNumber(thresholds.mouthOpenThreshold) &&
    isFiniteNumber(thresholds.yawnSustainedSeconds) &&
    isFiniteNumber(thresholds.headTiltThresholdDegrees) &&
    isFiniteNumber(thresholds.sustainedTiltSeconds)
  );
}

function isEvaluationSession(value: unknown): value is EvaluationSession {
  if (typeof value !== "object" || value === null) return false;
  const session = value as Record<string, unknown>;
  const durationMs = session.durationMs;
  if (
    typeof session.id !== "string" ||
    typeof session.completedAt !== "string" ||
    !isFiniteNumber(durationMs) ||
    durationMs <= 0 ||
    !isConditions(session.conditions) ||
    !isThresholds(session.thresholds) ||
    !Array.isArray(session.groundTruthEvents) ||
    !Array.isArray(session.detections)
  ) {
    return false;
  }

  const validIntervals = session.groundTruthEvents.every((interval: unknown) => {
    if (typeof interval !== "object" || interval === null) return false;
    const event = interval as Record<string, unknown>;
    return (
      isFiniteNumber(event.startMs) &&
      isFiniteNumber(event.endMs) &&
      event.startMs >= 0 &&
      event.endMs >= event.startMs &&
      event.endMs <= durationMs
    );
  });
  const alertTypes: VisionAlert["event_type"][] = [
    "PROLONGED_EYE_CLOSURE",
    "SUSTAINED_HEAD_TILT",
    "SUSTAINED_YAWNING",
  ];
  const validDetections = session.detections.every((detection: unknown) => {
    if (typeof detection !== "object" || detection === null) return false;
    const alert = detection as Record<string, unknown>;
    return (
      isFiniteNumber(alert.atMs) &&
      alert.atMs >= 0 &&
      alert.atMs <= durationMs &&
      alertTypes.includes(alert.eventType as VisionAlert["event_type"])
    );
  });
  return validIntervals && validDetections;
}

export function parseEvaluationSessions(value: string): EvaluationSession[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || !parsed.every(isEvaluationSession)) {
    throw new Error("Stored evaluation history has an invalid format.");
  }
  return parsed;
}

export function calculatePerclos(
  samples: EyeStateSample[],
  nowMs: number,
): number | null {
  const cutoff = nowMs - PERCLOS_WINDOW_MS;
  let observedMs = 0;
  let closedMs = 0;

  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    if (!sample || sample.atMs > nowMs) continue;
    const nextSample = samples[index + 1];
    const intervalEnd = Math.min(
      nextSample?.atMs ?? nowMs,
      sample.atMs + MAX_SAMPLE_DURATION_MS,
      nowMs,
    );
    const intervalStart = Math.max(sample.atMs, cutoff);
    const duration = Math.max(0, intervalEnd - intervalStart);
    if (duration === 0 || sample.state === "unknown") continue;
    observedMs += duration;
    if (sample.state === "closed") closedMs += duration;
  }

  if (observedMs < MIN_OBSERVED_DURATION_MS) return null;
  return (closedMs / observedMs) * 100;
}

function summarize(sessions: EvaluationSession[]): EvaluationStats {
  let actualEvents = 0;
  let detectedEvents = 0;
  let missedEvents = 0;
  let falseAlarms = 0;
  let negativeDurationMs = 0;
  let detectionDelayMs = 0;

  for (const session of sessions) {
    const events = session.groundTruthEvents
      .filter(
        (event) =>
          event.startMs >= 0 &&
          event.endMs > event.startMs &&
          event.endMs <= session.durationMs,
      )
      .sort((left, right) => left.startMs - right.startMs);
    const detections = session.detections
      .filter(
        (detection) =>
          detection.eventType === "PROLONGED_EYE_CLOSURE" ||
          detection.eventType === "SUSTAINED_YAWNING",
      )
      .sort((left, right) => left.atMs - right.atMs);
    const matchedDetections = new Set<number>();
    actualEvents += events.length;

    for (const event of events) {
      const detectionIndex = detections.findIndex(
        (detection, index) =>
          !matchedDetections.has(index) &&
          detection.atMs >= event.startMs &&
          detection.atMs <= event.endMs,
      );
      if (detectionIndex < 0) {
        missedEvents += 1;
      } else {
        matchedDetections.add(detectionIndex);
        detectedEvents += 1;
        const detection = detections[detectionIndex];
        if (detection) detectionDelayMs += detection.atMs - event.startMs;
      }
    }

    const positiveDurationMs = events.reduce(
      (total, event) => total + event.endMs - event.startMs,
      0,
    );
    negativeDurationMs += Math.max(0, session.durationMs - positiveDurationMs);
    for (let index = 0; index < detections.length; index += 1) {
      const detection = detections[index];
      if (!detection || matchedDetections.has(index)) continue;
      const duringGroundTruth = events.some(
        (event) =>
          detection.atMs >= event.startMs && detection.atMs <= event.endMs,
      );
      if (!duringGroundTruth) falseAlarms += 1;
    }
  }

  const negativeHours = negativeDurationMs / 3_600_000;
  return {
    sessions: sessions.length,
    actualEvents,
    detectedEvents,
    missedEvents,
    falseAlarms,
    negativeHours,
    falseAlarmsPerHour:
      negativeHours > 0 ? falseAlarms / negativeHours : null,
    meanDetectionDelaySeconds:
      detectedEvents > 0
        ? detectionDelayMs / detectedEvents / 1000
        : null,
  };
}

export function summarizeEvaluationSessions(
  sessions: EvaluationSession[],
): {
  overall: EvaluationStats;
  byCondition: Array<{ label: string; stats: EvaluationStats }>;
} {
  const groups = new Map<
    string,
    {
      conditions: EvaluationConditions;
      thresholds: EvaluationThresholds | null;
      sessions: EvaluationSession[];
    }
  >();
  for (const session of sessions) {
    const key = JSON.stringify([
      session.conditions.lighting,
      session.conditions.eyewear,
      session.thresholds,
    ]);
    const group = groups.get(key) ?? {
      conditions: session.conditions,
      thresholds: session.thresholds,
      sessions: [],
    };
    group.sessions.push(session);
    groups.set(key, group);
  }

  return {
    overall: summarize(sessions),
    byCondition: Array.from(groups.values(), (group) => {
      const { conditions, thresholds } = group;
      const profile = thresholds
        ? `EAR ${thresholds.earClosedThreshold.toFixed(2)} · blink ≤${thresholds.blinkMaxDurationSeconds.toFixed(1)}s · closure ${thresholds.prolongedClosureSeconds.toFixed(1)}s · mouth ${thresholds.mouthOpenThreshold.toFixed(2)} · yawn ${thresholds.yawnSustainedSeconds.toFixed(1)}s · tilt ${thresholds.headTiltThresholdDegrees.toFixed(0)}°/${thresholds.sustainedTiltSeconds.toFixed(1)}s`
        : "thresholds unavailable";
      return {
        label: `${conditions.lighting} · ${conditions.eyewear} · ${profile}`,
        stats: summarize(group.sessions),
      };
    }).sort((left, right) => left.label.localeCompare(right.label)),
  };
}
