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

### Local occupant documents

The API stores only metadata and relative paths for identity documents. The browser writes the file bytes into the owner's selected local directory through the File System Access API. The backend never receives or serves the document bytes. `GET /api/v1/documents` returns owner-scoped metadata and calculated retention deadlines; `POST /api/v1/properties/{property_id}/documents` registers a local file; `PATCH /api/v1/documents/{document_id}/deleted` records deletion after the browser has removed the file.

Migration `20261208_010` adapts the previous document table without deleting existing metadata. Documents created by the previous server-upload implementation are marked `legacy`; their old files are intentionally left in `backend/uploads` for manual migration.
