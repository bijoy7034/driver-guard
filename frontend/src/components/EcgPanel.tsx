import { useEffect, useRef, useState } from "react";
import { Cable, Square } from "lucide-react";
import {
  analyzeEcgSamples,
  ECG_ANALYSIS_WINDOW_SAMPLES,
  ECG_BASELINE_SAMPLES,
  type EcgAnalysis,
  type EcgSample,
} from "../services/ecgAnalysis";

type SerialPortLike = {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
};

type SerialApiLike = {
  requestPort: () => Promise<SerialPortLike>;
};

type ConnectionState = "disconnected" | "connecting" | "connected";

const SAMPLE_WINDOW = 1250;
const PLOT_WIDTH = 1000;
const PLOT_HEIGHT = 300;
const SAMPLE_REFRESH_MS = 250;
const ANALYSIS_REFRESH_MS = 1000;

type EcgPanelProps = {
  compact?: boolean;
  onAnalysisChange?: (analysis: EcgAnalysis) => void;
};

function parseSerialLine(line: string): Omit<EcgSample, "index"> | null {
  const ecgMatch = line.match(/\bECG\s*:\s*(\d+)/i);
  if (!ecgMatch) return null;

  const value = Number(ecgMatch[1]);
  if (!Number.isInteger(value) || value < 0 || value > 1023) return null;

  const leadsOffMatch = line.match(/\bLEADS_OFF\s*:\s*([01])/i);
  return {
    value,
    leadsOff: leadsOffMatch?.[1] === "1",
  };
}

