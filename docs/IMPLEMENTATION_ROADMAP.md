# AquaSense — Phased Implementation Roadmap

> **Governing Constraint**: All phases below implement **ONE utility area only** with strictly **three roles (`Admin`, `Customer`, `Technician`)**. Administrative hierarchy (`Federal`, `Region`, `Zone`, `Woreda`, `Utility Center` entities/screens/permissions) is deliberately excluded from Phases 1–3 and remains cleanly deferred post-acceptance.

---

## Phase 0: System Assessment & Architecture Blueprint (Complete)
- [x] Full codebase & infrastructure inspection (`backend/`, `admin-dashboard/`, `mobile-app/`, CI/deploy configs).
- [x] Deliverables:
  - [docs/SYSTEM_AUDIT.md](file:///c:/Users/HP/Documents/water/final-year-project/docs/SYSTEM_AUDIT.md)
  - [docs/GAP_ANALYSIS.md](file:///c:/Users/HP/Documents/water/final-year-project/docs/GAP_ANALYSIS.md)
  - [docs/DATABASE_DESIGN.md](file:///c:/Users/HP/Documents/water/final-year-project/docs/DATABASE_DESIGN.md)
  - [docs/UPDATED_SRS.md](file:///c:/Users/HP/Documents/water/final-year-project/docs/UPDATED_SRS.md)
  - [docs/IMPLEMENTATION_ROADMAP.md](file:///c:/Users/HP/Documents/water/final-year-project/docs/IMPLEMENTATION_ROADMAP.md)

---

## Phase 1: Critical Corrections & Production Foundations (Complete — Security, Integrity & Core Domain)

### 1.1 Secrets Cleanup & TypeORM Migrations Infrastructure
- [x] Remove hardcoded Supabase DB password and fallback `JWT_SECRET` from `backend/src/config/env.ts`, `backend/api/index.js`, `backend/scripts/migrate-db.mjs`, and `render.yaml`.
- [x] Configure TypeORM CLI migrations (`backend/src/database/migrations/1710000001000..1710000007000`, `synchronize: false`) compatible with SQLite & PostgreSQL.
- [x] Add composite indexes (`(meterId, timestamp)`, `(deviceId, timestamp)`, `(customerId, billingPeriod)` unique, etc.).

### 1.2 RBAC, Auth & Cookie Hardening
- [x] Enforce `@Roles('customer')` on all `/api/mobile/*` customer endpoints.
- [x] Update `JwtStrategy.validate()` to re-check live DB `accountStatus` for **Technicians** as well as Customers and enforce session validity.
- [x] Mark `passwordHash` `{ select: false }` and strip sensitive fields across all customer/technician endpoints.
- [x] Implement `refresh_sessions` rotation + logout/suspension revocation, auth rate limiting (`AuthRateLimitGuard`), lockout counters, and real `forgot-password` / `reset-password` token flow.
- [x] Eliminate `httpOnly: false` admin JWT cookies (`admin-dashboard/app/api/auth/login/route.ts`) using Next.js server-side BFF proxy (`/api/proxy/[...path]`) and `client-api.ts`.
- [x] Remove dead `role_select_screen.dart` and stop `mobile-app/lib/core/constants.dart` from overwriting local dev URLs unexpectedly.

### 1.3 Real IoT Telemetry & Valve Command Lifecycle
- [x] Add `device_credentials` (per-device key rotation/revocation).
- [x] Expand `ReadingDto` to validate `deviceTimestamp`, `sequenceNumber`, and optional multi-parameter water quality metrics.
- [x] Replace immediate `status: 'confirmed'` in `DevicesService.setValve()` with asynchronous state machine (`pending` -> `dispatched` -> `acknowledged` / `failed` / `timed_out`) + ESP32 polling & ack endpoints (`meter-simulator.mjs` updated).
- [x] Fix `device-detail-client.tsx` & `GET /api/admin/devices/:id` field mismatches (`flowRateLpm`, `totalUsageLiters`, `latestReading`, `monthlyUsageLiters`, `simNumber`, `firmwareVersion`).

### 1.4 Tariff Management & Automated Idempotent Billing
- [x] Implement `tariffs` + progressive `tariff_blocks` (`residential`, `commercial`, `industrial`, `institutional`) + fixed monthly fees + effective dates + version archival.
- [x] Replace dead `BillingService.generateFromCumulativeReadings()` with scheduled `BillingSchedulerService` monthly billing engine protected by `(customerId, billingPeriod)` unique constraint, supporting estimated bills, `bill_adjustments`, `bill_disputes`, meter replacement rollover, overdue transition, and consistent rate unit labels (`/100L`) across Next.js & Flutter.
- [x] Fix `customer-detail-client.tsx` summary payload (`recentBills`, `openTickets`, `recentAlerts`), `alerts` customer attribution/escalation, `tickets-client.tsx` `awaiting_customer` count chip, and dead `admin-api.ts` customer action helpers.

### 1.5 Chapa Payment Verification & Reconciliation
- [x] Implement `pending -> processing -> verified/paid -> failed/cancelled/expired/refunded/disputed` lifecycle.
- [x] Integrate Chapa Initialize + Verify API (`ChapaGatewayService`), HMAC-SHA256 webhook signature validation, `payment_webhook_events` deduplication, atomic payment-to-bill settlement, and reconciliation summary.

### 1.6 Water Quality Safety Correction, Audit Automation & Backend Tests
- [x] Remove unsafe turbidity-only `'Safe'` verdict in `AppService`; introduce configurable `water_quality_thresholds` (`WaterQualityService`, `WaterQualityController`).
- [x] Wire automatic `AuditLog` recording across auth, billing/tariffs, payments, valve commands, device activation, tickets, alerts, and customer/technician admin edits.
- [x] Add automated integration & authorization test suites across `backend/test/*.test.ts` (`auth-security`, `database-migrations`, `iot-valve`, `tariffs-billing`, `payments-chapa`, `water-quality-audit`, `existing-bugs-authz`).

**Phase 1 Exit Criteria**: Met against the backend integration suite & Next.js build checks (`backend/test` running in-memory repositories + Postgres/SQLite migration DDL assertions; `better-sqlite3` native binary and Flutter CLI require local native toolchain outside Windows sandbox).

---

## Phase 2: Operational Improvements (GIS, Anomaly Detection, Lifecycle & Offline Mobile)

### 2.1 Interactive GIS Map (`admin-dashboard`) — Complete
- [x] Integrate OpenStreetMap + Leaflet (`leaflet-map.tsx` with SSR-safe `next/dynamic` import + offline SVG canvas fallback).
- [x] Build `GET /api/admin/gis/overview` serving meter coordinates, online/offline/warning states, latest telemetry popups, active technician assignments, and unacknowledged alert markers with flat `zone`, `connectivity`, `onlyAlerts`, and `bbox` filters.

### 2.2 Configurable Leak & Consumption Anomaly Detection — Complete
- [x] Replace Flutter-only `usage > avg * 2` and hardcoded `flowRateLpm > 30` with backend `anomaly_rules` engine (`AnomalyService`, `AnomalyController`) evaluating:
  - Rolling baseline daily spikes (tolerant of missing/offline gap days by averaging positive active days only)
  - Continuous flow during configured inactive hours (default `00:00–04:00` UTC)
  - Elevated minimum night flow (`MNF`)
  - Continuous-flow duration thresholds & sudden short-term surges
  - Suspicious negative/backwards counter jumps (`DeviceReading.isSuspicious`, `anomalyFlags`)
- [x] Emit deduplicated alerts labeled **"Possible Leak Detected"** with `detectionReason`, `ruleCode`, `category`, `severity`, linked `customerId` & `deviceId`, Customer + Admin notifications, `POST /api/admin/alerts/:id/escalate`, and `GET /api/mobile/alerts`.

### 2.3 Meter Lifecycle & Maintenance History — Complete
- [x] Implement `meter_lifecycle_events` (`MeterLifecycleEvent`, migration `009`, `inventory` -> `assigned` -> `active` -> `calibrated` / `fault` / `repaired` -> `replaced` -> `decommissioned`) with `GET/POST /api/admin/devices/:id/lifecycle`, `/devices/[id]` timeline & actions UI, customer transfer on replacement, and automatic old-meter final-reading rollover continuity in `BillingService`.

### 2.4 Multi-Parameter Water Quality Expansion — Complete
- [x] Enable pH, electrical conductivity, residual chlorine, and temperature aggregation in `ReadingsService.getQualityTrend()`, `AppService.getMobileHome()`, `meter-simulator.mjs`, admin `/devices/[id]` detail UI, and mobile `_QualityCard` (fixing `_QualityCard` status styling so `Within Monitored Limits` / `Normal...` render green).

### 2.5 Multi-Channel Notifications & Preferences — Complete
- [x] Add `notification_preferences` & `notification_deliveries` retry tracking (Migration `010`).
- [x] Implement provider-agnostic `NotificationDispatcherService` supporting Push, SMS, and Email gateway adapters, `HH:MM` quiet-hours suppression (with urgent water-quality/leak bypass), delivery retry endpoints (`GET/POST /api/admin/notifications/deliveries*`), and `GET/PATCH/PUT /api/notifications/preferences` + `POST /api/notifications/push-token`.

### 2.6 Mobile Offline Cache & Mutation Queue — Complete
- [x] Persist home, daily usage, bills, tickets, and notifications in `OfflineStore` (SharedPreferences JSON, compatible with the Flutter 3.22 toolchain) and show a stale-data banner with the last sync time.
- [x] Queue customer ticket creates and technician ticket/location updates in `MutationQueue` with UUID idempotency keys; replay them on the next successful refresh.
- [x] `IdempotencyService` + migration `011` (`idempotency_keys`) replays the original JSON when the same user repeats `Idempotency-Key` on ticket create, customer decision, and technician transitions.

**Phase 2 Exit Criteria**: Leaflet GIS map renders meters/alerts/technicians interactively, anomaly engine triggers multi-rule alerts & clean ticket escalations, mobile offline read + queued mutation replay verified.

---

## Phase 3: Utility Management Expansion (Distribution, NRW, Inventory & Exports)

### 3.1 Water Distribution Management Module — Complete
- [x] Backend entities + migration `012` (`water_sources`, `water_source_logs`, `reservoirs`, `reservoir_level_logs`, `pumps`, `pump_maintenance_logs`, `distribution_pipelines`, `leak_reports`).
- [x] Admin CRUD APIs under `/api/admin/distribution/*` with volume/level/maintenance logging and reservoir low/overflow status derivation.
- [x] Next.js `/distribution` management UI (sources, reservoirs, pumps, pipelines, leak queue).
- [x] GIS overview now returns live `sources` / `reservoirs` / `pumps` / `pipelines` / `leaks` layers; Leaflet map overlays polylines + asset markers with layer toggles.

### 3.2 Non-Revenue Water (NRW) Analytics Module — Complete
- [x] `nrw_reports` entity + migration `013`; shared IWA formula module (`backend/src/nrw/nrw-formula.ts` ≡ `admin-dashboard/lib/nrw-formula.ts`).
- [x] `POST /api/admin/nrw/calculate` derives System Input (source volume logs), Billed Authorized (bills), configurable Unbilled, Physical (leak×hours) & Apparent losses; optional per-zone breakdown.
- [x] Admin `/nrw` page with live formula preview, NRW% trend chart, zone hotspot bars, and saved report table (`GET /trends`, `/hotspots`, `/preview`).

### 3.3 Inventory & Spare Parts Management — Complete
- [x] `inventory_items` + `inventory_transactions` (migration `014`) with transactional stock updates (`quantityOnHand >= 0` enforced).
- [x] Admin APIs under `/api/admin/inventory/*` supporting restock, `issue_ticket`, `issue_pump`, return, adjustment + low-stock alert payload.
- [x] Next.js `/inventory` catalog, transaction panel, low-stock banner, and recent ledger.

### 3.4 Executive Dashboard & Management Reporting (PDF / Excel / CSV) — Complete
- [x] `GET /api/admin/reports/executive-kpis` + overview KPI strip (collected vs billed, NRW%, leak alerts, meter online %, ticket resolution).
- [x] `GET /api/admin/reports/:type/export?format=csv|xlsx|pdf` for `financial`, `nrw`, `consumption`, `water_quality`, `technician_sla` (`exceljs` + `pdfkit`).
- [x] Admin `/reports` export center with download actions.

### 3.5 Production Hardening & Deployment Verification — Complete
- [x] `.github/workflows/deploy.yml` now runs verify jobs before deploy: backend typecheck + `migration:show` + `npm test` + build; admin `tsc` + Next build; Flutter analyze + test (PR + push).
- [x] Operator environment/migration/CI checklist published in [docs/OPERATOR_RUNBOOK.md](./OPERATOR_RUNBOOK.md); [docs/SRS.md](./SRS.md) points to UPDATED_SRS + runbook.

**Phase 3 Exit Criteria**: Distribution assets + GIS overlays, IWA NRW engine with identical FE/BE formulas, inventory transactions with low-stock alerts, executive KPIs + CSV/XLSX/PDF exports, and CI verify gates are in place for the single-utility three-role product.

---

## External Dependencies & Integrations Required

| Category | Package / Service | Purpose | Phase |
|---|---|---|---|
| Scheduling & Security | `@nestjs/schedule`, `@nestjs/throttler`, `class-transformer` | Monthly billing/overdue/timeout crons, login throttling, DTO serialization | Phase 1 |
| Testing | `jest`, `@nestjs/testing`, `supertest` | Automated unit & API integration tests on SQLite | Phase 1 |
| Payment Gateway | Chapa Secret Key, Webhook Secret (`CHAPA_SECRET_KEY`, `CHAPA_WEBHOOK_SECRET`), optional Telebirr/CBE Birr credentials | Real payment initialization, webhook HMAC verification, transaction verify | Phase 1 |
| GIS Map (Free/OSS) | `leaflet`, `react-leaflet`, OpenStreetMap tile URL (`OSM` or self-hosted tile config) | Zero-license-cost interactive spatial monitoring | Phase 2 |
| Push / SMS / Email | `firebase-admin` (FCM), `nodemailer` (SMTP), SMS provider (e.g., AfroMessage or Twilio credentials) | Real multi-channel notifications & password reset delivery | Phase 2 |
| Mobile Offline Storage | `sqflite` or `hive_flutter` + `connectivity_plus` + `uuid` | Offline cache, outbox queue, idempotency keys in Flutter | Phase 2 |
| Reports & Exports | `exceljs`, `pdfkit` | Server-side Excel & PDF report generation | Phase 3 |
| Infrastructure | Rotated PostgreSQL/Supabase `DATABASE_URL`, strong `JWT_SECRET` & `JWT_REFRESH_SECRET` | Replace credentials currently exposed in repo | Phase 1 |
