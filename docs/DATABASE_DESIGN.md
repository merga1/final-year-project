# AquaSense — Database Design & Migration Strategy

## 1. Design Principles & Cross-Database Compatibility

All TypeORM entities and migrations MUST run identically on **SQLite (`better-sqlite3`, local dev/CI)** and **PostgreSQL (Supabase, production)**:

1. **Single Utility Area Scope**: Strictly **no** Federal, Region, Zone, Woreda, or Utility Center hierarchy tables or foreign keys are introduced in Phases 1–3. Flat string tags (`zone`, `operationalZone`) may be kept for map filtering and reporting without isolation logic.
2. **Cross-Driver Column Types**:
   - Use `@Column({ type: 'varchar', length: ... })` instead of PostgreSQL-native `enum` types (validate values in DTOs/domain constants).
   - Use TypeORM `@Column({ type: 'simple-json', nullable: true })` (or `text` JSON) instead of PostgreSQL-only `jsonb`.
   - Use explicit `@Column({ type: 'float' })` / `@Column({ type: 'decimal', precision: 12, scale: 2, transformer: numericTransformer })` so SQLite numbers and PostgreSQL numeric strings map consistently to TypeScript `number`.
   - Use standard `datetime` / `timestamp` patterns handled cleanly by TypeORM across both drivers.
3. **Sensitive Column Protection**: `passwordHash` and `secretHash` columns must set `{ select: false }` and strip sensitive fields before serialization.
4. **No `synchronize: true` in Production**: Replace `DB_SYNC=true` and `scripts/migrate-db.mjs` with deterministic TypeORM migrations under `backend/src/database/migrations/`.

---

## 2. Updates to Existing Entities

### 2.1 `customers` (`Customer`)
- **Existing Fixes**: Add `{ select: false }` on `passwordHash`. Add `@Index()` on `email` (unique) and `zone`.
- **New Columns**:
  - `category` (`varchar`, default `'residential'`): `'residential' | 'commercial' | 'industrial' | 'institutional'` — links customer to Tariff rules and anomaly profiles.
  - `phone` (`varchar`, nullable): fixes broken customer detail expectations and supports SMS alerts.
  - `failedLoginAttempts` (`int`, default `0`), `lockedUntil` (`datetime`, nullable): brute-force protection.

### 2.2 `technicians` (`Technician`)
- **Existing Fixes**: Add `{ select: false }` on `passwordHash`. Validate `accountStatus` (`'active' | 'off_duty' | 'suspended'`) inside `JwtStrategy.validate()` on every request.
- **New Columns**:
  - `skills` (`simple-json`, nullable): e.g. `['meter_install', 'leak_repair', 'pump_maintenance']`.
  - `failedLoginAttempts` (`int`, default `0`), `lockedUntil` (`datetime`, nullable).

### 2.3 `devices` (`Device`)
- **New Columns**:
  - `simNumber` (`varchar`, nullable), `firmwareVersion` (`varchar`, nullable), `hardwareModel` (`varchar`, nullable) — aligns backend entity with admin device detail UI.
  - `operationalZone` (`varchar`, nullable, indexed): flat spatial/operational grouping label.
  - `lifecycleState` (`varchar`, default `'inventory'`): `'inventory' | 'assigned' | 'active' | 'maintenance' | 'replaced' | 'decommissioned'`.
  - `installedAt` (`datetime`, nullable), `lastCalibratedAt` (`datetime`, nullable).
  - `replacedByDeviceId` (`uuid`, nullable): links old device to replacement unit for billing rollover.
  - `lastValveAckAt` (`datetime`, nullable), `lastHeartbeatAt` (`datetime`, nullable).

### 2.4 `device_readings` (`DeviceReading`)
- **Critical Index Fixes**:
  - Composite index `IDX_reading_meter_timestamp` on `(meterId, timestamp DESC)`.
  - Composite index `IDX_reading_device_timestamp` on `(deviceId, timestamp DESC)`.
- **New Columns**:
  - `sequenceNumber` (`int`, nullable): per-device monotonic sequence for replay/deduplication detection.
  - `deviceTimestamp` (`datetime`, nullable): timestamp reported by ESP32 when offline-buffered; `timestamp` remains validated/normalized UTC reading time.
  - `ph` (`float`, nullable), `conductivityUsCm` (`float`, nullable), `residualChlorineMgL` (`float`, nullable), `temperatureC` (`float`, nullable): future-proof water quality sensor schema alongside existing `turbidityNtu`.
  - `isSuspicious` (`boolean`, default `false`), `anomalyFlags` (`simple-json`, nullable).

