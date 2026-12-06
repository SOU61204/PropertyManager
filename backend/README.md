# Unified Property Management System

## Local setup

### Backend

```powershell
cd backend
python -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m alembic upgrade head
python -m uvicorn app.main:app --reload
```

The default local database is SQLite. Set `DATABASE_URL` to a PostgreSQL URL for PostgreSQL development or deployment.

API documentation: `http://localhost:8000/docs`

The backend runs idempotent lifecycle sweeps every minute: confirmed hotel bookings become checked in on their check-in date, active bookings become checked out on their checkout date, and confirmed PG residents become moved in on their occupancy start date. Booking, availability, and resident-list requests also apply due status changes, so the lifecycle catches up if the scheduler was delayed or the service restarted.

Deleting a property permanently removes the property and its associated rooms, room types, guests, bookings, residents, and rent-payment history; this cannot be undone. Legacy archived properties remain hidden from the default list, can be viewed with `include_archived=true`, and can still be restored. New bookings and resident allocations are rejected for those archived properties, while existing booking and resident lifecycle actions remain available.

SQLite migrations enforce booking date overlap with triggers; PostgreSQL uses an exclusion constraint. Booking amounts are stored as decimal values, and resident occupancy end dates are exclusive.

Hotel bookings store one total room amount. The previous advance-payment field has been removed; checkout only updates booking status and does not record or infer a payment.

Resident rent history is generated from the move-in month through the current month. Monthly amounts are snapshotted from the apartment rent setting or the PG resident's room-type rent; unpaid entries become overdue after the configured monthly due day. Paid and waived statuses are persisted, and payment actions remain unavailable until rent is configured.

### Revenue reporting

The authenticated `GET /api/v1/properties/{property_id}/revenue` endpoint reports revenue only for properties owned by the current user. Hotels and PGs accept `year` and `month` query parameters and return a monthly breakdown plus a trend for all 12 months of that year. Apartments accept `year` and return annual totals and a five-year trend. If no period is supplied, the current year and (for monthly reports) month are used.

Generated hotel revenue is the total booking amount for bookings with `checked_out` status, attributed to the checkout month. The booking model does not record payment confirmation separately, so this figure must not be interpreted as verified cash collected. Ideal hotel revenue uses active rooms' nightly prices (`custom_price` takes precedence over the room-type default) times the number of nights in the selected month; any unpriced active room makes the ideal total incomplete.

Generated PG revenue uses each room type's configured monthly rent multiplied by the number of occupants with a `paid` rent record whose occupancy overlaps the selected month; due, overdue, and waived records are excluded. PG ideal revenue multiplies each room type's configured monthly rent by the summed capacity of its active rooms. Historical paid records without room-type attribution use their saved rent amount. Apartment generated revenue includes only rent-payment records marked `paid`, and ideal revenue is the configured monthly rent multiplied by 12. Missing configuration is reported as unavailable rather than treated as zero. Migration `20261206_009` adds nullable room-type snapshots to rent-payment records; old records remain unattributed because their historical room type cannot be determined reliably.

Existing databases must be upgraded before using roomless apartment residents. For a database initialized by an earlier SQLite development version that used `create_all` and has no `alembic_version` table, mark its existing schema at revision `20261204_003` first, then run `python -m alembic upgrade head`.

### Occupant documents

Hotel guest and PG/apartment resident documents are stored outside the database. The database keeps private metadata and generated storage keys; authenticated document endpoints enforce property ownership and stream file contents without returning public URLs. Uploads accept PDF, JPG, JPEG, and PNG, validate extension, MIME type, and file signature, and default to a 10 MiB per-file limit and 10 files per request.

Local development uses `DOCUMENT_STORAGE_BACKEND=local` and `DOCUMENT_STORAGE_DIR=./uploads`. Production can use a private Cloudflare R2 bucket with `DOCUMENT_STORAGE_BACKEND=r2`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME`; optionally set `R2_ENDPOINT_URL`. Keep credentials outside source control and do not enable public bucket access. Run `python -m alembic upgrade head` to apply migration `20261207_010`; this adds document metadata and deletion-audit tables without changing or recreating existing booking, resident, or payment records.

Retention is calculated from occupant lifecycle dates: checked-out guests and moved-out residents receive the configured one-year retention period; cancelled records use the configured shorter period. The owner is notified in-app when the retention deadline is reached, followed by a configurable grace period before deletion. Retention extensions and legal holds are managed from the Occupancy document panel. Storage deletion failures remain queued and are retried by the scheduled retention job. No email delivery service is configured.

`DOCUMENT_BACKUP_RETENTION_DAYS` documents the required finite backup-retention period, but does not purge external database or object-store backups. Configure backup lifecycle policies separately; keep backup copies finite and ensure their retention does not exceed your legal and privacy requirements.

Tests:

```powershell
python -m pytest
```

### Frontend

```powershell
cd frontend
npm install
npm run dev
```
