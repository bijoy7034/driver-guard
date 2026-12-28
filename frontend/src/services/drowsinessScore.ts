import type { EcgAnalysis } from "./ecgAnalysis";

export type DrowsinessCueLevel = "low" | "elevated" | "high" | "unavailable";

type DrowsinessSignalScores = {
  visual: number | null;
  ecg: number | null;
  visionModel: number | null;
};

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

export function calculateVisualCueScore(
  visualRulesScore: number,
  perclosPercent: number | null,
): number {
  const visualRulesRisk = 100 - visualRulesScore;
  const perclosRisk =
    perclosPercent === null ? 0 : clampScore(perclosPercent * 5);
  return Math.round(Math.max(visualRulesRisk, perclosRisk));
}

export function calculateEcgCueScore(analysis: EcgAnalysis): number | null {
  if (
    (analysis.status !== "no_change" &&
      analysis.status !== "possible_change") ||
    analysis.rmssdMs === null ||
    analysis.baselineRmssdMs === null ||
    analysis.baselineRmssdMs < 5
  ) {
    return null;
  }

  const rmssdDrop = analysis.baselineRmssdMs - analysis.rmssdMs;
  const fullScaleDrop = Math.max(10, analysis.baselineRmssdMs * 0.25);
  return Math.round(clampScore((rmssdDrop / fullScaleDrop) * 100));
}

export function combineDrowsinessCueScores(
  scores: DrowsinessSignalScores,
): number | null {
  const weightedScores = [
    { score: scores.visual, weight: 0.6 },
    { score: scores.ecg, weight: 0.25 },
    { score: scores.visionModel, weight: 0.15 },
  ].filter(
    (signal): signal is { score: number; weight: number } =>
      signal.score !== null && Number.isFinite(signal.score),
  );
  const availableWeight = weightedScores.reduce(
    (total, signal) => total + signal.weight,
    0,
  );
  if (availableWeight === 0) return null;

  const weightedTotal = weightedScores.reduce(
    (total, signal) => total + clampScore(signal.score) * signal.weight,
    0,
  );
  return Math.round(weightedTotal / availableWeight);
}

export function getDrowsinessCueLevel(
  score: number | null,
): DrowsinessCueLevel {
  if (score === null) return "unavailable";
  if (score < 35) return "low";
  if (score < 65) return "elevated";
  return "high";
}
