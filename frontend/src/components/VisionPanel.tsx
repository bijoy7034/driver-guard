import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CameraOff, Eye, X } from "lucide-react";
import {
  DrawingUtils,
  FaceLandmarker,
  FilesetResolver,
} from "@mediapipe/tasks-vision";

import {
  fetchVisionConfig,
  type VisionAlert,
  type VisionConfig,
} from "../services/vision";
import {
  saveAlertEvent,
  type AlertEvent,
} from "../services/account";
import {
  calculatePerclos,
  EVALUATION_STORAGE_KEY,
  PERCLOS_WINDOW_MS,
  parseEvaluationSessions,
  summarizeEvaluationSessions,
  type EvaluationConditions,
  type EvaluationSession,
  type EvaluationThresholds,
  type EyeSampleState,
  type EyeStateSample,
} from "../services/visionEvaluation";

type VisionPanelProps = {
  onClose: () => void;
  onAlertSaved: (event: AlertEvent) => void;
};

type FacePoint = {
  x: number;
  y: number;
};

type VisionReadings = {
  face_state: "detected" | "not_detected";
  eye_state: "open" | "closed" | "unknown";
  eye_aspect_ratio: number | null;
  head_tilt_degrees: number | null;
  mouth_open_ratio: number | null;
  yawn_state: "possible" | "not_detected" | "unknown";
  tiredness_state: "possible" | "none" | "unknown";
  attention_score: number | null;
  message: string;
};

type TirednessModelResponse =
  | { type: "ready" }
  | {
      type: "autoencoder-status";
      status: "ready" | "unavailable" | "error";
      threshold?: number;
      message?: string;
    }
  | { type: "result"; score: number; reconstructionError?: number }
  | { type: "error"; message: string };

type TirednessModelStatus = "idle" | "loading" | "ready" | "error";
type AutoencoderStatus =
  | "idle"
  | "loading"
  | "ready"
  | "unavailable"
  | "error";

type VisionMetrics = {
  blink_count: number;
  average_blink_duration_ms: number | null;
  eye_closure_seconds: number;
  perclos_percent: number | null;
  yawn_count: number;
  head_tilt_alerts: number;
  alert_count: number;
  session_seconds: number;
};

const EMPTY_METRICS: VisionMetrics = {
  blink_count: 0,
  average_blink_duration_ms: null,
  eye_closure_seconds: 0,
  perclos_percent: null,
  yawn_count: 0,
  head_tilt_alerts: 0,
  alert_count: 0,
  session_seconds: 0,
};

const LEFT_EYE_INDICES = [33, 160, 158, 133, 153, 144] as const;
const RIGHT_EYE_INDICES = [362, 385, 387, 263, 373, 380] as const;
const MOUTH_LANDMARK_INDICES = { top: 13, bottom: 14, left: 61, right: 291 } as const;
const FACE_OVAL_INDICES = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378,
  400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21,
  54, 103, 67, 109,
] as const;
const SESSION_YAWN_PENALTY_POINTS = 5;
const MODEL_INFERENCE_INTERVAL_MS = 3000;
const BLINK_MIN_DURATION_MS = 80;

type EvaluationCapture = {
  startedAt: number;
  conditions: EvaluationConditions;
  thresholds: EvaluationThresholds | null;
  groundTruthEvents: Array<{ startMs: number; endMs: number }>;
  detections: Array<{
    atMs: number;
    eventType: VisionAlert["event_type"];
  }>;
  activeGroundTruthStartMs: number | null;
};

function evaluationThresholds(config: VisionConfig): EvaluationThresholds {
  return {
    earClosedThreshold: config.ear_closed_threshold,
    blinkMaxDurationSeconds: config.blink_max_duration_seconds,
    prolongedClosureSeconds: config.prolonged_closure_seconds,
    mouthOpenThreshold: config.mouth_open_threshold,
    yawnSustainedSeconds: config.yawn_sustained_seconds,
    headTiltThresholdDegrees: config.head_tilt_threshold_degrees,
    sustainedTiltSeconds: config.sustained_tilt_seconds,
  };
}

function isEvaluationLighting(
  value: string,
): value is EvaluationConditions["lighting"] {
  return value === "bright" || value === "normal" || value === "dim";
}

function isEvaluationEyewear(
  value: string,
): value is EvaluationConditions["eyewear"] {
  return value === "none" || value === "glasses" || value === "sunglasses";
}

function describeCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "Camera permission was denied. Allow camera access for localhost in your browser settings, then try again.";
    }
    if (error.name === "NotFoundError") {
      return "No camera was found. Connect a camera and try again.";
    }
  }
  return error instanceof Error ? error.message : "Could not start the camera.";
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

function eyeAspectRatio(
  landmarks: FacePoint[],
  indices: readonly [number, number, number, number, number, number],
): number {
  const [first, second, third, fourth, fifth, sixth] = indices.map(
    (index) => landmarks[index],
  );
  if (!first || !second || !third || !fourth || !fifth || !sixth) return 0;
  const distance = (a: FacePoint, b: FacePoint) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const horizontal = distance(first, fourth);
  if (horizontal === 0) return 0;
  return (
    (distance(second, sixth) + distance(third, fifth)) /
    (2 * horizontal)
  );
}

function headTiltDegrees(landmarks: FacePoint[]): number {
  const left = landmarks[33];
  const right = landmarks[263];
  if (!left || !right) return 0;
  return (
    (Math.atan2(right.y - left.y, right.x - left.x) * 180) /
    Math.PI
  );
}

