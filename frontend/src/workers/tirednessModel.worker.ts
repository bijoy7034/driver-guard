import * as ort from "onnxruntime-web/wasm";
import wasmModuleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import wasmBinaryUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

type FacePolygonPoint = { x: number; y: number };

type WorkerRequest =
  | { type: "initialize" }
  | {
      type: "infer";
      bitmap: ImageBitmap;
      facePolygon: FacePolygonPoint[];
    };

type WorkerResponse =
  | { type: "ready" }
  | {
      type: "autoencoder-status";
      status: "ready" | "unavailable" | "error";
      threshold?: number;
      message?: string;
    }
  | { type: "result"; score: number; reconstructionError?: number }
  | { type: "error"; message: string };

const INPUT_SIZE = 412;
const AUTOENCODER_INPUT_SIZE = 64;
const TILE_COUNT = 8;
const CLAHE_CLIP_LIMIT = 2;
let sessionPromise: Promise<ort.InferenceSession> | null = null;
let autoencoderSession: ort.InferenceSession | null = null;
let autoencoderThreshold: number | null = null;
let autoencoderStatus: "loading" | "ready" | "unavailable" | "error" =
  "loading";
let autoencoderPromise: Promise<void> | null = null;

ort.env.wasm.wasmPaths = { mjs: wasmModuleUrl, wasm: wasmBinaryUrl };
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown model error";
}

function getSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const response = await fetch("/models/driver_tiredness.onnx");
      if (!response.ok) {
        throw new Error(`Could not load the local model (${response.status}).`);
      }
      return ort.InferenceSession.create(await response.arrayBuffer(), {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
    })();
  }
  return sessionPromise;
}

function isAutoencoderConfig(value: unknown): value is {
  input_size: number;
  threshold: number;
} {
  if (typeof value !== "object" || value === null) return false;
  return (
    "input_size" in value &&
    value.input_size === AUTOENCODER_INPUT_SIZE &&
    "threshold" in value &&
    typeof value.threshold === "number" &&
    Number.isFinite(value.threshold) &&
    value.threshold > 0
  );
}

function initializeAutoencoder(): Promise<void> {
  if (!autoencoderPromise) {
    autoencoderPromise = (async () => {
      try {
        const configResponse = await fetch(
          "/models/face_attention_autoencoder_large.json",
        );
        if (configResponse.status === 404) {
          autoencoderStatus = "unavailable";
          self.postMessage({
            type: "autoencoder-status",
            status: "unavailable",
            message: "Train it using the optional instructions in README.",
          } satisfies WorkerResponse);
          return;
        }
        if (!configResponse.ok) {
          throw new Error(
            `Could not load autoencoder settings (${configResponse.status}).`,
          );
        }
        const config: unknown = await configResponse.json();
        if (!isAutoencoderConfig(config)) {
          throw new Error("Autoencoder settings are invalid.");
        }

        const modelResponse = await fetch(
          "/models/face_attention_autoencoder_large.onnx",
        );
        if (modelResponse.status === 404) {
          throw new Error(
            "Autoencoder weights are missing; run the training instructions.",
          );
        }
        if (!modelResponse.ok) {
          throw new Error(
            `Could not load autoencoder weights (${modelResponse.status}).`,
          );
        }
        const loadedSession = await ort.InferenceSession.create(
          await modelResponse.arrayBuffer(),
          {
            executionProviders: ["wasm"],
            graphOptimizationLevel: "all",
          },
        );
        if (!loadedSession.inputNames[0] || !loadedSession.outputNames[0]) {
          throw new Error("Autoencoder inputs or outputs are invalid.");
        }

        autoencoderSession = loadedSession;
        autoencoderThreshold = config.threshold;
        autoencoderStatus = "ready";
        self.postMessage({
          type: "autoencoder-status",
          status: "ready",
          threshold: autoencoderThreshold,
        } satisfies WorkerResponse);
      } catch (error) {
        autoencoderStatus = "error";
        self.postMessage({
          type: "autoencoder-status",
          status: "error",
          message: describeError(error),
        } satisfies WorkerResponse);
      }
    })();
  }
  return autoencoderPromise;
}