### 2.5 `valve_commands` (`ValveCommand`)
- **Lifecycle Expansion**: Change immediate `'confirmed'` writes to real state machine:
  - `status` (`varchar`, default `'pending'`): `'pending' | 'dispatched' | 'acknowledged' | 'failed' | 'timed_out' | 'cancelled'`.
  - `requestedById` (`uuid`), `requestedByRole` (`varchar`), `idempotencyKey` (`varchar`, unique, nullable).
  - `dispatchedAt` (`datetime`, nullable), `acknowledgedAt` (`datetime`, nullable), `expiresAt` (`datetime`).
  - `failureReason` (`text`, nullable), `retryCount` (`int`, default `0`).
  - Index on `(deviceId, status, createdAt)`.

### 2.6 `alerts` (`Alert`)
- **Relation & Escalation Fix**:
  - Add nullable FK `customerId` (`uuid`, indexed), `deviceId` (`uuid`, indexed), `sourceType` (`varchar`: `'meter' | 'reservoir' | 'pump' | 'pipeline' | 'water_quality'`).
  - Add `severity` (`varchar`: `'low' | 'medium' | 'high' | 'critical'`), `category` (`varchar`: `'possible_leak' | 'continuous_flow' | 'night_flow' | 'high_usage' | 'water_quality' | 'offline' | 'tamper' | 'infrastructure'`).
  - Add `detectionReason` (`text`), `ruleCode` (`varchar`, nullable), `acknowledgedBy` (`uuid`, nullable), `acknowledgedAt` (`datetime`, nullable), `escalatedTicketId` (`uuid`, nullable).

### 2.7 `bills` (`Bill`)
- **Constraints & Lifecycle Expansion**:
  - **Unique Index** `UQ_bill_customer_period` on `(customerId, billingPeriod)` (or `(customerId, periodStart, periodEnd)`) to prevent duplicate monthly bills.
  - New columns: `tariffId` (`uuid`, nullable), `previousReading` (`float`), `currentReading` (`float`), `netUsageLiters` (`float`), `fixedChargeEtb` (`decimal`), `consumptionChargeEtb` (`decimal`), `adjustmentEtb` (`decimal`, default `0`), `tariffSnapshot` (`simple-json`, nullable).
  - `isEstimated` (`boolean`, default `false`), `estimationReason` (`varchar`, nullable), `replacedMeterRolloverLiters` (`float`, default `0`).
  - `periodStart` (`datetime`), `periodEnd` (`datetime`), `dueDate` (`datetime`), `graceUntil` (`datetime`), `paidAt` (`datetime`, nullable).
  - `status`: `'draft' | 'issued' | 'partially_paid' | 'paid' | 'overdue' | 'disputed' | 'adjusted' | 'void'`.

### 2.8 `payments` (`Payment`)
- **Lifecycle & Gateway Verification**:
  - `status`: `'pending' | 'processing' | 'verified' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded'`.
  - `provider` (`varchar`: `'chapa' | 'telebirr' | 'cbe_birr' | 'manual'`).
  - `txRef` (`varchar`, unique), `gatewayRef` (`varchar`, nullable), `idempotencyKey` (`varchar`, unique, nullable).
  - `expectedAmountEtb` (`decimal`), `paidAmountEtb` (`decimal`, nullable), `currency` (`varchar`, default `'ETB'`).
  - `checkoutUrl` (`text`, nullable), `verifiedAt` (`datetime`, nullable), `expiresAt` (`datetime`, nullable), `refundedAt` (`datetime`, nullable), `failureReason` (`text`, nullable).

---

## 3. New Entities (Grouped by Phase)

### Phase 1: Security, Billing, Payments & Audit

