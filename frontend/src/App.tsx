import { useEffect, useState } from "react";
import {
  Activity,
  Camera,
  CircleHelp,
  Cpu,
  HeartPulse,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

import VisionPanel from "./components/VisionPanel";
import { fetchHealth, type HealthResponse } from "./services/api";
import "./App.css";

type ConnectionState = "checking" | "connected" | "degraded" | "offline";

function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("checking");
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [cameraTestOpen, setCameraTestOpen] = useState(false);

  async function checkConnection(signal?: AbortSignal) {
    setConnection("checking");
    try {
      const result = await fetchHealth(signal);
      setHealth(result);
      setConnection(result.status === "ok" ? "connected" : "degraded");
      setConnectionError(null);
      setLastChecked(new Date());
    } catch (error) {
      if (signal?.aborted) return;
      setHealth(null);
      setConnection("offline");
      setConnectionError(
        error instanceof Error ? error.message : "Could not reach the API",
      );
      setLastChecked(new Date());
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void checkConnection(controller.signal);
    return () => controller.abort();
  }, []);

  const stateLabel = {
    checking: "Checking connection",
    connected: "Foundation online",
    degraded: "Database unavailable",
    offline: "API unreachable",
  }[connection];

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="DriveGuard AI home">
          <span className="brand-mark"><Activity size={21} strokeWidth={2.5} /></span>
          <span>driveguard<span className="brand-ai">.ai</span></span>
        </a>
        <div className="prototype-label"><span /> Prototype workspace</div>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">DRIVER MONITORING PLATFORM</p>
          <h1>A clearer view of<br />your system status.</h1>
          <p className="hero-description">
            Connect your monitoring components when they are ready. This
            workspace is the foundation for the DriveGuard prototype.
          </p>
          <div className={`connection-pill ${connection}`}>
            <span className="status-dot" />
            {stateLabel}
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="orbit-center"><Activity size={36} /></div>
          <span className="orbit-node node-camera"><Camera size={17} /></span>
          <span className="orbit-node node-heart"><HeartPulse size={17} /></span>
          <span className="orbit-node node-device"><Cpu size={17} /></span>
        </div>
      </section>

      <section className="section-heading">
        <div>
          <p className="eyebrow">SYSTEM OVERVIEW</p>
          <h2>Connected services</h2>
          <p className="section-description">
            Test the API and database connection. Hardware tests are not
            available until a device is connected.
          </p>
          {connectionError && <p className="connection-error">{connectionError}</p>}
        </div>
        <button
          className="refresh-button"
          onClick={() => void checkConnection()}
          disabled={connection === "checking"}
        >
          <RefreshCw size={15} className={connection === "checking" ? "spin" : ""} />
          Run connection test
        </button>
      </section>

      <section className="service-grid" aria-label="Service status">
        <article className="service-card">
          <div className="card-icon api-icon"><Activity size={19} /></div>
          <div className="card-title-row">
            <h3>DriveGuard API</h3>
            <StatusBadge state={connection === "connected" || connection === "degraded" ? "online" : connection} />
          </div>
          <p>Application service and health endpoint.</p>
          <div className="card-footer">
            <span>FastAPI</span>
            <span>{health?.service ?? "Waiting for API"}</span>
          </div>
        </article>

        <article className="service-card">
          <div className="card-icon db-icon"><Radio size={19} /></div>
          <div className="card-title-row">
            <h3>MongoDB</h3>
            <StatusBadge
              state={
                health?.database.status === "ok"
                  ? "online"
                  : health?.database.status === "unavailable"
                    ? "offline"
                    : connection === "checking"
                      ? "checking"
                      : "unknown"
              }
            />
          </div>
          <p>{health?.database.detail ?? "Database status will appear when the API responds."}</p>
          <div className="card-footer">
            <span>Telemetry storage</span>
            <span>Connection via backend</span>
          </div>
        </article>

        <article className="service-card prepared-card">
          <div className="card-icon device-icon"><Cpu size={19} /></div>
          <div className="card-title-row">
            <h3>IoT device link</h3>
            <StatusBadge state="prepared" />
          </div>
          <p>Integration boundary reserved for ESP32 and MAX30102.</p>
          <div className="card-footer">
            <span>No hardware connected</span>
            <span>Contract documented</span>
          </div>
        </article>

        <article className="service-card prepared-card">
          <div className="card-icon camera-icon"><Camera size={19} /></div>
          <div className="card-title-row">
            <h3>Local vision</h3>
            <StatusBadge state="prepared" />
          </div>
          <p>Test face, eye-closure, and head-tilt detection using your local camera.</p>
          <div className="card-footer">
            <span>Frames are not saved</span>
            <span>Local processing</span>
          </div>
          <button
            className="card-action"
            onClick={() => setCameraTestOpen((open) => !open)}
          >
            {cameraTestOpen ? "Close camera test" : "Start camera test"}
          </button>
        </article>
      </section>

      {cameraTestOpen && (
        <VisionPanel onClose={() => setCameraTestOpen(false)} />
      )}

      <section className="notice">
        <div className="notice-icon"><ShieldAlert size={19} /></div>
        <div>
          <h3>Prototype, not a safety system</h3>
          <p>
            This project is not a medical device and does not determine whether
            it is safe to drive. Never use it to control vehicle functions.
            Test sensor placement only while parked.
          </p>
        </div>
        <ShieldCheck className="notice-check" size={22} />
      </section>

      <footer className="page-footer">
        <span><CircleHelp size={14} /> Phase 1 foundation</span>
        <span>
          {lastChecked ? `Last checked ${lastChecked.toLocaleTimeString()}` : "Checking services"}
        </span>
      </footer>
    </main>
  );
}

function StatusBadge({ state }: { state: "online" | "offline" | "checking" | "unknown" | "prepared" | "planned" }) {
  const label = {
    online: "Online",
    offline: "Offline",
    checking: "Checking",
    unknown: "Unknown",
    prepared: "Prepared",
    planned: "Planned",
  }[state];

  return <span className={`status-badge ${state}`}><span />{label}</span>;
}

export default App;
