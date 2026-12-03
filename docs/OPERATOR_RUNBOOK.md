# AquaSense Operator Runbook

Verified environment setup for the single-utility, three-role (`admin` / `customer` / `technician`) deployment.

## 1. Required secrets & environment

### Backend (`backend/`)

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` or `POSTGRES_URL` | Production | PostgreSQL connection string (Supabase/Render/etc). Locally omit to use SQLite. |
| `DB_SSL` | Optional | `require` (default), `verify`, or `disable` |
| `JWT_SECRET` | Yes | Strong non-placeholder secret |
| `JWT_REFRESH_SECRET` | Recommended | Refresh-token signing secret |
| `CHAPA_SECRET_KEY` | Payments | Chapa initialize/verify |
| `CHAPA_WEBHOOK_SECRET` | Payments | HMAC webhook validation |
| `DB_MIGRATIONS_RUN` | Optional | Set `true` to auto-run TypeORM migrations on boot |
| `DB_SYNC` | Local only | Defaults to sync on SQLite; **never** enable in production |

### Admin dashboard (`admin-dashboard/`)

| Variable | Required | Notes |
|---|---|---|
| `BACKEND_URL` / `NEXT_PUBLIC_API_URL` | Yes | NestJS API base URL |
| Cookie/`httpOnly` JWT | Built-in | Login BFF sets httpOnly cookie; browser calls `/api/proxy/*` |

### Mobile (`mobile-app/`)

Configure API base URL in `lib/core/constants.dart` for the target environment. Offline cache uses SharedPreferences; queued mutations replay with `Idempotency-Key`.

## 2. Database migrations

Migrations live in `backend/src/database/migrations/` (`1710000001000` … `1710000014000`).

```bash
cd backend
npm install
# Show pending/applied
npm run migration:show
# Apply
npm run migration:run
```

Phase 3 additions:

- `012` Water distribution (sources, reservoirs, pumps, pipelines, leaks)
- `013` NRW reports
- `014` Inventory items & transactions

## 3. Local development

```bash
# Backend (SQLite by default)
cd backend && npm run start:dev

# Admin
cd admin-dashboard && npm run dev

# Optional demo seed (SQLite / confirmed Postgres only)
cd backend && npm run seed
# For Postgres: SEED_CONFIRM=yes npm run seed
```

Demo logins after seed: `admin2@gmail.com` / `admin123`.

## 4. CI verification

`.github/workflows/deploy.yml` runs on PR/push:

1. Backend typecheck + `migration:show` + `npm test` + build
2. Admin `tsc --noEmit` + Next.js build
3. Flutter `analyze` + `test`
4. Production deploy jobs run only on `main` push / manual dispatch after verify jobs succeed

## 5. Operational checklists

- **Meter request flow**: Customer requests meter → Admin assigns meter + technician → Technician sets GPS, activates, completes → Customer approves (`awaiting_customer`).
- **Distribution GIS**: Assets with coordinates/path render on `/gis` with layer toggles.
- **NRW**: Run `/nrw` water balance monthly; zone breakdown feeds hotspots.
- **Inventory**: Issue parts via `issue_ticket` / `issue_pump`; watch low-stock banner.
- **Exports**: `/reports` downloads CSV / XLSX / PDF for financial, NRW, consumption, water quality, technician SLA.

## 6. Roles reminder

Only three roles are in scope for Phases 1–3. Multi-tenant hierarchy (Federal → Woreda) remains deferred post-acceptance.