function clahe(gray: Uint8Array): Uint8Array {
  const histograms = Array.from(
    { length: TILE_COUNT * TILE_COUNT },
    () => new Uint32Array(256),
  );
  const tileBounds: Array<[number, number, number, number]> = [];

  for (let tileY = 0; tileY < TILE_COUNT; tileY += 1) {
    for (let tileX = 0; tileX < TILE_COUNT; tileX += 1) {
      const xStart = Math.floor((tileX * INPUT_SIZE) / TILE_COUNT);
      const xEnd = Math.floor(((tileX + 1) * INPUT_SIZE) / TILE_COUNT);
      const yStart = Math.floor((tileY * INPUT_SIZE) / TILE_COUNT);
      const yEnd = Math.floor(((tileY + 1) * INPUT_SIZE) / TILE_COUNT);
      const histogram = histograms[tileY * TILE_COUNT + tileX];
      tileBounds.push([xStart, xEnd, yStart, yEnd]);

      for (let y = yStart; y < yEnd; y += 1) {
        for (let x = xStart; x < xEnd; x += 1) {
          histogram[gray[y * INPUT_SIZE + x]] += 1;
        }
      }
    }
  }

  const maps = histograms.map((histogram, index) => {
    const [xStart, xEnd, yStart, yEnd] = tileBounds[index];
    const pixels = (xEnd - xStart) * (yEnd - yStart);
    const clipLimit = Math.max(
      1,
      Math.floor((CLAHE_CLIP_LIMIT * pixels) / 256),
    );
    let excess = 0;
    for (let value = 0; value < 256; value += 1) {
      if (histogram[value] > clipLimit) {
        excess += histogram[value] - clipLimit;
        histogram[value] = clipLimit;
      }
    }

    const batch = Math.floor(excess / 256);
    for (let value = 0; value < 256; value += 1) {
      histogram[value] += batch;
    }
    let remainder = excess - batch * 256;
    const step = Math.max(1, Math.floor(256 / Math.max(1, remainder)));
    for (let value = 0; remainder > 0 && value < 256; value += step) {
      histogram[value] += 1;
      remainder -= 1;
    }

    const map = new Uint8Array(256);
    let cumulative = 0;
    for (let value = 0; value < 256; value += 1) {
      cumulative += histogram[value];
      map[value] = Math.min(255, Math.round((cumulative * 255) / pixels));
    }
    return map;
  });

  const equalized = new Uint8Array(gray.length);
  for (let y = 0; y < INPUT_SIZE; y += 1) {
    const yPosition = ((y + 0.5) * TILE_COUNT) / INPUT_SIZE - 0.5;
    const y0 = Math.max(0, Math.min(TILE_COUNT - 1, Math.floor(yPosition)));
    const y1 = Math.min(TILE_COUNT - 1, y0 + 1);
    const yWeight =
      yPosition <= 0 || yPosition >= TILE_COUNT - 1
        ? 0
        : yPosition - y0;

    for (let x = 0; x < INPUT_SIZE; x += 1) {
      const xPosition = ((x + 0.5) * TILE_COUNT) / INPUT_SIZE - 0.5;
      const x0 = Math.max(0, Math.min(TILE_COUNT - 1, Math.floor(xPosition)));
      const x1 = Math.min(TILE_COUNT - 1, x0 + 1);
      const xWeight =
        xPosition <= 0 || xPosition >= TILE_COUNT - 1
          ? 0
          : xPosition - x0;
      const value = gray[y * INPUT_SIZE + x];
      const topLeft = maps[y0 * TILE_COUNT + x0][value];
      const topRight = maps[y0 * TILE_COUNT + x1][value];
      const bottomLeft = maps[y1 * TILE_COUNT + x0][value];
      const bottomRight = maps[y1 * TILE_COUNT + x1][value];
      const top = topLeft + (topRight - topLeft) * xWeight;
      const bottom = bottomLeft + (bottomRight - bottomLeft) * xWeight;
      equalized[y * INPUT_SIZE + x] = Math.round(
        top + (bottom - top) * yWeight,
      );
    }
  }
  return equalized;
}

function makeAutoencoderTensor(equalized: Uint8Array): ort.Tensor {
  const sourceCanvas = new OffscreenCanvas(INPUT_SIZE, INPUT_SIZE);
  const sourceContext = sourceCanvas.getContext("2d", {
    willReadFrequently: true,
  });
  if (!sourceContext) {
    throw new Error("Could not resize the face crop for the autoencoder.");
  }
  const sourceImage = sourceContext.createImageData(INPUT_SIZE, INPUT_SIZE);
  for (let pixel = 0; pixel < equalized.length; pixel += 1) {
    const offset = pixel * 4;
    const value = equalized[pixel];
    sourceImage.data[offset] = value;
    sourceImage.data[offset + 1] = value;
    sourceImage.data[offset + 2] = value;
    sourceImage.data[offset + 3] = 255;
  }
  sourceContext.putImageData(sourceImage, 0, 0);

  const smallCanvas = new OffscreenCanvas(
    AUTOENCODER_INPUT_SIZE,
    AUTOENCODER_INPUT_SIZE,
  );
  const smallContext = smallCanvas.getContext("2d", {
    willReadFrequently: true,
  });
  if (!smallContext) {
    throw new Error("Could not create the autoencoder input.");
  }
  smallContext.drawImage(
    sourceCanvas,
    0,
    0,
    AUTOENCODER_INPUT_SIZE,
    AUTOENCODER_INPUT_SIZE,
  );
  const smallImage = smallContext.getImageData(
    0,
    0,
    AUTOENCODER_INPUT_SIZE,
    AUTOENCODER_INPUT_SIZE,
  );
  const tensorData = new Float32Array(
    AUTOENCODER_INPUT_SIZE * AUTOENCODER_INPUT_SIZE,
  );
  for (let pixel = 0; pixel < tensorData.length; pixel += 1) {
    tensorData[pixel] = smallImage.data[pixel * 4] / 255;
  }
  return new ort.Tensor("float32", tensorData, [
    1,
    1,
    AUTOENCODER_INPUT_SIZE,
    AUTOENCODER_INPUT_SIZE,
  ]);
}