function mouthOpeningRatio(landmarks: FacePoint[]): number {
  const { top, bottom, left, right } = MOUTH_LANDMARK_INDICES;
  const upperLip = landmarks[top];
  const lowerLip = landmarks[bottom];
  const leftCorner = landmarks[left];
  const rightCorner = landmarks[right];
  if (!upperLip || !lowerLip || !leftCorner || !rightCorner) return 0;
  const mouthWidth = Math.hypot(
    rightCorner.x - leftCorner.x,
    rightCorner.y - leftCorner.y,
  );
  if (mouthWidth === 0) return 0;
  return Math.hypot(lowerLip.x - upperLip.x, lowerLip.y - upperLip.y) / mouthWidth;
}

function playAlarmPulse(context: AudioContext, escalated: boolean): void {
  const startAt = context.currentTime;
  const duration = escalated ? 0.32 : 0.2;
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = escalated ? 1040 : 880;
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(escalated ? 0.42 : 0.14, startAt + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.02);
}

function VisionPanel({ onClose, onAlertSaved }: VisionPanelProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const meshCanvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const drowsyRef = useRef(false);
  const alarmStartedAtRef = useRef<number | null>(null);
  const sessionStartedAtRef = useRef<number | null>(null);
  const blinkCountRef = useRef(0);
  const blinkDurationTotalMsRef = useRef(0);
  const eyeClosureTotalMsRef = useRef(0);
  const yawnCountRef = useRef(0);
  const tiltAlertCountRef = useRef(0);
  const alertCountRef = useRef(0);
  const visionConfigRef = useRef<VisionConfig | null>(null);
  const evaluationCaptureRef = useRef<EvaluationCapture | null>(null);
  const evaluationConditionsRef = useRef<EvaluationConditions | null>(null);
  const evaluationSessionsRef = useRef<EvaluationSession[]>([]);
  const [cameraActive, setCameraActive] = useState(false);
  const [alarmActive, setAlarmActive] = useState(false);
  const [result, setResult] = useState<VisionReadings | null>(null);
  const [metrics, setMetrics] = useState<VisionMetrics>(EMPTY_METRICS);
  const [alert, setAlert] = useState<VisionAlert | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [meshError, setMeshError] = useState<string | null>(null);
  const [eventNotice, setEventNotice] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [modelStatus, setModelStatus] = useState<TirednessModelStatus>("idle");
  const [modelScore, setModelScore] = useState<number | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [autoencoderStatus, setAutoencoderStatus] =
    useState<AutoencoderStatus>("idle");
  const [reconstructionError, setReconstructionError] = useState<number | null>(
    null,
  );
  const [autoencoderThreshold, setAutoencoderThreshold] = useState<
    number | null
  >(null);
  const [autoencoderError, setAutoencoderError] = useState<string | null>(null);
  const [evaluationMode, setEvaluationMode] = useState(false);
  const [evaluationLighting, setEvaluationLighting] =
    useState<EvaluationConditions["lighting"]>("normal");
  const [evaluationEyewear, setEvaluationEyewear] =
    useState<EvaluationConditions["eyewear"]>("none");
  const [groundTruthActive, setGroundTruthActive] = useState(false);
  const [evaluationSessions, setEvaluationSessions] = useState<
    EvaluationSession[]
  >([]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(EVALUATION_STORAGE_KEY);
      if (!stored) return;
      const loadedSessions = parseEvaluationSessions(stored);
      evaluationSessionsRef.current = loadedSessions;
      setEvaluationSessions(loadedSessions);
    } catch (storageError) {
      setEventNotice(
        `Local evaluation history could not be loaded: ${describeError(storageError)}`,
      );
    }
  }, []);

  function finishEvaluationCapture(): void {
    const capture = evaluationCaptureRef.current;
    if (!capture) return;

    const durationMs = Math.max(0, performance.now() - capture.startedAt);
    const groundTruthEvents = [...capture.groundTruthEvents];
    if (
      capture.activeGroundTruthStartMs !== null &&
      durationMs > capture.activeGroundTruthStartMs
    ) {
      groundTruthEvents.push({
        startMs: capture.activeGroundTruthStartMs,
        endMs: durationMs,
      });
    }

    evaluationCaptureRef.current = null;
    setGroundTruthActive(false);
    if (durationMs <= 0) {
      setEventNotice("Evaluation session was too short to save.");
      return;
    }

    const session: EvaluationSession = {
      id: crypto.randomUUID(),
      completedAt: new Date().toISOString(),
      durationMs,
      conditions: capture.conditions,
      thresholds: capture.thresholds,
      groundTruthEvents,
      detections: capture.detections,
    };
    const updatedSessions = [...evaluationSessionsRef.current, session];
    evaluationSessionsRef.current = updatedSessions;
    setEvaluationSessions(updatedSessions);

    try {
      window.localStorage.setItem(
        EVALUATION_STORAGE_KEY,
        JSON.stringify(updatedSessions),
      );
      setEventNotice(
        "Evaluation labels and event timestamps were saved locally; camera frames were not saved.",
      );
    } catch (storageError) {
      setEventNotice(
        `Evaluation results are visible for this page, but could not be stored locally: ${describeError(storageError)}`,
      );
    }
  }

  function toggleGroundTruthEvent(): void {
    const capture = evaluationCaptureRef.current;
    if (!capture) return;

    const atMs = Math.max(0, performance.now() - capture.startedAt);
    if (capture.activeGroundTruthStartMs === null) {
      capture.activeGroundTruthStartMs = atMs;
      setGroundTruthActive(true);
      setEventNotice(
        "Observer label started. Mark the end when the observed drowsy behavior ends.",
      );
      return;
    }

    if (atMs <= capture.activeGroundTruthStartMs) {
      setEventNotice("The labeled interval must have a positive duration.");
      return;
    }
    capture.groundTruthEvents.push({
      startMs: capture.activeGroundTruthStartMs,
      endMs: atMs,
    });
    capture.activeGroundTruthStartMs = null;
    setGroundTruthActive(false);
    setEventNotice("Observer label ended.");
  }

  function exportEvaluationSessions(): void {
    const exportFile = new Blob(
      [JSON.stringify(evaluationSessions, null, 2)],
      { type: "application/json" },
    );
    const downloadUrl = URL.createObjectURL(exportFile);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = "driveguard-vision-evaluation.json";
    link.click();
    URL.revokeObjectURL(downloadUrl);
  }

  useEffect(() => {
    if (!alarmActive) return;
    const audioContext = audioContextRef.current;
    if (!audioContext || audioContext.state === "closed") return;

    let timeoutId = 0;
    const playNextPulse = () => {
      if (audioContext.state === "closed") return;
      const startedAt = alarmStartedAtRef.current;
      if (startedAt === null) return;
      const elapsed = Date.now() - startedAt;
      const escalated = elapsed >= 5000;
      playAlarmPulse(audioContext, escalated);
      const nextPulseDelay = escalated
        ? 450
        : Math.min(900, Math.max(50, 5000 - elapsed));
      timeoutId = window.setTimeout(playNextPulse, nextPulseDelay);
    };

    playNextPulse();
    return () => window.clearTimeout(timeoutId);
  }, [alarmActive]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamRef.current) return;
    video.srcObject = streamRef.current;
    void video.play().catch((playError: unknown) => {
      setError(describeCameraError(playError));
    });
  }, [cameraActive]);

  useEffect(() => {
    if (!cameraActive) return;
    let active = true;
    let animationFrame = 0;
    let lastDetectionAt = -Infinity;
    let lastUiUpdateAt = -Infinity;
    let lastModelAt = -Infinity;
    let landmarker: FaceLandmarker | null = null;
    let modelWorker: Worker | null = null;
    let modelWorkerReady = false;
    let modelInferencePending = false;
    let modelFaceCurrentlyVisible = false;
    const controller = new AbortController();
    let eyesClosedSince: number | null = null;
    let eyeAlertSent = false;
    let tiltSince: number | null = null;
    let tiltAlertSent = false;
    let yawnSince: number | null = null;
    let yawnAlertSent = false;
    const eyeSamples: EyeStateSample[] = [];

    function recordEyeSample(atMs: number, state: EyeSampleState): void {
      eyeSamples.push({ atMs, state });
      const cutoff = atMs - PERCLOS_WINDOW_MS;
      while (eyeSamples.length > 1) {
        const secondSample = eyeSamples[1];
        if (!secondSample || secondSample.atMs > cutoff) break;
        eyeSamples.shift();
      }
    }

    try {
      modelWorker = new Worker(
        new URL("../workers/tirednessModel.worker.ts", import.meta.url),
        { type: "module" },
      );
      setModelStatus("loading");
      setModelError(null);
      setModelScore(null);
      setAutoencoderStatus("loading");
      setReconstructionError(null);
      setAutoencoderThreshold(null);
      setAutoencoderError(null);
      modelWorker.onmessage = (
        event: MessageEvent<TirednessModelResponse>,
      ) => {
        const response = event.data;
        if (response.type === "ready") {
          modelWorkerReady = true;
          setModelStatus("ready");
        } else if (response.type === "autoencoder-status") {
          setAutoencoderStatus(response.status);
          setAutoencoderThreshold(response.threshold ?? null);
          setAutoencoderError(response.message ?? null);
          if (response.status !== "ready") {
            setReconstructionError(null);
          }
        } else if (response.type === "result") {
          modelInferencePending = false;
          if (modelFaceCurrentlyVisible) {
            setModelScore(response.score);
            if (response.reconstructionError !== undefined) {
              setReconstructionError(response.reconstructionError);
            }
          }
        } else {
          modelWorkerReady = false;
          modelInferencePending = false;
          setModelStatus("error");
          setModelError(response.message);
          setAutoencoderStatus("error");
          setAutoencoderError("The local inference worker could not run.");
        }
      };
      modelWorker.onerror = (workerError) => {
        modelWorkerReady = false;
        modelInferencePending = false;
        setModelStatus("error");
        setModelError(
          workerError.message || "The local tiredness model could not start.",
        );
        setAutoencoderStatus("error");
        setAutoencoderError("The local inference worker could not start.");
      };
      modelWorker.postMessage({ type: "initialize" });
    } catch (workerError) {
      setModelStatus("error");
      setModelError(describeError(workerError));
      setAutoencoderStatus("error");
      setAutoencoderError("The local inference worker could not start.");
    }

    function runTirednessModel(
      video: HTMLVideoElement,
      landmarks: FacePoint[],
      timestamp: number,
    ): void {
      if (
        !modelWorker ||
        !modelWorkerReady ||
        modelInferencePending ||
        timestamp - lastModelAt < MODEL_INFERENCE_INTERVAL_MS ||
        video.videoWidth === 0 ||
        video.videoHeight === 0
      ) {
        return;
      }

      const xs = landmarks.map((point) => point.x * video.videoWidth);
      const ys = landmarks.map((point) => point.y * video.videoHeight);
      const faceWidth = Math.max(...xs) - Math.min(...xs);
      const faceHeight = Math.max(...ys) - Math.min(...ys);
      const cropSide = Math.min(
        Math.max(faceWidth, faceHeight) * 1.3,
        video.videoWidth,
        video.videoHeight,
      );
      if (cropSide <= 0) return;

      const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
      const centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
      const cropX = Math.max(
        0,
        Math.min(video.videoWidth - cropSide, centerX - cropSide / 2),
      );
      const cropY = Math.max(
        0,
        Math.min(video.videoHeight - cropSide, centerY - cropSide / 2),
      );
      const facePolygon = FACE_OVAL_INDICES.map((index) => {
        const point = landmarks[index];
        return {
          x: ((point.x * video.videoWidth - cropX) / cropSide) * 412,
          y: ((point.y * video.videoHeight - cropY) / cropSide) * 412,
        };
      });

      modelInferencePending = true;
      lastModelAt = timestamp;
      void createImageBitmap(video, cropX, cropY, cropSide, cropSide, {
        resizeWidth: 412,
        resizeHeight: 412,
        resizeQuality: "medium",
      })
        .then((bitmap) => {
          if (!active || !modelWorker) {
            bitmap.close();
            modelInferencePending = false;
            return;
          }
          modelWorker.postMessage(
            { type: "infer", bitmap, facePolygon },
            [bitmap],
          );
        })
        .catch((captureError: unknown) => {
          modelInferencePending = false;
          modelWorkerReady = false;
          if (active) {
            setModelStatus("error");
            setModelError(describeError(captureError));
            setAutoencoderStatus("error");
            setAutoencoderError("The local inference worker could not run.");
          }
        });
    }

    async function startLocalAnalysis(): Promise<void> {
      try {
        const [config, fileset] = await Promise.all([
          fetchVisionConfig(controller.signal),
          FilesetResolver.forVisionTasks("/mediapipe/wasm"),
        ]);
        visionConfigRef.current = config;
        if (evaluationCaptureRef.current) {
          evaluationCaptureRef.current.thresholds = evaluationThresholds(config);
        }
        landmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: "/models/face_landmarker.task",
            delegate: "CPU",
          },
          runningMode: "VIDEO",
          numFaces: 1,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        if (!active) {
          landmarker.close();
          return;
        }

        const meshCanvas = meshCanvasRef.current;
        if (!meshCanvas) {
          throw new Error("The local face grid canvas is unavailable.");
        }
        const context = meshCanvas.getContext("2d");
        if (!context) {
          throw new Error("This browser could not draw the local face grid.");
        }
        const canvas: HTMLCanvasElement = meshCanvas;
        const canvasContext: CanvasRenderingContext2D = context;
        const drawingUtils = new DrawingUtils(canvasContext);

        function drawNextFrame(timestamp: number): void {
          if (!active) return;
          const video = videoRef.current;
          if (
            video &&
            video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
            timestamp - lastDetectionAt >= 33
          ) {
            lastDetectionAt = timestamp;
            if (
              canvas.width !== video.videoWidth ||
              canvas.height !== video.videoHeight
            ) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
            }
            canvasContext.clearRect(0, 0, canvas.width, canvas.height);
            try {
              const landmarks =
                landmarker?.detectForVideo(video, timestamp).faceLandmarks[0];
              if (!landmarks) {
                recordEyeSample(timestamp, "unknown");
                if (eyesClosedSince !== null) {
                  eyeClosureTotalMsRef.current += Math.max(
                    0,
                    timestamp - eyesClosedSince,
                  );
                }
                eyesClosedSince = null;
                eyeAlertSent = false;
                tiltSince = null;
                tiltAlertSent = false;
                yawnSince = null;
                yawnAlertSent = false;
                modelFaceCurrentlyVisible = false;
                setModelScore(null);
                setReconstructionError(null);
                alarmStartedAtRef.current = null;
                setAlarmActive(false);
                drowsyRef.current = false;
                if (timestamp - lastUiUpdateAt >= 100) {
                  lastUiUpdateAt = timestamp;
                  setResult({
                    face_state: "not_detected",
                    eye_state: "unknown",
                    eye_aspect_ratio: null,
                    head_tilt_degrees: null,
                    mouth_open_ratio: null,
                    yawn_state: "unknown",
                    tiredness_state: "unknown",
                    attention_score: null,
                    message: "No face detected. Check camera position and lighting.",
                  });
                  setMetrics({
                    blink_count: blinkCountRef.current,
                    average_blink_duration_ms:
                      blinkCountRef.current > 0
                        ? blinkDurationTotalMsRef.current /
                          blinkCountRef.current
                        : null,
                    eye_closure_seconds: Number(
                      (eyeClosureTotalMsRef.current / 1000).toFixed(1),
                    ),
                    perclos_percent: calculatePerclos(eyeSamples, timestamp),
                    yawn_count: yawnCountRef.current,
                    head_tilt_alerts: tiltAlertCountRef.current,
                    alert_count: alertCountRef.current,
                    session_seconds: Math.floor(
                      (Date.now() - (sessionStartedAtRef.current ?? Date.now())) /
                        1000,
                    ),
                  });
                }
              } else {
                modelFaceCurrentlyVisible = true;
                runTirednessModel(video, landmarks, timestamp);
                const eyeRatio =
                  (eyeAspectRatio(landmarks, LEFT_EYE_INDICES) +
                    eyeAspectRatio(landmarks, RIGHT_EYE_INDICES)) /
                  2;
                const tilt = headTiltDegrees(landmarks);
                const mouthRatio = mouthOpeningRatio(landmarks);
                const mouthIsOpen = mouthRatio >= config.mouth_open_threshold;
                const eyeState =
                  eyeRatio < config.ear_closed_threshold ? "closed" : "open";
                recordEyeSample(timestamp, eyeState);
                const nextAlerts: VisionAlert[] = [];

                if (eyeState === "open") {
                  if (eyesClosedSince !== null) {
                    const closureDuration = Math.max(0, timestamp - eyesClosedSince);
                    eyeClosureTotalMsRef.current += closureDuration;
                    if (
                      closureDuration >= BLINK_MIN_DURATION_MS &&
                      closureDuration <=
                        config.blink_max_duration_seconds * 1000
                    ) {
                      blinkCountRef.current += 1;
                      blinkDurationTotalMsRef.current += closureDuration;
                    }
                  }
                  eyesClosedSince = null;
                  eyeAlertSent = false;
                  alarmStartedAtRef.current = null;
                  setAlarmActive(false);
                } else if (eyesClosedSince === null) {
                  eyesClosedSince = timestamp;
                } else if (
                  !eyeAlertSent &&
                  timestamp - eyesClosedSince >=
                    config.prolonged_closure_seconds * 1000
                ) {
                  eyeAlertSent = true;
                  alarmStartedAtRef.current = Date.now();
                  setAlarmActive(true);
                  nextAlerts.push({
                    event_id: crypto.randomUUID(),
                    event_type: "PROLONGED_EYE_CLOSURE",
                    message:
                      "Possible prolonged eye closure. Stop in a safe place and rest.",
                    occurred_at: new Date().toISOString(),
                  });
                }

                if (Math.abs(tilt) < config.head_tilt_threshold_degrees) {
                  tiltSince = null;
                  tiltAlertSent = false;
                } else if (tiltSince === null) {
                  tiltSince = timestamp;
                } else if (
                  !tiltAlertSent &&
                  timestamp - tiltSince >= config.sustained_tilt_seconds * 1000
                ) {
                  tiltAlertSent = true;
                  tiltAlertCountRef.current += 1;
                  nextAlerts.push({
                    event_id: crypto.randomUUID(),
                    event_type: "SUSTAINED_HEAD_TILT",
                    message: "Sustained head tilt detected. Check your posture.",
                    occurred_at: new Date().toISOString(),
                  });
                }

                if (!mouthIsOpen) {
                  yawnSince = null;
                  yawnAlertSent = false;
                } else if (yawnSince === null) {
                  yawnSince = timestamp;
                } else if (
                  !yawnAlertSent &&
                  timestamp - yawnSince >= config.yawn_sustained_seconds * 1000
                ) {
                  yawnAlertSent = true;
                  yawnCountRef.current += 1;
                  nextAlerts.push({
                    event_id: crypto.randomUUID(),
                    event_type: "SUSTAINED_YAWNING",
                    message:
                      "Possible sustained yawn detected. This is an approximate signal, not a diagnosis.",
                    occurred_at: new Date().toISOString(),
                  });
                }

                drowsyRef.current = eyeAlertSent;
                drawingUtils.drawConnectors(
                  landmarks,
                  FaceLandmarker.FACE_LANDMARKS_TESSELATION,
                  {
                    color: drowsyRef.current ? "#ff525b" : "#70f2c4",
                    lineWidth: 1,
                  },
                );

                for (const nextAlert of nextAlerts) {
                  alertCountRef.current += 1;
                  const evaluationCapture = evaluationCaptureRef.current;
                  if (evaluationCapture) {
                    evaluationCapture.detections.push({
                      atMs: Math.max(0, timestamp - evaluationCapture.startedAt),
                      eventType: nextAlert.event_type,
                    });
                  }
                  setAlert(nextAlert);
                  void saveAlertEvent(nextAlert)
                    .then((savedEvent) => {
                      if (!savedEvent) {
                        setEventNotice("Sign in to save alerts to your history.");
                        return;
                      }
                      onAlertSaved(savedEvent);
                      if (savedEvent.email_delivery === "failed") {
                        setEventNotice(
                          savedEvent.email_error ??
                            "Alert saved, but email delivery failed.",
                        );
                      } else if (savedEvent.email_delivery === "sent") {
                        setEventNotice("Alert saved and sent to your verified email.");
                      } else {
                        setEventNotice("Alert saved to your history.");
                      }
                    })
                    .catch((saveError: unknown) => {
                      setEventNotice(
                        `Local alert is active, but history could not be saved: ${describeError(saveError)}`,
                      );
                    });
                }
                if (timestamp - lastUiUpdateAt >= 100) {
                  lastUiUpdateAt = timestamp;
                  const closedDurationMs =
                    eyeState === "closed" && eyesClosedSince !== null
                      ? Math.max(0, timestamp - eyesClosedSince)
                      : 0;
                  const tiltedDurationMs =
                    Math.abs(tilt) >= config.head_tilt_threshold_degrees &&
                    tiltSince !== null
                      ? Math.max(0, timestamp - tiltSince)
                      : 0;
                  const yawnDurationMs =
                    mouthIsOpen && yawnSince !== null
                      ? Math.max(0, timestamp - yawnSince)
                      : 0;
                  const eyePenalty = Math.min(
                    50,
                    (closedDurationMs /
                      (config.prolonged_closure_seconds * 1000)) *
                      50,
                  );
                  const tiltPenalty = Math.min(
                    25,
                    (tiltedDurationMs / (config.sustained_tilt_seconds * 1000)) *
                      25,
                  );
                  const yawnPenalty = Math.min(
                    25,
                    (yawnDurationMs / (config.yawn_sustained_seconds * 1000)) *
                      25,
                  );
                  const sessionYawnPenalty =
                    yawnCountRef.current * SESSION_YAWN_PENALTY_POINTS;
                  setResult({
                    face_state: "detected",
                    eye_state: eyeState,
                    eye_aspect_ratio: Number(eyeRatio.toFixed(4)),
                    head_tilt_degrees: Number(tilt.toFixed(1)),
                    mouth_open_ratio: Number(mouthRatio.toFixed(3)),
                    yawn_state: yawnAlertSent ? "possible" : "not_detected",
                    tiredness_state:
                      alertCountRef.current > 0 ? "possible" : "none",
                    attention_score: Math.max(
                      0,
                      Math.round(
                        100 -
                          eyePenalty -
                          tiltPenalty -
                          yawnPenalty -
                          sessionYawnPenalty,
                      ),
                    ),
                    message: "Face detected. Measurements are estimates.",
                  });
                  setMetrics({
                    blink_count: blinkCountRef.current,
                    average_blink_duration_ms:
                      blinkCountRef.current > 0
                        ? blinkDurationTotalMsRef.current /
                          blinkCountRef.current
                        : null,
                    eye_closure_seconds: Number(
                      (
                        (eyeClosureTotalMsRef.current + closedDurationMs) /
                        1000
                      ).toFixed(1),
                    ),
                    perclos_percent: calculatePerclos(eyeSamples, timestamp),
                    yawn_count: yawnCountRef.current,
                    head_tilt_alerts: tiltAlertCountRef.current,
                    alert_count: alertCountRef.current,
                    session_seconds: Math.floor(
                      (Date.now() - (sessionStartedAtRef.current ?? Date.now())) /
                        1000,
                    ),
                  });
                }
              }
            } catch (analysisError) {
              active = false;
              setIsAnalyzing(false);
              setResult(null);
              landmarker?.close();
              landmarker = null;
              setMeshError(
                analysisError instanceof Error
                  ? `Local face analysis failed: ${analysisError.message}`
                  : "Local face analysis failed.",
              );
              return;
            }
          }
          animationFrame = window.requestAnimationFrame(drawNextFrame);
        }

        setMeshError(null);
        const evaluationConditions = evaluationConditionsRef.current;
        if (evaluationConditions) {
          evaluationCaptureRef.current = {
            startedAt: performance.now(),
            conditions: evaluationConditions,
            thresholds: evaluationThresholds(config),
            groundTruthEvents: [],
            detections: [],
            activeGroundTruthStartMs: null,
          };
        }
        setIsAnalyzing(true);
        animationFrame = window.requestAnimationFrame(drawNextFrame);
      } catch (analysisError) {
        if (active) {
          setIsAnalyzing(false);
          setMeshError(
            analysisError instanceof Error
              ? `Local face analysis unavailable: ${analysisError.message}`
              : "Local face analysis could not be initialized.",
          );
        }
      }
    }

    void startLocalAnalysis();
    return () => {
      active = false;
      controller.abort();
      window.cancelAnimationFrame(animationFrame);
      landmarker?.close();
      modelWorker?.terminate();
    };
  }, [cameraActive]);

  useEffect(
    () => () => {
      finishEvaluationCapture();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      void audioContextRef.current?.close();
    },
    [],
  );

  async function startCamera(): Promise<void> {
    setError(null);
    setMeshError(null);
    setResult(null);
    setAlert(null);
    setEventNotice(null);
    setModelStatus("idle");
    setModelScore(null);
    setModelError(null);
    visionConfigRef.current = null;
    evaluationCaptureRef.current = null;
    evaluationConditionsRef.current = null;
    setGroundTruthActive(false);
    setAutoencoderStatus("idle");
    setReconstructionError(null);
    setAutoencoderThreshold(null);
    setAutoencoderError(null);
    setAlarmActive(false);
    alarmStartedAtRef.current = null;
    drowsyRef.current = false;
    sessionStartedAtRef.current = Date.now();
    blinkCountRef.current = 0;
    blinkDurationTotalMsRef.current = 0;
    eyeClosureTotalMsRef.current = 0;
    yawnCountRef.current = 0;
    tiltAlertCountRef.current = 0;
    alertCountRef.current = 0;
    setMetrics(EMPTY_METRICS);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access requires HTTPS or localhost and a supported browser.");
      return;
    }

    try {
      const audioContext = new AudioContext();
      await audioContext.resume();
      audioContextRef.current = audioContext;
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (evaluationMode) {
        evaluationConditionsRef.current = {
          lighting: evaluationLighting,
          eyewear: evaluationEyewear,
        };
      }
      setCameraActive(true);
    } catch (cameraError) {
      setError(describeCameraError(cameraError));
    }
  }

  async function stopCamera(): Promise<void> {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraActive(false);
    setIsAnalyzing(false);
    setResult(null);
    setMetrics(EMPTY_METRICS);
    setAlert(null);
    setEventNotice(null);
    setModelStatus("idle");
    setModelScore(null);
    setModelError(null);
    setAutoencoderStatus("idle");
    setReconstructionError(null);
    setAutoencoderThreshold(null);
    setAutoencoderError(null);
    setAlarmActive(false);
    alarmStartedAtRef.current = null;
    setMeshError(null);
    drowsyRef.current = false;
    finishEvaluationCapture();
    evaluationConditionsRef.current = null;
    await audioContextRef.current?.close();
    audioContextRef.current = null;
  }

  async function closePanel(): Promise<void> {
    if (cameraActive) await stopCamera();
    onClose();
  }

  const evaluationSummary = summarizeEvaluationSessions(evaluationSessions);

  return (
    <section className="vision-panel" aria-labelledby="vision-panel-title">
      <header className="vision-panel-header">
        <div>
          <p className="eyebrow">LOCAL MONITORING</p>
          <h2 id="vision-panel-title">Drowsiness indicators</h2>
        </div>
        <button className="icon-button" onClick={() => void closePanel()} aria-label="Close local monitoring">
          <X size={18} />
        </button>
      </header>

      <p className="vision-privacy">
        Camera starts only when you choose. Face tracking, measurements, and
        alerts run locally in your browser; camera frames are not uploaded or
        saved. Prolonged eye closure starts a repeating alarm that becomes
        louder and faster after five seconds, then stops when eyes reopen or
        face tracking is lost.
      </p>

      <div className="vision-layout">
        <div className="camera-frame">
          <video ref={videoRef} autoPlay muted playsInline />
          {cameraActive && (
            <canvas
              ref={meshCanvasRef}
              className="camera-mesh"
              aria-hidden="true"
            />
          )}
          {!cameraActive && (
            <div className="camera-placeholder">
              <CameraOff size={28} />
              <span>Camera is off</span>
            </div>
          )}
          {cameraActive && (
            <span className="camera-live"><span /> CAMERA ON · PROTOTYPE</span>
          )}
        </div>

        <div className="vision-readings">
          <div
            className={`attention-reading ${
              result?.attention_score === null ||
              result?.attention_score === undefined
                ? "unavailable"
                : result.attention_score < 60
                  ? "low"
                  : result.attention_score < 80
                    ? "caution"
                    : "high"
            }`}
          >
            <span>
              <strong>Attention estimate</strong>
              <small>Each possible yawn lowers this session’s score by 5 · not a safety measure</small>
            </span>
            <strong>
              {result?.attention_score == null
                ? "—"
                : `${result.attention_score} / 100`}
            </strong>
          </div>
          <div
            className={`tiredness-reading ${
              result?.tiredness_state === "possible"
                ? "possible"
                : result?.tiredness_state === "none"
                  ? "none"
                  : "unknown"
            }`}
          >
            <span className="tiredness-reading-copy">
              <strong>Possible tiredness signals</strong>
              <small>Session cues only; not a diagnosis</small>
            </span>
            <strong>
              {result?.tiredness_state === "possible"
                ? "Possible cues"
                : result?.tiredness_state === "none"
                  ? "No cues observed"
                  : "Unable to assess"}
            </strong>
          </div>
          <div
            className={`model-score-reading ${
              modelStatus === "error" ? "error" : ""
            }`}
          >
            <span>
              <strong>Experimental model score</strong>
              <small>
                {modelStatus === "error"
                  ? modelError
                  : "Research-only 0–1 score; weak heuristic labels, not a probability or safety alert"}
              </small>
            </span>
            <strong>
              {modelScore === null
                ? modelStatus === "loading"
                  ? "Loading"
                  : modelStatus === "error"
                    ? "Unavailable"
                    : "—"
                : modelScore.toFixed(2)}
            </strong>
          </div>
          <div
            className={`model-score-reading ${
                autoencoderStatus === "error" ? "error" : ""
            }`}
          >
            <span>
                <strong>Large self-attention image anomaly</strong>
                <small>
                  {autoencoderStatus === "loading"
                    ? "Loading local autoencoder…"
                    : autoencoderStatus === "ready"
                      ? `Reconstruction error; reference ${autoencoderThreshold?.toFixed(4) ?? "unavailable"}; not a tiredness verdict`
                      : autoencoderStatus === "unavailable"
                        ? autoencoderError
                        : autoencoderStatus === "error"
                          ? autoencoderError
                          : "Starts with camera; not a tiredness classification"}
                </small>
            </span>
            <strong>
                {autoencoderStatus === "ready" &&
                reconstructionError !== null &&
                autoencoderThreshold !== null
                  ? `${reconstructionError.toFixed(4)} · ${
                      reconstructionError > autoencoderThreshold
                        ? "High"
                        : "In range"
                    }`
                  : autoencoderStatus === "loading"
                    ? "Loading"
                    : autoencoderStatus === "unavailable"
                      ? "Not trained"
                      : autoencoderStatus === "error"
                        ? "Unavailable"
                          : "—"}
            </strong>
          </div>
          <div className="vision-reading">
            <span><Camera size={15} /> Face</span>
            <strong>{result?.face_state === "detected" ? "Detected" : result ? "Not detected" : "Waiting"}</strong>
          </div>
          <div className="vision-reading">
            <span><Eye size={15} /> Eye state</span>
            <strong>{result?.eye_state ?? "Waiting"}</strong>
          </div>
          <div className="vision-reading">
            <span>Eye closure ratio</span>
            <strong>{result?.eye_aspect_ratio?.toFixed(3) ?? "—"}</strong>
          </div>
          <div className="vision-reading">
            <span>Head tilt (estimate)</span>
            <strong>{result?.head_tilt_degrees != null ? `${result.head_tilt_degrees}°` : "—"}</strong>
          </div>
          <div className="vision-reading">
            <span>Possible yawn</span>
            <strong>
              {result?.yawn_state === "possible"
                ? "Detected"
                : result?.yawn_state === "unknown"
                  ? "Unknown"
                  : result
                    ? "Not detected"
                    : "Waiting"}
            </strong>
          </div>
          <p className="vision-message" role="status">
            {error ?? meshError ?? result?.message ?? "Start the camera to begin local analysis."}
          </p>
          {eventNotice && (
            <p className="vision-message" role="status">{eventNotice}</p>
          )}
          {alert && (
            <div className="vision-alert" role="alert">
              <AlertTriangle size={18} />
              <span>{alert.message}</span>
              <button onClick={() => setAlert(null)}>Dismiss</button>
            </div>
          )}
          <div className="vision-controls">
            {!cameraActive && (
              <label className="evaluation-toggle">
                <input
                  type="checkbox"
                  checked={evaluationMode}
                  onChange={(event) => setEvaluationMode(event.target.checked)}
                />
                <span>Enable local observer evaluation</span>
              </label>
            )}
            {evaluationMode && !cameraActive && (
              <div className="evaluation-condition-fields">
                <label>
                  Lighting condition
                  <select
                    value={evaluationLighting}
                    onChange={(event) => {
                      if (isEvaluationLighting(event.currentTarget.value)) {
                        setEvaluationLighting(event.currentTarget.value);
                      }
                    }}
                  >
                    <option value="bright">Bright</option>
                    <option value="normal">Normal</option>
                    <option value="dim">Dim</option>
                  </select>
                </label>
                <label>
                  Eyewear
                  <select
                    value={evaluationEyewear}
                    onChange={(event) => {
                      if (isEvaluationEyewear(event.currentTarget.value)) {
                        setEvaluationEyewear(event.currentTarget.value);
                      }
                    }}
                  >
                    <option value="none">None</option>
                    <option value="glasses">Clear glasses</option>
                    <option value="sunglasses">Sunglasses</option>
                  </select>
                </label>
                <p>
                  Mark every observed drowsy interval during a controlled test.
                  Unmarked time is counted as non-drowsy. Test only while
                  parked; do not use this to assess driving readiness.
                </p>
              </div>
            )}
            {evaluationMode && cameraActive && (
              <div className="evaluation-marker">
                <button
                  className={groundTruthActive ? "evaluation-end" : "evaluation-start"}
                  onClick={toggleGroundTruthEvent}
                  disabled={!isAnalyzing || !evaluationCaptureRef.current}
                >
                  {groundTruthActive
                    ? "End observed drowsy interval"
                    : "Mark observed drowsiness"}
                </button>
                <span>
                  {isAnalyzing
                    ? "Observer labels and detector alerts stay in this browser."
                    : "Waiting for local analysis before evaluation starts."}
                </span>
              </div>
            )}
            {!cameraActive ? (
              <button className="primary-button" onClick={() => void startCamera()}>
                    <Camera size={16} /> Allow camera and start monitoring
              </button>
            ) : (
              <button className="stop-button" onClick={() => void stopCamera()}>
                <CameraOff size={16} /> Stop camera
              </button>
            )}
            {cameraActive && (
              <span className="analysis-state">
                {isAnalyzing ? "Local analysis active" : "Analysis paused"}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="vision-metrics" aria-label="Live session metrics">
        <div className="vision-metric">
          <span>Blinks</span>
          <strong>{metrics.blink_count}</strong>
        </div>
        <div className="vision-metric">
          <span>Average blink</span>
          <strong>
            {metrics.average_blink_duration_ms === null
              ? "—"
              : `${metrics.average_blink_duration_ms.toFixed(0)} ms`}
          </strong>
        </div>
        <div className="vision-metric">
          <span>PERCLOS · up to 60 s</span>
          <strong>
            {metrics.perclos_percent === null
              ? "—"
              : `${metrics.perclos_percent.toFixed(1)}%`}
          </strong>
        </div>
        <div className="vision-metric">
          <span>Eyes closed</span>
          <strong>{metrics.eye_closure_seconds.toFixed(1)} s</strong>
        </div>
        <div className="vision-metric">
          <span>Possible yawns</span>
          <strong>{metrics.yawn_count}</strong>
        </div>
        <div className="vision-metric">
          <span>Sustained tilts</span>
          <strong>{metrics.head_tilt_alerts}</strong>
        </div>
        <div className="vision-metric">
          <span>Session alerts</span>
          <strong>{metrics.alert_count}</strong>
        </div>
        <div className="vision-metric">
          <span>Session time</span>
          <strong>
            {Math.floor(metrics.session_seconds / 60)}:
            {String(metrics.session_seconds % 60).padStart(2, "0")}
          </strong>
        </div>
      </div>

      {evaluationSessions.length > 0 && (
        <section
          className="evaluation-results"
          aria-labelledby="evaluation-results-title"
        >
          <div className="evaluation-results-header">
            <div>
              <h3 id="evaluation-results-title">Observer evaluation results</h3>
              <p>
                Local-only session labels. Eye-closure and yawn alerts are
                matched to observed events; head-tilt alerts are excluded.
              </p>
            </div>
            <button
              className="evaluation-export"
              onClick={exportEvaluationSessions}
            >
              Export evaluation JSON
            </button>
          </div>
          <div className="evaluation-summary-grid">
            <div>
              <span>Observed events</span>
              <strong>{evaluationSummary.overall.actualEvents}</strong>
            </div>
            <div>
              <span>Missed events</span>
              <strong>{evaluationSummary.overall.missedEvents}</strong>
            </div>
            <div>
              <span>False alerts / hour</span>
              <strong>
                {evaluationSummary.overall.falseAlarmsPerHour === null
                  ? "—"
                  : evaluationSummary.overall.falseAlarmsPerHour.toFixed(2)}
              </strong>
            </div>
            <div>
              <span>Mean detection delay</span>
              <strong>
                {evaluationSummary.overall.meanDetectionDelaySeconds === null
                  ? "—"
                  : `${evaluationSummary.overall.meanDetectionDelaySeconds.toFixed(1)} s`}
              </strong>
            </div>
          </div>
          <p className="evaluation-disclaimer">
            False alerts are calculated per hour of observer-labeled
            non-drowsy time. Detection delay starts at the observer’s manual
            event marker. These results depend on complete, accurate observer
            labels and are not safety validation.
          </p>
          {evaluationSummary.byCondition.length > 0 && (
            <div className="evaluation-table-wrap">
              <table className="evaluation-table">
                <thead>
                  <tr>
                    <th>Lighting · eyewear</th>
                    <th>Sessions</th>
                    <th>Detected / events</th>
                    <th>Missed</th>
                    <th>False alerts / hour</th>
                    <th>Mean delay</th>
                  </tr>
                </thead>
                <tbody>
                  {evaluationSummary.byCondition.map(({ label, stats }) => (
                    <tr key={label}>
                      <td>{label}</td>
                      <td>{stats.sessions}</td>
                      <td>
                        {stats.detectedEvents} / {stats.actualEvents}
                      </td>
                      <td>{stats.missedEvents}</td>
                      <td>
                        {stats.falseAlarmsPerHour === null
                          ? "—"
                          : stats.falseAlarmsPerHour.toFixed(2)}
                      </td>
                      <td>
                        {stats.meanDetectionDelaySeconds === null
                          ? "—"
                          : `${stats.meanDetectionDelaySeconds.toFixed(1)} s`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {cameraActive && (
        <p className="vision-caution">
          Prototype camera feature. “Possible signs” means sustained visual
          cues were observed; it does not determine that a driver is tired or
          safe to drive. Indicators are experimental and not clinically
          validated. Test while parked; never rely on this as a medical or
          driving-safety system.
        </p>
      )}
    </section>
  );
}

export default VisionPanel;