| Table | Key Columns | Purpose |
|---|---|---|
| `refresh_sessions` | `id`, `userId`, `role`, `tokenHash`, `userAgent`, `ipAddress`, `expiresAt`, `revokedAt` | Stateful refresh rotation and instant session revocation when a user is suspended or changes password. |
| `password_reset_tokens` | `id`, `userId`, `role`, `tokenHash`, `expiresAt`, `usedAt` | Real forgot-password flow replacing the static stub. |
| `device_credentials` | `id`, `deviceId` (FK unique/indexed), `keyPrefix`, `secretHash`, `hmacSecretEnc` (nullable), `status` (`active`/`revoked`), `lastUsedAt`, `rotatedAt` | Per-device API key & optional HMAC signing secret, replacing global `DEVICE_API_KEY`. |
| `tariffs` | `id`, `name`, `customerCategory`, `fixedMonthlyChargeEtb`, `effectiveFrom`, `effectiveTo` (nullable), `isActive`, `currency`, `notes` | Historical & active tariff definitions per customer category. |
| `tariff_blocks` | `id`, `tariffId` (FK), `blockOrder`, `minLiters`, `maxLiters` (nullable), `ratePerUnitEtb`, `unitSizeLiters` (default `100` or `1000`) | Progressive block-rate tiers preserved per tariff snapshot. |
| `bill_adjustments` | `id`, `billId` (FK), `type` (`credit`/`debit`/`reconciliation`), `amountEtb`, `reason`, `approvedById`, `createdAt` | Immutable ledger for estimated-bill reconciliation and manual corrections. |
| `bill_disputes` | `id`, `billId` (FK), `customerId` (FK), `reason`, `status` (`open`/`under_review`/`resolved`/`rejected`), `resolutionNotes`, `resolvedById`, `resolvedAt` | Structured customer billing dispute handling. |
| `payment_webhook_events` | `id`, `provider`, `eventId` (unique per provider), `txRef`, `signatureValid`, `rawPayload` (`simple-json`), `processingStatus`, `processedAt` | Guarantees idempotent webhook processing and reconciliation auditability. |
| `water_quality_thresholds` | `id`, `parameter` (`turbidityNtu`/`phMin`/`phMax`/`conductivity`/`residualChlorine`/`temperature`), `warningMin`, `warningMax`, `criticalMin`, `criticalMax`, `isEnabled`, `updatedBy` | Configurable thresholds; avoids hardcoded `'Safe'` claim from turbidity alone. |

### Phase 2: Anomaly Detection, Meter Lifecycle & Notifications

| Table | Key Columns | Purpose |
|---|---|---|
| `anomaly_rules` | `id`, `code`, `name`, `customerCategory` (nullable), `ruleType` (`daily_spike`/`inactive_hours_flow`/`night_consumption`/`continuous_flow_duration`/`sudden_surge`/`suspicious_reading`), `config` (`simple-json`), `severity`, `isEnabled` | Configurable anomaly detection rules & thresholds per category. |
| `meter_lifecycle_events` | `id`, `deviceId` (FK), `eventType` (`installed`/`activated`/`calibrated`/`fault`/`repaired`/`replaced`/`decommissioned`), `ticketId` (nullable), `technicianId` (nullable), `finalReadingLiters`, `newDeviceId` (nullable), `notes`, `occurredAt` | Full cradle-to-grave asset history and billing continuity on replacement. |
| `notification_preferences` | `id`, `userId`, `role`, `inAppEnabled`, `pushEnabled`, `smsEnabled`, `emailEnabled`, `quietHoursStart`, `quietHoursEnd`, `devicePushToken` | Multi-channel opt-in and device token management. |
| `notification_deliveries` | `id`, `notificationId` (FK), `channel` (`in_app`/`push`/`sms`/`email`), `status` (`pending`/`sent`/`failed`), `providerRef`, `attempts`, `lastError`, `sentAt` | Reliable delivery tracking & retry log for SMS/Email/Push adapters. |

### Phase 3: Water Distribution, NRW & Inventory

