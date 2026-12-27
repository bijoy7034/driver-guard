export type EcgSample = {
  value: number;
  leadsOff: boolean;
  index: number;
};

export type EcgAnalysis = {
  heartRateBpm: number | null;
  meanRrMs: number | null;
  rmssdMs: number | null;
  baselineRmssdMs: number | null;
  status:
    | "disconnected"
    | "warming_up"
    | "insufficient_signal"
    | "no_change"
    | "checking_change"
    | "possible_change";
};

export const ECG_SAMPLE_RATE = 250;
export const ECG_ANALYSIS_WINDOW_SAMPLES = ECG_SAMPLE_RATE * 60;
export const ECG_BASELINE_SAMPLES = ECG_SAMPLE_RATE * 30;
export const ECG_COMPARISON_SAMPLES = ECG_SAMPLE_RATE * 30;

type RrInterval = {
  milliseconds: number;
  beatIndex: number;
};

type AnalysisResult = {
  analysis: EcgAnalysis;
  baselineCandidate: number | null;
};

const EMPTY_ANALYSIS: EcgAnalysis = {
  heartRateBpm: null,
  meanRrMs: null,
  rmssdMs: null,
  baselineRmssdMs: null,
  status: "disconnected",
};

function rmssd(intervals: readonly RrInterval[]): number | null {
  if (intervals.length < 3) return null;
  let squaredDifferenceTotal = 0;
  for (let index = 1; index < intervals.length; index += 1) {
    const difference =
      intervals[index].milliseconds - intervals[index - 1].milliseconds;
    squaredDifferenceTotal += difference * difference;
  }
  return Math.sqrt(squaredDifferenceTotal / (intervals.length - 1));
}

function findRrIntervals(samples: readonly EcgSample[]): RrInterval[] {
  if (samples.length < ECG_SAMPLE_RATE * 3) return [];

  const alpha = 1 - Math.exp(-1 / (ECG_SAMPLE_RATE * 0.6));
  const filtered = new Float64Array(samples.length);
  const amplitudes = new Float64Array(samples.length);
  let baseline = samples[0].value;

  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index].value;
    baseline += alpha * (value - baseline);
    filtered[index] = value - baseline;
    amplitudes[index] = Math.abs(filtered[index]);
  }

  const sortedAmplitudes = Array.from(amplitudes).sort((a, b) => a - b);
  const medianAmplitude = sortedAmplitudes[Math.floor(sortedAmplitudes.length / 2)];
  const threshold = Math.max(8, medianAmplitude * 4);
  const refractorySamples = Math.round(ECG_SAMPLE_RATE * 0.3);
  const peakIndices: number[] = [];
  let previousPeakIndex = -refractorySamples;

  for (let index = 1; index < samples.length - 1; index += 1) {
    const amplitude = amplitudes[index];
    if (
      amplitude <= threshold ||
      amplitude < amplitudes[index - 1] ||
      amplitude <= amplitudes[index + 1] ||
      index - previousPeakIndex < refractorySamples
    ) {
      continue;
    }

    peakIndices.push(index);
    previousPeakIndex = index;
  }

  const intervals: RrInterval[] = [];
  let previousPeak: number | null = null;
  for (const peakIndex of peakIndices) {
    const sample = samples[peakIndex];
    if (sample.leadsOff) {
      previousPeak = null;
      continue;
    }
    if (previousPeak !== null) {
      const intervalSamples = sample.index - samples[previousPeak].index;
      const milliseconds = (intervalSamples / ECG_SAMPLE_RATE) * 1000;
      const hasLeadOff = samples
        .slice(previousPeak, peakIndex + 1)
        .some((item) => item.leadsOff);
      if (milliseconds >= 300 && milliseconds <= 2000 && !hasLeadOff) {
        intervals.push({ milliseconds, beatIndex: sample.index });
      }
    }
    previousPeak = peakIndex;
  }
  return intervals;
}

export function analyzeEcgSamples(
  samples: readonly EcgSample[],
  connectionStartIndex: number,
  currentIndex: number,
  baselineRmssdMs: number | null,
  leadsOff: boolean | null,
): AnalysisResult {
  if (samples.length === 0) {
    return { analysis: EMPTY_ANALYSIS, baselineCandidate: null };
  }

  const elapsedSamples = currentIndex - connectionStartIndex;
  const intervals = findRrIntervals(samples);
  const baselineIntervals = intervals.filter(
    (interval) =>
      interval.beatIndex >= connectionStartIndex &&
      interval.beatIndex < connectionStartIndex + ECG_BASELINE_SAMPLES,
  );
  const baselineCandidate =
    baselineRmssdMs === null && elapsedSamples >= ECG_BASELINE_SAMPLES
      ? rmssd(baselineIntervals)
      : null;
  const effectiveBaseline = baselineRmssdMs ?? baselineCandidate;
  const comparisonStart = currentIndex - ECG_COMPARISON_SAMPLES;
  const recentIntervals = intervals.filter(
    (interval) => interval.beatIndex > comparisonStart,
  );
  const baselineUnavailable =
    elapsedSamples >= ECG_BASELINE_SAMPLES + ECG_COMPARISON_SAMPLES &&
    (effectiveBaseline === null || effectiveBaseline < 5);

  if (leadsOff === true || recentIntervals.length < 8 || baselineUnavailable) {
    return {
      analysis: {
        ...EMPTY_ANALYSIS,
        baselineRmssdMs: effectiveBaseline,
        status:
          elapsedSamples < ECG_BASELINE_SAMPLES
            ? "warming_up"
            : "insufficient_signal",
      },
      baselineCandidate,
    };
  }

  const meanRrMs =
    recentIntervals.reduce((total, interval) => total + interval.milliseconds, 0) /
    recentIntervals.length;
  const currentRmssd = rmssd(recentIntervals);
  const comparisonReady =
    elapsedSamples >= ECG_BASELINE_SAMPLES + ECG_COMPARISON_SAMPLES &&
    effectiveBaseline !== null &&
    effectiveBaseline >= 5 &&
    currentRmssd !== null;
  const possibleChange =
    comparisonReady &&
    currentRmssd <= effectiveBaseline * 0.75 &&
    effectiveBaseline - currentRmssd >= 10;

  return {
    analysis: {
      heartRateBpm: Math.round(60000 / meanRrMs),
      meanRrMs: Math.round(meanRrMs),
      rmssdMs: currentRmssd === null ? null : Math.round(currentRmssd),
      baselineRmssdMs:
        effectiveBaseline === null ? null : Math.round(effectiveBaseline),
      status: !comparisonReady
        ? "warming_up"
        : possibleChange
          ? "possible_change"
          : "no_change",
    },
    baselineCandidate,
  };
}

