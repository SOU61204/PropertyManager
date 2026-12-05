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

Deleting a property archives it instead of removing its rooms and occupancy history. Archived properties are hidden from the default list, can be viewed with `include_archived=true`, and can be restored. New bookings and resident allocations are rejected for archived properties, while existing booking and resident lifecycle actions remain available.

SQLite migrations enforce booking date overlap with triggers; PostgreSQL uses an exclusion constraint. Booking amounts are stored as decimal values, and resident occupancy end dates are exclusive.

Hotel bookings store one total room amount. The previous advance-payment field has been removed; checkout only updates booking status and does not record or infer a payment.

Resident rent history is generated from the move-in month through the current month. Monthly amounts are snapshotted from the apartment rent setting or the PG resident's room-type rent; unpaid entries become overdue after the configured monthly due day. Paid and waived statuses are persisted, and payment actions remain unavailable until rent is configured.

Existing databases must be upgraded before using roomless apartment residents. For a database initialized by an earlier SQLite development version that used `create_all` and has no `alembic_version` table, mark its existing schema at revision `20261204_003` first, then run `python -m alembic upgrade head`.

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