| Table | Key Columns | Purpose |
|---|---|---|
| `water_sources` | `id`, `name`, `sourceType` (`reservoir_raw`/`borehole`/`treatment_plant`/`spring`/`other`), `operationalZone`, `latitude`, `longitude`, `designCapacityLitersPerDay`, `status` (`operational`/`maintenance`/`offline`) | Water supply source registry. |
| `water_source_logs` | `id`, `sourceId` (FK), `volumeSuppliedLiters`, `periodStart`, `periodEnd`, `entryMode` (`manual`/`telemetry`), `recordedById` | Tracks System Input Volume (supports manual entry when sensors absent). |
| `reservoirs` | `id`, `name`, `operationalZone`, `latitude`, `longitude`, `maxCapacityLiters`, `currentLevelLiters`, `lowThresholdPct`, `overflowThresholdPct`, `status` | Treated water tanks & storage monitoring. |
| `reservoir_level_logs` | `id`, `reservoirId` (FK), `levelLiters`, `percentFull`, `entryMode`, `recordedById`, `recordedAt` | Historical storage levels and low/overflow alert triggers. |
| `pumps` | `id`, `name`, `pumpType`, `sourceId` (nullable), `reservoirId` (nullable), `operationalZone`, `latitude`, `longitude`, `status` (`running`/`standby`/`fault`/`maintenance`), `ratedFlowLpm`, `powerKw`, `lastTelemetryAt` | Pump station asset and runtime state. |
| `pump_maintenance_logs` | `id`, `pumpId` (FK), `ticketId` (nullable), `technicianId` (nullable), `maintenanceType`, `description`, `costEtb`, `performedAt` | Equipment maintenance & failure history. |
| `distribution_pipelines` | `id`, `name`, `code`, `operationalZone`, `material`, `diameterMm`, `lengthMeters`, `pathCoordinates` (`simple-json`: `[[lat,lng],...]`), `status` (`operational`/`leaking`/`isolated`/`maintenance`) | Pipeline segments rendered cleanly as polylines on GIS map. |
| `leak_reports` | `id`, `pipelineId` (nullable), `deviceId` (nullable), `ticketId` (nullable), `operationalZone`, `latitude`, `longitude`, `severity`, `estimatedLossLitersPerHour`, `status` (`reported`/`verified`/`repaired`), `reportedAt`, `repairedAt` | Physical leak location & loss tracking for GIS and NRW water balance. |
| `nrw_reports` | `id`, `periodType` (`monthly`/`yearly`), `periodKey`, `operationalZone` (nullable), `systemInputLiters`, `billedAuthorizedLiters`, `unbilledAuthorizedLiters`, `apparentLossesLiters`, `physicalLossesLiters`, `nrwLiters`, `nrwPercentage`, `calculatedAt`, `notes` | Configurable IWA-aligned Water Balance & NRW snapshots. |
| `inventory_items` | `id`, `sku` (unique), `name`, `category` (`meter`/`valve`/`pipe`/`fitting`/`sensor`/`seal`/`other`), `unit`, `quantityOnHand`, `reorderThreshold`, `unitCostEtb`, `locationBin` | Utility spare parts stock management. |
| `inventory_transactions` | `id`, `itemId` (FK), `transactionType` (`restock`/`issue_ticket`/`issue_pump`/`adjustment`/`return`), `quantityDelta`, `ticketId` (nullable), `pumpMaintenanceId` (nullable), `performedById`, `notes`, `createdAt` | Atomic transactional stock movements (`quantityOnHand >= 0` enforced inside DB transaction). |

---

## 4. Transactional Integrity & Migration Plan

1. **Critical Transactions**:
   - **Payment Verification -> Bill Settlement**: Wrap `payment_webhook_events` insert + `payments` transition to `verified/paid` + `bills` status update inside a single database transaction with optimistic status guard (`WHERE status IN ('pending', 'processing')`) so duplicate webhooks cannot double-apply.
   - **Inventory Issue**: Decrement `inventory_items.quantityOnHand` conditionally (`quantityOnHand >= qty`) inside the same transaction inserting `inventory_transactions`.
   - **Monthly Billing Run**: Process per-customer bill insertion with unique constraint `(customerId, billingPeriod)` catching conflicts idempotently without aborting the entire batch.
2. **Migration Execution Strategy**:
   - Baseline security migration (`1710000001000-InitialBaselineAndSecuritySchema.ts`) safely initializes tables only when absent and adds missing columns without dropping existing records.
   - Index and constraint migration (`1710000002000-IndexesAndDuplicateBillConstraint.ts`) backfills `bills.billingPeriod`, creates `UQ_bills_customer_billing_period` and `IDX_device_readings_meter_ts`, while supporting both SQLite and PostgreSQL.
   - Subsequent incremental migrations (`tariffs_billing_payments`, `anomaly_lifecycle_notifications`, `distribution_nrw_inventory`).
   - Run automated SQLite/Postgres migration checks (`npm run migration:show` / `migration:run` + `npm test`) before deploying to Supabase PostgreSQL.
