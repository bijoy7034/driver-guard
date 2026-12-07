# DriveGuard AI

DriveGuard AI is a prototype driver-monitoring project. Its purpose is to
surface possible drowsiness indicators and sensor readings for review. It is
not a medical device or a certified automotive safety system, and it cannot
guarantee that a driver is safe to drive. Do not use it to control vehicle
functions.

The repository is starting with the independently runnable Phase 1 foundation
from the project plan. It currently provides a React/TypeScript status page,
a FastAPI health endpoint, and an environment-configured MongoDB connection.
It does not yet include authentication, real sensor ingestion, camera
detection, or email alerts. The IoT integration contract is documented in
[`docs/iot-integration.md`](docs/iot-integration.md); no hardware connection is
claimed.

## Requirements

- Python 3.11+
- Node.js 20+
- MongoDB 6+ (local or hosted)

## Run locally

### Start from VS Code

1. Open this repository folder in VS Code.
2. Select **Terminal → Run Task…** (or open the Command Palette and run
   **Tasks: Run Task**).
3. Run **DriveGuard: Install dependencies** once and wait for it to finish.
4. Run **DriveGuard: Start API** and leave its terminal running.
5. Run **DriveGuard: Start frontend** and leave its terminal running.
6. Open `http://localhost:5173`.

The API task uses port `8001` because port `8000` may already be occupied by
another local project. Stop each task from its terminal with **Ctrl+C**.

### Start from a terminal

1. Copy `.env.example` to `.env` and set `APP_SECRET_KEY` to a random local
   value. The secret is reserved for later authentication work and is not
   currently used by the Phase 1 service.
2. Start MongoDB, or set `DATABASE_URL` to a MongoDB instance you control.
3. Install and start the API from the repository root:

   ```sh
   python3.11 -m venv .venv311
   .venv311/bin/python -m pip install -r backend/requirements.txt
   .venv311/bin/python -m uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8001
   ```

   The API is at `http://localhost:8001`; its status endpoint is
   `http://localhost:8001/api/v1/health`. API documentation is available at
   `http://localhost:8001/docs`.
4. In another terminal, start the frontend:

   ```sh
   cd frontend
   npm install
   VITE_API_BASE_URL=http://127.0.0.1:8001 npm run dev -- --host 127.0.0.1 --port 5173
   ```

   Open `http://localhost:5173`. The frontend needs the API URL configured as
   above when the API runs on port `8001`.

The API starts even when MongoDB is unavailable so that liveness can still be
checked. Its health endpoint returns `503` with a `degraded` status until the
database responds to a ping; the frontend displays that state rather than
mistaking missing data for normal operation.

## Checks

From the repository root:

```sh
pytest backend/tests
```

In `frontend/`:

```sh
npm run build
```

## Project map

- `backend/` — FastAPI service, MongoDB lifecycle, and tests.
- `frontend/` — React + TypeScript web application.
- `docs/` — implementation status and integration notes.
- `firmware/esp32_max30102/` — reserved hardware integration area; no
  firmware or sensor readings are implemented yet.

See [`docs/implementation-status.md`](docs/implementation-status.md) for what
is implemented and what remains.
