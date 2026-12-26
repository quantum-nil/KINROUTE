# KINROUTE

**Enterprise & Peer-to-Peer Carpooling Platform** engineered as a production-oriented modular monolith featuring IRCTC-style dynamic segment seat reservations, spatial driver discovery, double-entry financial accounting, real-time Socket.IO events, and an accountable Human-in-the-Loop AI Operations Agent.

> **Repository:** https://github.com/quantum-nil/KINROUTE  
> **License:** MIT — Copyright (c) 2026 Nilavra Nag

---

## Table of Contents

- [Defined System Architecture](#defined-system-architecture)
- [Core Architectural Principles & Invariants](#core-architectural-principles--invariants)
- [Monorepo Structure](#monorepo-structure)
- [Implemented Core Algorithms & Formulas](#implemented-core-algorithms--formulas)
- [Domain Model & State Machines](#domain-model--state-machines)
- [Marketplace Dispatch Benchmark](#marketplace-dispatch-benchmark)
- [API Endpoint Reference](#api-endpoint-reference)
- [Frontend Application & Role Dashboards](#frontend-application--role-dashboards)
- [Quick Start (Reproducible Local Setup)](#quick-start-reproducible-local-setup)
- [External Dependencies & Roadmap](#external-dependencies--roadmap)
- [Testing & CI/CD](#testing--cicd)

---

## Defined System Architecture

KINROUTE follows a **Modular Monolith** architecture with strict separation between **transactional truth** (PostgreSQL + PostGIS), **ephemeral state & background coordination** (Redis + BullMQ), and **advisory real-time updates** (Socket.IO).

```text
+-------------------------------------------------------------------------+
|                   apps/web — Next.js 15 (App Router)                    |
|   Landing (/) · Auth (/auth) · Passenger (/passenger) · Driver (/driver)|
|   Enterprise Org (/org) · Admin & HITL AI Ops (/admin)                  |
+-------------------+---------------------------------+-------------------+
                    | HTTPS REST (JWT + Zod)          | Socket.IO (/realtime)
                    v                                 v
+-------------------------------------------------------------------------+
|              apps/api — NestJS Modular Monolith (Express)               |
|                                                                         |
|  Global Pipeline: CORS · Cookie Parser · Rate Limiting (100 req/60s)    |
|                   ZodValidationPipe · JwtAuthGuard · RolesGuard         |
|                   AllExceptionsFilter                                   |
|                                                                         |
|  +-----------------------+  +-----------------------+  +--------------+ |
|  | Auth & RBAC           |  | Fleet & GPS           |  | Health       | |
|  | JWT + Refresh Rotate  |  | Vehicles, Approval    |  | DB + Redis   | |
|  | Password Reset Flow   |  | Kalman GPS Smoother   |  | Providers    | |
|  +-----------------------+  +-----------------------+  +--------------+ |
|  +-----------------------+  +-----------------------+  +--------------+ |
|  | Rides & Stops         |  | Bookings & Seat Holds |  | Matching     | |
|  | IRCTC Segment Search  |  | FOR UPDATE Locking    |  | BBox/Havers. | |
|  | Ride Lifecycle FSM    |  | Idempotent Checkout   |  | Weighted ETA | |
|  | Live Availability     |  | Cancel & Refund Flow  |  | Hungarian    | |
|  +-----------------------+  +-----------------------+  +--------------+ |
|  +-----------------------+  +-----------------------+  +--------------+ |
|  | Pricing & CO2         |  | Payments & Ledger     |  | Realtime     | |
|  | Base Fare + Cap Surge |  | Wallets & Sandbox Pay |  | JWT Socket   | |
|  | Repositioning Score   |  | Double-Entry Entries  |  | Room Pub/Sub | |
|  | Sustainability Est.   |  | Admin Reconciliation  |  | Advisory Ev. | |
|  +-----------------------+  +-----------------------+  +--------------+ |
|  +-----------------------+  +-----------------------+                   |
|  | Enterprise Orgs       |  | AI Ops Agent (HITL)   |                   |
|  | Corp Pools & Members  |  | Anomaly Scan + Audit  |                   |
|  +-----------------------+  +-----------------------+                   |
+-------------------+---------------------------------+-------------------+
                    | Prisma ORM                      | ioredis
                    v                                 v
+---------------------------------------+   +-----------------------------+
| PostgreSQL 16 + PostGIS 3.4           |   | Redis 7                     |
| - Single Source of Truth              |   | - Ephemeral Driver Loc      |
| - Row-level FOR UPDATE locking        |   | - Rate Limiting / Cache     |
| - Optional GiST (R-tree) geo indexes  |   | - Socket.IO / BullMQ ready  |
| - Immutable double-entry ledger       |   +-----------------------------+
| - Transactional outbox & audit logs   |
+---------------------------------------+

Shared Library: packages/shared (@kinroute/shared) — Pure TS algorithms, enums, Zod schemas
Simulation Lab: ml/simulation/simulator.py         — Discrete-event dispatch policy benchmark
```

---

## Core Architectural Principles & Invariants

1. **PostgreSQL is the single source of truth** for rides, stops, seat holds, bookings, segment occupancy, payments, double-entry ledger entries, and audit logs.
2. **Redis is strictly ephemeral** — a Redis restart must never lose confirmed bookings, seat holds, or payment records.
3. **WebSockets are advisory** — clients recover authoritative state via REST APIs after disconnects or retries.
4. **No slow external HTTP calls inside DB row-lock transactions** — external routing or payment calls must happen outside `SELECT ... FOR UPDATE` locks.
5. **Transactional Outbox** — domain events (`HoldCreated`, `BookingConfirmed`, `BookingCancelled`, `RideStatusChanged:*`) are written inside the same database transaction as state mutations.
6. **Accountable AI Operations (HITL)** — the AI Ops Agent scans real metrics, attaches structured evidence and recommendations, and requires explicit Admin approval logged in `audit_logs`. It never autonomously overrides payments, eligibility, or bookings.

---

## Monorepo Structure

```text
KINROUTE/
├── .github/workflows/ci.yml      # GitHub Actions CI (PostGIS + Redis + build + test)
├── docker-compose.yml            # Local dev: PostGIS 16 + Redis 7
├── docker-compose.production.yml # Production stack: PostGIS, Redis, API, Web
├── .env.example                  # Environment & pluggable provider template
├── package.json                  # npm workspaces root
├── tsconfig.base.json            # Shared strict TypeScript configuration
├── packages/
│   └── shared/                   # @kinroute/shared (zero-dependency algorithms, enums, Zod)
│       └── src/
│           ├── enums.ts
│           ├── schemas.ts
│           ├── algorithms/
│           │   ├── haversine.ts
│           │   ├── segment-availability.ts
│           │   ├── matching-score.ts
│           │   ├── fare.ts
│           │   ├── gps-filter.ts
│           │   └── sustainability.ts
│           └── __tests__/algorithms.test.ts
├── apps/
│   ├── api/                      # @kinroute/api (NestJS Modular Monolith + Prisma)
│   │   ├── Dockerfile
│   │   ├── prisma/
│   │   │   ├── schema.prisma     # 20+ relational models
│   │   │   └── sql/postgis_indexes.sql # GiST (R-tree) spatial index & trigger
│   │   └── src/
│   │       ├── common/           # Guards, decorators, Zod pipe, crypto, exception filter
│   │       ├── infrastructure/   # PrismaService (FOR UPDATE helper), RedisService
│   │       ├── health/ auth/ fleet/ rides/ bookings/
│   │       ├── matching/ pricing/ payments/ realtime/
│   │       └── organizations/ ai-ops/ admin/
│   └── web/                      # @kinroute/web (Next.js 15 + React 19 + Tailwind)
│       ├── Dockerfile
│       └── src/
│           ├── lib/api.ts        # Typed fetch client + session helper
│           ├── components/Navbar.tsx
│           └── app/              # /, /auth, /passenger, /driver, /org, /admin
└── ml/
    └── simulation/simulator.py   # Discrete-event marketplace dispatch benchmark
```

---

## Implemented Core Algorithms & Formulas

| Domain | Module | Formula / Method |
|---|---|---|
| **IRCTC Segment Availability** | `segment-availability.ts` | Per segment `i` in `[p, d)`: `Free_i = C_i − Confirmed_i − ActiveHeld_i`; `Available = min(Free_i)` |
| **Detour Feasibility** | `segment-availability.ts` | Accepts pickup/drop-off insertion only if extra distance and ratio stay within configured limits |
| **Spatial Pre-Filter** | `haversine.ts` | `a = sin²(Δφ/2) + cos(φ₁)cos(φ₂)sin²(Δλ/2)`, `d = 2R·arcsin(√a)` + bounding box |
| **Weighted Driver Ranking** | `matching-score.ts` | `S(d, r) = w₁E + w₂D + w₃Q + w₄C` (all metrics normalized to `[0, 1]`, higher is better) |
| **Batch Bipartite Matching** | `matching-score.ts` | Exact **Hungarian (Kuhn-Munkres)** minimum-cost assignment |
| **Base Fare Calculation** | `fare.ts` | `F = (B + r_d·D + r_t·T) · surge + P + T_toll − C` (base fare strictly separated from surge) |
| **Constrained Surge Pricing** | `fare.ts` | `ρ = requests / max(1, available_drivers)` with hard cap + exponential smoothing |
| **Driver Repositioning** | `fare.ts` | `R_z = αD_z − βS_z − γE_z` |
| **GPS Quality & Smoothing** | `gps-filter.ts` | Sequence/timestamp monotonicity, jump rejection (`>180 km/h`), 1D/2D **Kalman filter** |
| **Fuel & CO₂ Savings** | `sustainability.ts` | Shared vs. single-occupancy petrol baseline (`2.31 kg CO₂/L` modeled estimate) |

---

## Domain Model & State Machines

### Relational Schema (`apps/api/prisma/schema.prisma`)
- **Identity & Enterprise:** `users`, `refresh_tokens`, `password_reset_tokens`, `organizations`, `organization_members`
- **Fleet & Location:** `driver_profiles`, `vehicles`, `driver_locations` (PostGIS `GiST` ready)
- **Rides & IRCTC Inventory:** `rides`, `ride_stops`, `ride_assignments`, `seat_holds`, `bookings`, `segment_reservations`
- **Payments & Accounting:** `payments`, `wallet_accounts`, `ledger_entries` (immutable double-entry: `sum(DEBIT) == sum(CREDIT)`)
- **Operations & Trust:** `outbox_events`, `notifications`, `ratings`, `audit_logs`, `ai_ops_alerts`

### Lifecycle State Machines
- **Ride:** `SCHEDULED` / `REQUESTED` → `SEARCHING` → `DRIVER_ASSIGNED` → `DRIVER_ARRIVING` → `IN_PROGRESS` → `COMPLETED` (plus `CANCELLED`, `FAILED_ASSIGNMENT`)
- **Seat Hold:** `ACTIVE` → `CONVERTED` | `EXPIRED` | `CANCELLED`
- **Booking:** `PENDING_PAYMENT` → `CONFIRMED` → `COMPLETED` | `CANCELLED`
- **Payment:** `CREATED` → `PENDING` → `SUCCEEDED` | `FAILED` | `CANCELLED` → `REFUND_PENDING` → `REFUNDED`

---

## Marketplace Dispatch Benchmark

Run `python ml/simulation/simulator.py` (5-seed average across synthetic urban traffic, river/grid detours, and heterogeneous driver reliability):

| Policy | Assignment % | Mean Pickup ETA | P90 Pickup ETA | Mean Empty km | Total Empty km |
|---|---:|---:|---:|---:|---:|
| `haversine_nearest` | 100.0% | 13.00 min | 27.06 min | 3.96 km | 138.66 km |
| `weighted_eta` | 100.0% | 12.51 min | 24.56 min | 3.91 km | 136.84 km |
| `batch_min_cost` | 100.0% | **10.13 min** | **18.40 min** | **3.24 km** | **113.50 km** |

---

## API Endpoint Reference (`/api/v1`)

| Module | Endpoints |
|---|---|
| **Health** | `GET /health` |
| **Auth** | `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/password-reset/request`, `POST /auth/password-reset/confirm`, `GET /auth/me` |
| **Fleet** | `GET /fleet/profile`, `POST /fleet/vehicles`, `GET /fleet/vehicles`, `PATCH /fleet/online`, `POST /fleet/location`, `PATCH /fleet/drivers/:id/approval` |
| **Rides** | `GET /rides/search`, `GET /rides/:rideId/availability`, `POST /rides`, `GET /rides/driver/me`, `PATCH /rides/:rideId/status` |
| **Bookings & Holds** | `POST /bookings/holds`, `GET /bookings/holds/:holdId`, `POST /bookings/holds/:holdId/checkout`, `POST /bookings/:bookingId/cancel`, `GET /bookings/me`, `GET /bookings/:bookingId` |
| **Matching** | `POST /matching/candidates`, `POST /matching/batch-assign` |
| **Pricing** | `GET /pricing/estimate` |
| **Payments & Ledger** | `GET /payments/wallet`, `POST /payments/wallet/topup`, `GET /payments/reconciliation` |
| **Organizations** | `GET /organizations/me`, `POST /organizations/members` |
| **AI Ops (HITL)** | `GET /ai-ops/alerts`, `POST /ai-ops/scan`, `PATCH /ai-ops/alerts/:alertId/decision` |
| **Admin** | `GET /admin/overview`, `GET /admin/drivers`, `GET /admin/audit-logs` |

---

## Frontend Application & Role Dashboards

| Route | Role | Key Workflows |
|---|---|---|
| `/` | Public | Architecture overview, dynamic seat reuse explanation, entry points |
| `/auth` | Public | Register (`PASSENGER`, `DRIVER`, `ORG_ADMIN`), Login, Password Reset |
| `/passenger` | Passenger | IRCTC-style segment search, live 5-min hold countdown, sandbox/wallet checkout, bookings & cancellation |
| `/driver` | Driver | Approval status, vehicle registration, online toggle, multi-stop ride publishing, Kalman GPS fixes, segment occupancy |
| `/org` | Org Admin | Corporate organization overview and member onboarding |
| `/admin` | Admin | KPI overview, driver approval, double-entry ledger reconciliation, AI Ops anomaly scan & HITL decisions, audit logs |

---

## Quick Start (Reproducible Local Setup)

### Prerequisites
- Node.js `>= 20`
- Docker Desktop (for PostgreSQL 16/PostGIS + Redis 7)
- Python `>= 3.10` (for marketplace simulation)

### 1. Clone & Configure Environment
```bash
git clone https://github.com/quantum-nil/KINROUTE.git
cd KINROUTE
cp .env.example .env
```

### 2. Start PostgreSQL (PostGIS) & Redis
```bash
docker compose up -d
```

### 3. Install Dependencies, Generate Prisma & Apply Migrations
```bash
npm install
npm run build:shared
npm run prisma:generate
npm run prisma:migrate

# Optional: enable PostGIS R-tree (GiST) spatial indexes & sync trigger
psql "$DATABASE_URL" -f apps/api/prisma/sql/postgis_indexes.sql
```

### 4. Seed Sample Data (Required Env Passwords)
```bash
export SEED_ADMIN_PASSWORD="your-strong-admin-password"
export SEED_DRIVER_PASSWORD="your-strong-driver-password"
export SEED_PASSENGER_PASSWORD="your-strong-passenger-password"
npm run prisma:seed
```
Seeds one `ADMIN`, one approved `DRIVER` (with vehicle), one `PASSENGER`, and two sample multi-stop rides idempotently.

### 5. Start API & Web App
```bash
# Terminal 1 — API (http://localhost:4000/api/v1)
npm run dev:api

# Terminal 2 — Web (http://localhost:3000)
npm run dev:web
```

Note: `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are strictly required at API startup (there are no fallback secrets). Sandbox wallet top-up and sandbox checkout are automatically blocked when `NODE_ENV=production`.

---

## External Dependencies & Roadmap

The platform runs locally with built-in fallbacks (`haversine_fallback`, `sandbox` payments in non-production, `wallet`, `console` email, `rule_based` AI Ops). External integrations and deferred architecture items are clearly tracked below:

| Capability | Environment Variables | Status |
|---|---|---|
| Live Road Routing & ETA (OSRM / Google Maps) | `MAPS_PROVIDER=google_maps`, `GOOGLE_MAPS_API_KEY`, `OSRM_BASE_URL` | **Roadmap** (currently uses Haversine × detour heuristic) |
| PostGIS Spatial Search (`ST_DWithin` / GiST queries) | `DATABASE_URL` (PostGIS 3.4) | **Roadmap** (SQL index script provided; `MatchingService` currently uses Prisma bounding-box + Haversine) |
| Transactional Outbox Workers (BullMQ relay) | `REDIS_URL` | **Roadmap** (events are written to `outbox_events`; background publisher worker not yet built) |
| Advanced AI Ops (LLM explanations & anomaly ML) | `AI_PROVIDER=gemini`, `GEMINI_API_KEY` | **Roadmap** (currently uses rule-based DB metric scanner + HITL admin approval) |
| Live Payment Gateway (Razorpay / Stripe) | `RAZORPAY_KEY_SECRET`, `STRIPE_SECRET_KEY`, webhook secrets | **Roadmap** (direct checkout refuses to mark external payments paid without server-side verification) |
| Email / SMS / OTP | `SMTP_*` or `TWILIO_*` | Console fallback active |
| Object Storage (KYC Docs) | `STORAGE_PROVIDER=s3`, `S3_*` | Config placeholder |

---

## Testing & CI/CD

```bash
# Build all packages
npm run build

# Run unit tests (shared algorithms + API crypto/validation/hardening)
npm test

# Run real PostgreSQL concurrency test (100 simultaneous requests for 1 seat,
# double-refund prevention, wallet overspend prevention, ledger balance, hold expiry)
# Requires DATABASE_URL pointing to a migrated PostgreSQL database
npm run test:concurrency

# Validate Prisma schema & apply migrations
npm run prisma:validate
npm run prisma:migrate

# Install simulator dependencies (SciPy for exact Hungarian matching) & run benchmark
pip install -r ml/simulation/requirements.txt
npm run sim
```

GitHub Actions (`.github/workflows/ci.yml`) runs against live `postgis/postgis:16-3.4` and `redis:7-alpine` service containers for Prisma generation/validation, migration deployment on an empty database, seeding from env variables, TypeScript checks, full workspace builds, unit tests, and the 100-way PostgreSQL concurrency integration suite.
