import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CameraOff, Eye, X } from "lucide-react";

import {
  analyzeVisionFrame,
  resetVision,
  type VisionAlert,
  type VisionFrameResult,
} from "../services/vision";

type VisionPanelProps = {
  onClose: () => void;
};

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

function playLocalWarning(context: AudioContext): void {
  const startAt = context.currentTime;
  [0, 0.32, 0.64].forEach((offset) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, startAt + offset);
    gain.gain.exponentialRampToValueAtTime(0.15, startAt + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + offset + 0.18);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(startAt + offset);
    oscillator.stop(startAt + offset + 0.2);
  });
}

function VisionPanel({ onClose }: VisionPanelProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const lastAlertIdRef = useRef<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [result, setResult] = useState<VisionFrameResult | null>(null);
  const [alert, setAlert] = useState<VisionAlert | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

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
    let timer: number | undefined;
    const controller = new AbortController();
    const canvas = document.createElement("canvas");

    async function readFrame(): Promise<void> {
      const video = videoRef.current;
      if (!active || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        if (active) timer = window.setTimeout(() => void readFrame(), 250);
        return;
      }

      const scale = Math.min(1, 640 / video.videoWidth, 480 / video.videoHeight);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      if (canvas.width === 0 || canvas.height === 0) {
        timer = window.setTimeout(() => void readFrame(), 250);
        return;
      }
      const context = canvas.getContext("2d");
      if (!context) {
        setError("This browser could not prepare a camera frame.");
        return;
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);

      const image = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/jpeg", 0.65);
      });
      if (!active || !image) return;

      try {
        const nextResult = await analyzeVisionFrame(image, controller.signal);
        if (!active) return;
        setResult(nextResult);
        setError(null);
        if (
          nextResult.alert &&
          nextResult.alert.event_id !== lastAlertIdRef.current
        ) {
          lastAlertIdRef.current = nextResult.alert.event_id;
          setAlert(nextResult.alert);
          if (audioContextRef.current) {
            playLocalWarning(audioContextRef.current);
          }
        }
      } catch (requestError) {
        if (!active || controller.signal.aborted) return;
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Local vision service could not process the camera frame.",
        );
        setIsAnalyzing(false);
        return;
      }

      if (active) timer = window.setTimeout(() => void readFrame(), 700);
    }

    setIsAnalyzing(true);
    void readFrame();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      controller.abort();
      setIsAnalyzing(false);
    };
  }, [cameraActive]);

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      void audioContextRef.current?.close();
    },
    [],
  );

  async function startCamera(): Promise<void> {
    setError(null);
    setResult(null);
    setAlert(null);
    lastAlertIdRef.current = null;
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
    setAlert(null);
    const controller = new AbortController();
    try {
      await resetVision(controller.signal);
    } catch (resetError) {
      setError(
        resetError instanceof Error
          ? resetError.message
          : "Could not clear the local vision state.",
      );
    }
  }

  return (
    <section className="vision-panel" aria-labelledby="vision-panel-title">
      <header className="vision-panel-header">
        <div>
          <p className="eyebrow">LOCAL CAMERA TEST</p>
          <h2 id="vision-panel-title">Face and eye monitoring</h2>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Close camera test">
          <X size={18} />
        </button>
      </header>

      <p className="vision-privacy">
        Camera starts only when you choose. Temporary, downscaled frames are
        analyzed by the local Python service and are not saved or sent to a
        cloud service.
      </p>

      <div className="vision-layout">
        <div className="camera-frame">
          <video ref={videoRef} autoPlay muted playsInline />
          {!cameraActive && (
            <div className="camera-placeholder">
              <CameraOff size={28} />
              <span>Camera is off</span>
            </div>
          )}
          {cameraActive && (
            <span className="camera-live"><span /> CAMERA ON</span>
          )}
        </div>

        <div className="vision-readings">
          <div className="vision-reading">
            <span><Camera size={15} /> Face</span>
            <strong>{result?.face_state === "detected" ? "Detected" : result ? "Not detected" : "Waiting"}</strong>
          </div>
          <div className="vision-reading">
            <span><Eye size={15} /> Eye state</span>
            <strong>{result?.eye_state ?? "Waiting"}</strong>
          </div>
          <div className="vision-reading">
            <span>Eye ratio (prototype)</span>
            <strong>{result?.eye_aspect_ratio?.toFixed(3) ?? "—"}</strong>
          </div>
          <div className="vision-reading">
            <span>Head tilt (estimate)</span>
            <strong>{result?.head_tilt_degrees != null ? `${result.head_tilt_degrees}°` : "—"}</strong>
          </div>
          <p className="vision-message" role="status">
            {error ?? result?.message ?? "Start the camera to begin local analysis."}
          </p>
          {alert && (
            <div className="vision-alert" role="alert">
              <AlertTriangle size={18} />
              <span>{alert.message}</span>
              <button onClick={() => setAlert(null)}>Dismiss</button>
            </div>
          )}
          <div className="vision-controls">
            {!cameraActive ? (
              <button className="primary-button" onClick={() => void startCamera()}>
                <Camera size={16} /> Allow camera and start test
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

      <p className="vision-caution">
        Prototype thresholds are not clinically validated. Test while parked;
        never rely on this as a medical or driving-safety system.
      </p>
    </section>
  );
}

export default VisionPanel;