function makeInputTensors(
  bitmap: ImageBitmap,
  facePolygon: FacePolygonPoint[],
): { drowsiness: ort.Tensor; autoencoder: ort.Tensor | null } {
  const canvas = new OffscreenCanvas(INPUT_SIZE, INPUT_SIZE);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    bitmap.close();
    throw new Error("Could not prepare a local face crop.");
  }

  context.fillStyle = "#fff";
  context.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  if (facePolygon.length >= 3) {
    context.save();
    context.beginPath();
    context.moveTo(facePolygon[0].x, facePolygon[0].y);
    for (const point of facePolygon.slice(1)) {
      context.lineTo(point.x, point.y);
    }
    context.closePath();
    context.clip();
  }
  context.drawImage(bitmap, 0, 0, INPUT_SIZE, INPUT_SIZE);
  if (facePolygon.length >= 3) context.restore();
  bitmap.close();

  const image = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE);
  const gray = new Uint8Array(INPUT_SIZE * INPUT_SIZE);
  for (let pixel = 0; pixel < gray.length; pixel += 1) {
    const offset = pixel * 4;
    gray[pixel] = Math.round(
      image.data[offset] * 0.299 +
        image.data[offset + 1] * 0.587 +
        image.data[offset + 2] * 0.114,
    );
  }

  const equalized = clahe(gray);
  const tensorData = new Float32Array(3 * equalized.length);
  for (let pixel = 0; pixel < equalized.length; pixel += 1) {
    const value = equalized[pixel] / 255;
    tensorData[pixel] = value;
    tensorData[equalized.length + pixel] = value;
    tensorData[equalized.length * 2 + pixel] = value;
  }
  return {
    drowsiness: new ort.Tensor("float32", tensorData, [
      1,
      3,
      INPUT_SIZE,
      INPUT_SIZE,
    ]),
    autoencoder:
      autoencoderStatus === "ready" && autoencoderSession
        ? makeAutoencoderTensor(gray)
        : null,
  };
}

async function handleRequest(request: WorkerRequest): Promise<void> {
  try {
    if (request.type === "initialize") {
      await getSession();
      self.postMessage({ type: "ready" } satisfies WorkerResponse);
      void initializeAutoencoder();
      return;
    }

    const session = await getSession();
    const inputTensors = makeInputTensors(request.bitmap, request.facePolygon);
    const regressionName = session.outputNames[2];
    if (!regressionName) {
      throw new Error("The model does not expose its score output.");
    }
    const results = await session.run({
      [session.inputNames[0]]:
        inputTensors.drowsiness,
    });
    const regression = results[regressionName];
    if (!regression || !("data" in regression)) {
      throw new Error("The model returned an invalid score output.");
    }
    const score = Number(regression.data[0]);
    if (!Number.isFinite(score)) {
      throw new Error("The model returned a non-numeric score.");
    }
    let reconstructionError: number | undefined;
    if (
      autoencoderStatus === "ready" &&
      autoencoderSession &&
      autoencoderThreshold !== null &&
      inputTensors.autoencoder
    ) {
      try {
        const autoencoderResults = await autoencoderSession.run({
          [autoencoderSession.inputNames[0]]: inputTensors.autoencoder,
        });
        const reconstruction = autoencoderResults[
          autoencoderSession.outputNames[0]
        ];
        if (
          !reconstruction ||
          !("data" in reconstruction) ||
          reconstruction.data.length !== inputTensors.autoencoder.data.length
        ) {
          throw new Error("The autoencoder returned an invalid reconstruction.");
        }
        let totalSquaredError = 0;
        for (let pixel = 0; pixel < reconstruction.data.length; pixel += 1) {
          const difference =
            Number(inputTensors.autoencoder.data[pixel]) -
            Number(reconstruction.data[pixel]);
          totalSquaredError += difference * difference;
        }
        reconstructionError =
          totalSquaredError / reconstruction.data.length;
      } catch (error) {
        autoencoderStatus = "error";
        autoencoderSession = null;
        self.postMessage({
          type: "autoencoder-status",
          status: "error",
          message: describeError(error),
        } satisfies WorkerResponse);
      }
    }
    self.postMessage({
      type: "result",
      score: Math.max(0, Math.min(1, score)),
      ...(reconstructionError === undefined ? {} : { reconstructionError }),
    } satisfies WorkerResponse);
  } catch (error) {
    if (request.type === "infer") request.bitmap.close();
    self.postMessage({
      type: "error",
      message: describeError(error),
    } satisfies WorkerResponse);
  }
}

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  void handleRequest(event.data);
});
