export interface MatchingWeights {
  eta: number;         // w1: weight for normalized pickup ETA score
  distance: number;    // w2: weight for normalized road/straight distance score
  suitability: number; // w3: weight for vehicle/eligibility suitability score
  reliability: number; // w4: weight for reliability / low-cancellation score
}

export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  eta: 0.45,
  distance: 0.25,
  suitability: 0.15,
  reliability: 0.15,
};

export interface DriverCandidate {
  driverId: string;
  etaMinutes: number;
  distanceKm: number;
  suitabilityScore: number; // [0, 1] higher is better
  reliabilityScore: number; // [0, 1] higher is better
}

export interface ScoredDriverCandidate extends DriverCandidate {
  normalizedEtaScore: number;
  normalizedDistanceScore: number;
  score: number;
}

/**
 * Weighted Driver-Passenger Matching Formula:
 *   S(d, r) = w1*E + w2*D + w3*Q + w4*C
 *
 * All metrics are normalized to [0, 1] where higher is ALWAYS better.
 * Never add raw minutes, km, and ratings directly.
 */
export function rankDriverCandidates(
  candidates: DriverCandidate[],
  weights: MatchingWeights = DEFAULT_MATCHING_WEIGHTS,
): ScoredDriverCandidate[] {
  if (candidates.length === 0) return [];

  const maxEta = Math.max(1, ...candidates.map((c) => c.etaMinutes));
  const minEta = Math.min(...candidates.map((c) => c.etaMinutes));
  const etaRange = maxEta - minEta;

  const maxDist = Math.max(0.1, ...candidates.map((c) => c.distanceKm));
  const minDist = Math.min(...candidates.map((c) => c.distanceKm));
  const distRange = maxDist - minDist;

  const scored = candidates.map((c) => {
    // Cost inversion: lower ETA / distance => score closer to 1
    const normalizedEtaScore = etaRange > 0 ? 1 - (c.etaMinutes - minEta) / etaRange : 1;
    const normalizedDistanceScore = distRange > 0 ? 1 - (c.distanceKm - minDist) / distRange : 1;
    const q = Math.min(1, Math.max(0, c.suitabilityScore));
    const r = Math.min(1, Math.max(0, c.reliabilityScore));

    const score =
      weights.eta * normalizedEtaScore +
      weights.distance * normalizedDistanceScore +
      weights.suitability * q +
      weights.reliability * r;

    return {
      ...c,
      normalizedEtaScore: Number(normalizedEtaScore.toFixed(4)),
      normalizedDistanceScore: Number(normalizedDistanceScore.toFixed(4)),
      score: Number(score.toFixed(4)),
    };
  });

  return scored.sort((a, b) => b.score - a.score);
}

/**
 * Hungarian algorithm (Kuhn-Munkres) for minimum-cost bipartite matching.
 * Given an n x m cost matrix (rows = requests, cols = drivers), returns
 * optimal [rowIndex, colIndex] assignments minimizing total cost.
 */
export function solveMinCostAssignment(costMatrix: number[][]): Array<[number, number]> {
  const numRows = costMatrix.length;
  if (numRows === 0) return [];
  const numCols = costMatrix[0].length;
  if (numCols === 0) return [];

  const n = Math.max(numRows, numCols);
  const INF = 1e9;

  // Pad to square matrix (1-indexed for clean Kuhn-Munkres loop)
  const a: number[][] = Array.from({ length: n + 1 }, () => Array(n + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= n; j++) {
      a[i][j] = i <= numRows && j <= numCols ? costMatrix[i - 1][j - 1] : INF;
    }
  }

  const u = Array(n + 1).fill(0);
  const v = Array(n + 1).fill(0);
  const p = Array(n + 1).fill(0);
  const way = Array(n + 1).fill(0);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = Array(n + 1).fill(Infinity);
    const used = Array(n + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;

      for (let j = 1; j <= n; j++) {
        if (!used[j]) {
          const cur = a[i0][j] - u[i0] - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
      }

      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assignments: Array<[number, number]> = [];
  for (let j = 1; j <= numCols; j++) {
    const i = p[j];
    if (i >= 1 && i <= numRows && costMatrix[i - 1][j - 1] < INF) {
      assignments.push([i - 1, j - 1]);
    }
  }
  return assignments.sort((x, y) => x[0] - y[0]);
}