function EcgPanel({
  compact = false,
  onAnalysisChange,
}: EcgPanelProps) {
  const [connection, setConnection] =
    useState<ConnectionState>("disconnected");
  const [samples, setSamples] = useState<EcgSample[]>([]);
  const [leadsOff, setLeadsOff] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<EcgAnalysis>({
    heartRateBpm: null,
    meanRrMs: null,
    rmssdMs: null,
    baselineRmssdMs: null,
    status: "disconnected",
  });
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const sampleBufferRef = useRef<EcgSample[]>([]);
  const leadsOffRef = useRef<boolean | null>(null);
  const sampleIndexRef = useRef(0);
  const connectionStartIndexRef = useRef(0);
  const baselineRmssdRef = useRef<number | null>(null);
  const possibleChangeSecondsRef = useRef(0);

  useEffect(() => {
    if (compact) onAnalysisChange?.(analysis);
  }, [analysis, compact, onAnalysisChange]);

  useEffect(() => {
    let lastAnalysisAt = 0;
    const timer = window.setInterval(() => {
      const buffer = sampleBufferRef.current;
      setSamples(buffer.slice(-SAMPLE_WINDOW));
      const now = performance.now();
      if (compact && readerRef.current && now - lastAnalysisAt >= ANALYSIS_REFRESH_MS) {
        lastAnalysisAt = now;
        const result = analyzeEcgSamples(
          buffer,
          connectionStartIndexRef.current,
          sampleIndexRef.current,
          baselineRmssdRef.current,
          leadsOffRef.current,
        );
        if (result.baselineCandidate !== null) {
          baselineRmssdRef.current = result.baselineCandidate;
        }
        if (result.analysis.status === "possible_change") {
          possibleChangeSecondsRef.current += 1;
          setAnalysis({
            ...result.analysis,
            status:
              possibleChangeSecondsRef.current >= 10
                ? "possible_change"
                : "checking_change",
          });
        } else {
          possibleChangeSecondsRef.current = 0;
          setAnalysis(result.analysis);
        }
      }
    }, SAMPLE_REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      void readerRef.current?.cancel();
    };
  }, [compact]);

  async function readSerial(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    port: SerialPortLike,
  ) {
    const decoder = new TextDecoder();
    let pendingText = "";
    let readError: unknown = null;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        pendingText += decoder.decode(value, { stream: true });

        const lines = pendingText.split(/\r?\n/);
        pendingText = lines.pop() ?? "";
        for (const line of lines) {
          const sample = parseSerialLine(line);
          if (!sample) continue;

          const indexedSample = { ...sample, index: sampleIndexRef.current };
          sampleIndexRef.current += 1;
          sampleBufferRef.current.push(indexedSample);
          if (sampleBufferRef.current.length > ECG_ANALYSIS_WINDOW_SAMPLES) {
            sampleBufferRef.current.splice(
              0,
              sampleBufferRef.current.length - ECG_ANALYSIS_WINDOW_SAMPLES,
            );
          }
          if (leadsOffRef.current !== sample.leadsOff) {
            leadsOffRef.current = sample.leadsOff;
            setLeadsOff(sample.leadsOff);
          }
        }
      }
    } catch (caught) {
      readError = caught;
    } finally {
      reader.releaseLock();
      readerRef.current = null;
      try {
        await port.close();
      } catch (caught) {
        readError ??= caught;
      }
      setConnection("disconnected");
      setAnalysis((current) => ({ ...current, status: "disconnected" }));
      if (
        readError &&
        !(readError instanceof DOMException && readError.name === "AbortError")
      ) {
        setError(
          readError instanceof Error
            ? readError.message
            : "The serial connection ended unexpectedly.",
        );
      }
    }
  }

  async function connect() {
    setError(null);
    setConnection("connecting");
    try {
      if (!("serial" in navigator)) {
        throw new Error(
          "Web Serial is unavailable in this browser. Use Chrome or Edge on localhost.",
        );
      }

      const serial = (navigator as Navigator & { serial: SerialApiLike }).serial;
      const port = await serial.requestPort();
      await port.open({ baudRate: 115200 });
      if (!port.readable) {
        await port.close();
        throw new Error("The selected serial port cannot be read.");
      }

      sampleBufferRef.current = [];
      sampleIndexRef.current = 0;
      connectionStartIndexRef.current = 0;
      baselineRmssdRef.current = null;
      possibleChangeSecondsRef.current = 0;
      leadsOffRef.current = null;
      setSamples([]);
      setLeadsOff(null);
      setAnalysis({
        heartRateBpm: null,
        meanRrMs: null,
        rmssdMs: null,
        baselineRmssdMs: null,
        status: "warming_up",
      });
      const reader = port.readable.getReader();
      readerRef.current = reader;
      setConnection("connected");
      void readSerial(reader, port);
    } catch (caught) {
      setConnection("disconnected");
      setAnalysis((current) => ({ ...current, status: "disconnected" }));
      setError(
        caught instanceof Error ? caught.message : "Could not connect to the board.",
      );
    }
  }

  function disconnect() {
    void readerRef.current?.cancel().catch((caught: unknown) => {
      setError(
        caught instanceof Error ? caught.message : "Could not stop the serial stream.",
      );
    });
  }

  const points = samples
    .map((sample, index) => {
      const x =
        samples.length < 2 ? 0 : (index / (SAMPLE_WINDOW - 1)) * PLOT_WIDTH;
      const y = PLOT_HEIGHT - (sample.value / 1023) * PLOT_HEIGHT;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const analysisStatus =
    connection === "connecting"
      ? "Connecting to ECG…"
      : connection === "disconnected"
        ? "Not connected"
        : analysis.status === "warming_up"
          ? sampleIndexRef.current < ECG_BASELINE_SAMPLES
            ? "Collecting baseline · 30 seconds"
            : "Collecting comparison window · 30 seconds"
          : analysis.status === "insufficient_signal"
            ? leadsOff
              ? "Check electrode contact"
              : "Insufficient RR intervals"
            : analysis.status === "checking_change"
              ? "Checking whether the RR change persists"
            : analysis.status === "possible_change"
              ? "Possible drowsiness-like RR change"
              : "No marked RR change";

  return (
    <section
      className={`ecg-panel${compact ? " vision-ecg-panel" : ""}`}
      aria-labelledby={compact ? "vision-ecg-title" : "ecg-title"}
    >
      <header className="ecg-panel-header">
        <div>
          <p className="eyebrow">{compact ? "OPTIONAL ECG INPUT" : "LOCAL SERIAL INPUT"}</p>
          {compact ? (
            <h2 id="vision-ecg-title">ECG RR-interval trend</h2>
          ) : (
            <h1 id="ecg-title">Live ECG graph</h1>
          )}
          {!compact && (
            <p>
              Displays raw AD8232 output from an Arduino Uno. Data stays in this
              browser and is not saved or sent to the API.
            </p>
          )}
        </div>
        <span className={`ecg-connection ${connection}`}>
          <span />
          {connection === "connected"
            ? "Board connected"
            : connection === "connecting"
              ? "Connecting"
              : "Disconnected"}
        </span>
      </header>

      <div className="ecg-toolbar">
        {connection === "connected" ? (
          <button className="stop-button" type="button" onClick={disconnect}>
            <Square size={14} />
            Disconnect board
          </button>
        ) : (
          <button
            className="primary-button"
            type="button"
            onClick={() => void connect()}
            disabled={connection === "connecting"}
          >
            <Cable size={15} />
            {connection === "connecting" ? "Connecting…" : "Connect Arduino"}
          </button>
        )}
        <span className={`ecg-leads ${leadsOff === true ? "off" : ""}`}>
          Leads: {leadsOff === null ? "unknown" : leadsOff ? "check contact" : "connected"}
        </span>
        <span className="ecg-sample-count">{samples.length} recent samples</span>
      </div>

      {error && (
        <p className="ecg-error" role="alert">
          {error}
        </p>
      )}

      {compact && (
        <>
          <div
            className={`ecg-rr-status ${analysis.status}`}
            role="status"
            aria-live="polite"
          >
            <strong>RR-based status</strong>
            <span>{analysisStatus}</span>
          </div>
          <div className="ecg-metrics-grid" aria-label="ECG-derived measurements">
            <div>
              <span>Heart rate</span>
              <strong>{analysis.heartRateBpm === null ? "—" : `${analysis.heartRateBpm} bpm`}</strong>
            </div>
            <div>
              <span>Mean RR interval</span>
              <strong>{analysis.meanRrMs === null ? "—" : `${analysis.meanRrMs} ms`}</strong>
            </div>
            <div>
              <span>RR variability · RMSSD</span>
              <strong>{analysis.rmssdMs === null ? "—" : `${analysis.rmssdMs} ms`}</strong>
            </div>
            <div>
              <span>Baseline RMSSD</span>
              <strong>{analysis.baselineRmssdMs === null ? "Collecting" : `${analysis.baselineRmssdMs} ms`}</strong>
            </div>
          </div>
          <p className="ecg-disclaimer">
            RR changes are approximate and do not determine drowsiness or
            driving readiness. Do not attach electrodes while the USB-connected
            board is connected to mains-powered equipment.
          </p>
        </>
      )}

      {!compact && (
        <>
          <div className="ecg-plot-container">
            <svg
              className="ecg-plot"
              viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
              role="img"
              aria-label="Scrolling ECG sensor output in raw ADC counts"
            >
              {[0, 1, 2, 3, 4].map((line) => {
                const y = (PLOT_HEIGHT / 4) * line;
                return (
                  <g key={line}>
                    <line
                      x1="0"
                      y1={y}
                      x2={PLOT_WIDTH}
                      y2={y}
                      className="ecg-grid-line"
                    />
                    <text x="8" y={Math.max(14, y - 5)} className="ecg-axis-label">
                      {Math.round(1023 * (1 - line / 4))}
                    </text>
                  </g>
                );
              })}
              {points && (
                <polyline className="ecg-signal-line" points={points} />
              )}
            </svg>
            {samples.length < 2 && (
              <p className="ecg-empty">
                {connection === "connected"
                  ? "Waiting for ECG samples…"
                  : "Connect the Arduino to view the live signal."}
              </p>
            )}
          </div>
          <div className="ecg-plot-caption">
            <span>Raw ADC counts (0–1023)</span>
            <span>Latest 5 seconds · nominal 250 samples/second</span>
          </div>
        </>
      )}

      {!compact && <aside className="ecg-disclaimer">
        Do not attach electrodes while the USB-connected Arduino is connected
        to mains-powered equipment.
      </aside>}
    </section>
  );
}

export default EcgPanel;
