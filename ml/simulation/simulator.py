"""
KINROUTE Discrete-Event Marketplace Simulator
---------------------------------------------
Compares dispatch policies on identical synthetic supply/demand scenarios:
  1. haversine_nearest : Straight-line nearest available driver (greedy)
  2. weighted_eta      : Traffic-adjusted road ETA + reliability weighted scoring
  3. batch_min_cost    : Minimum-cost bipartite matching (Hungarian algorithm)

Metrics reported (mean & p90 pickup ETA, assignment rate, empty distance, wait time):
Run:
    python ml/simulation/simulator.py
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass
from typing import List, Tuple

try:
    from scipy.optimize import linear_sum_assignment
    HAS_SCIPY = True
except ImportError:
    HAS_SCIPY = False


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(min(1.0, max(0.0, a))))


@dataclass
class SimDriver:
    id: int
    lat: float
    lng: float
    reliability: float
    speed_kmh: float
    busy: bool = False


@dataclass
class SimRequest:
    id: int
    pickup_lat: float
    pickup_lng: float
    traffic_factor: float


def road_distance_and_eta(driver: SimDriver, req: SimRequest) -> Tuple[float, float]:
    straight = haversine_km(driver.lat, driver.lng, req.pickup_lat, req.pickup_lng)
    # Synthetic detour factor (rivers, one-ways, road grid)
    detour = 1.15 + 0.45 * abs(math.sin((driver.id * 1.7 + req.id * 0.9)))
    road_km = straight * detour
    eta_min = (road_km / max(10.0, driver.speed_kmh)) * 60.0 * req.traffic_factor
    return road_km, eta_min


def percentile(values: List[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    k = (len(s) - 1) * p
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return s[int(k)]
    return s[f] + (s[c] - s[f]) * (k - f)


def generate_scenario(seed: int = 42, n_drivers: int = 40, n_requests: int = 35):
    rng = random.Random(seed)
    center_lat, center_lng = 22.5726, 88.3639  # Kolkata metro center
    drivers = [
        SimDriver(
            id=i,
            lat=center_lat + rng.uniform(-0.08, 0.08),
            lng=center_lng + rng.uniform(-0.08, 0.08),
            reliability=rng.uniform(0.75, 0.99),
            speed_kmh=rng.uniform(18.0, 34.0),
        )
        for i in range(n_drivers)
    ]
    requests = [
        SimRequest(
            id=j,
            pickup_lat=center_lat + rng.uniform(-0.07, 0.07),
            pickup_lng=center_lng + rng.uniform(-0.07, 0.07),
            traffic_factor=rng.uniform(1.0, 1.8),
        )
        for j in range(n_requests)
    ]
    return drivers, requests


def evaluate_policy(policy: str, seed: int = 42) -> dict:
    drivers, requests = generate_scenario(seed=seed)
    etas: List[float] = []
    empty_kms: List[float] = []
    assigned = 0

    if policy == "haversine_nearest":
        used = set()
        for req in requests:
            avail = [d for d in drivers if d.id not in used]
            if not avail:
                break
            best = min(avail, key=lambda d: haversine_km(d.lat, d.lng, req.pickup_lat, req.pickup_lng))
            used.add(best.id)
            rk, eta = road_distance_and_eta(best, req)
            empty_kms.append(rk)
            etas.append(eta)
            assigned += 1

    elif policy == "weighted_eta":
        used = set()
        for req in requests:
            avail = [d for d in drivers if d.id not in used]
            if not avail:
                break
            scored = []
            for d in avail:
                rk, eta = road_distance_and_eta(d, req)
                # Lower cost = better: heavily favor ETA + reliability
                cost = 0.65 * eta + 0.25 * rk - 2.5 * d.reliability
                scored.append((cost, d, rk, eta))
            _, best, rk, eta = min(scored, key=lambda x: x[0])
            used.add(best.id)
            empty_kms.append(rk)
            etas.append(eta)
            assigned += 1

    elif policy == "batch_min_cost":
        cost_matrix = []
        meta = []
        for req in requests:
            row = []
            meta_row = []
            for d in drivers:
                rk, eta = road_distance_and_eta(d, req)
                row.append(0.7 * eta + 0.3 * rk - 2.0 * d.reliability)
                meta_row.append((rk, eta))
            cost_matrix.append(row)
            meta.append(meta_row)

        if HAS_SCIPY:
            row_ind, col_ind = linear_sum_assignment(cost_matrix)
            pairs = list(zip(row_ind, col_ind))
        else:
            # Deterministic greedy global sort fallback when scipy is absent
            flat = []
            for r in range(len(requests)):
                for c in range(len(drivers)):
                    flat.append((cost_matrix[r][c], r, c))
            flat.sort(key=lambda x: x[0])
            ur, uc = set(), set()
            pairs = []
            for _, r, c in flat:
                if r not in ur and c not in uc:
                    ur.add(r)
                    uc.add(c)
                    pairs.append((r, c))

        for r, c in pairs:
            rk, eta = meta[r][c]
            empty_kms.append(rk)
            etas.append(eta)
            assigned += 1

    return {
        "policy": policy,
        "assigned": assigned,
        "total_requests": len(requests),
        "assignment_rate_pct": round((assigned / len(requests)) * 100, 1),
        "mean_pickup_eta_min": round(sum(etas) / len(etas), 2) if etas else 0.0,
        "p90_pickup_eta_min": round(percentile(etas, 0.9), 2) if etas else 0.0,
        "total_empty_km": round(sum(empty_kms), 2),
        "mean_empty_km": round(sum(empty_kms) / len(empty_kms), 2) if empty_kms else 0.0,
    }


def main():
    print("KINROUTE Marketplace Dispatch Policy Benchmark (5 seeds avg)")
    print("-" * 78)
    print(f"{'Policy':<20} {'Assign%':>8} {'MeanETA':>9} {'P90ETA':>8} {'MeanEmptyKm':>12} {'TotEmptyKm':>11}")
    print("-" * 78)
    for policy in ("haversine_nearest", "weighted_eta", "batch_min_cost"):
        runs = [evaluate_policy(policy, seed=s) for s in (11, 22, 33, 44, 55)]
        avg = lambda k: sum(r[k] for r in runs) / len(runs)
        print(
            f"{policy:<20} {avg('assignment_rate_pct'):>7.1f}% "
            f"{avg('mean_pickup_eta_min'):>8.2f}m {avg('p90_pickup_eta_min'):>7.2f}m "
            f"{avg('mean_empty_km'):>11.2f}k {avg('total_empty_km'):>10.2f}k"
        )
    if not HAS_SCIPY:
        print("\nNote: scipy not installed — batch_min_cost used global greedy fallback. Exact Hungarian lives in @kinroute/shared.")


if __name__ == "__main__":
    main()
