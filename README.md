# PropertyManager

A full-stack property management application that helps owners manage multiple **hotels, PGs, and apartments** from a single dashboard.

PropertyManager provides dedicated property dashboards for room management, guest bookings, resident occupancy, rental agreements, monthly rent tracking, and revenue reporting.

# Live Demo: 
https://propertymanagerdemo.vercel.app

## Features

### 1. Authentication and Property Management
- Owner registration and login.
- Secure authentication using JWT.
- Manage multiple properties under one account.
- Support for three property types: Hotels, PGs, and Apartments.
- Archive and restore properties while preserving historical records.

### 2. Room and Room Type Management
- Create custom room types with occupancy capacity and pricing.
- Add rooms with identifiers such as room numbers or names.
- Configure room-specific pricing where supported.
- Track active rooms and room availability.
- Apartment residents can be managed without requiring room assignments.

### 3. Hotel Booking Management
- Create and manage guest bookings.
- Record check-in and check-out dates.
- Check room availability before confirming bookings.
- Prevent overlapping bookings for the same room.
- View room occupancy and booking information.
- Automatically update booking statuses based on booking dates.

### 4. PG and Apartment Resident Management
- Maintain resident records and occupancy periods.
- Support room-based and room-independent resident allocation, depending on property type.
- Automatically process scheduled resident move-ins.
- Track resident occupancy and agreement status.

### 5. Rental Agreements and Rent Tracking
- Configure a common rent due day for PG and Apartment properties.
- Supported rent due days: 1st, 5th, 10th, and 15th of each month.
- Configure monthly rent separately for each PG room type.
- Configure a property-level monthly rent for Apartments.
- Track monthly rent payments using four statuses:
  - Due
  - Overdue
  - Paid
  - Waived
- Maintain historical monthly rent records and saved rent details.

### 6. Revenue Dashboard
- View monthly revenue summaries and trends for Hotels and PGs.
- View annual revenue summaries and multi-year trends for Apartments.
- Compare generated revenue with ideal revenue.
- Identify incomplete or unavailable revenue calculations when required pricing information is missing.
- View property-specific revenue reports.

**Important:** Hotel generated revenue is calculated using bookings marked as checked out. Since the application does not currently record independent hotel payment confirmation, this figure should not be interpreted as verified cash collected.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite |
| Styling | Tailwind CSS v4 |
| Routing | React Router |
| Server State | TanStack Query |
| Forms and Validation | React Hook Form, Zod |
| Icons | Lucide React |
| Backend | Python, FastAPI |
| ORM | SQLAlchemy 2 |
| Data Validation | Pydantic 2 |
| Database Migrations | Alembic |
| Database | SQLite / PostgreSQL |
| Authentication | JWT, Argon2 |
| Background Tasks | APScheduler |
| Testing | Pytest, HTTPX |

## Project Structure

```text
PropertyManager/
│
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   └── v1/             # API routes
│   │   ├── core/               # Configuration, database and security
│   │   ├── models/             # SQLAlchemy database models
│   │   ├── schemas/            # Pydantic schemas
│   │   ├── services/           # Booking and resident lifecycle services
│   │   └── main.py             # FastAPI application entry point
│   │
│   ├── alembic/                # Database migrations
│   ├── tests/                  # Backend tests
│   ├── requirements.txt
│   └── .env.example
│
└── frontend/
    ├── src/
    │   ├── api/                # API client
    │   ├── components/         # Reusable UI components
    │   ├── context/            # Authentication context
    │   ├── layouts/            # Application layouts
    │   ├── pages/              # Application pages
    │   └── types/              # TypeScript types
    │
    ├── package.json
    └── .env.example
```

## Getting Started

### Prerequisites

Make sure the following are installed:

- Python 3.11 or later
- Node.js and npm
- Git

PostgreSQL is optional if you prefer it over the default SQLite database.

### 1. Clone the Repository

```bash
git clone <your-repository-url>
cd PropertyManager
```

Replace `<your-repository-url>` with your GitHub repository URL.

### 2. Backend Setup

Navigate to the backend directory:

```powershell
cd backend
```

Create and activate a virtual environment:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

Install the required dependencies:

```powershell
python -m pip install -r requirements.txt
```

Create the environment configuration file:

```powershell
Copy-Item .env.example .env
```

### 3. Database Configuration

The backend supports SQLite and PostgreSQL.

**Using SQLite (default):**

The application uses SQLite by default when `DATABASE_URL` is not configured.

The supplied `backend/.env.example` contains a PostgreSQL connection string. To use SQLite, open `backend/.env` and remove or comment out the `DATABASE_URL` entry.

**Using PostgreSQL:**

Keep the `DATABASE_URL` entry and replace its value with your PostgreSQL connection string. Ensure that the PostgreSQL database exists and is accessible.

Update `JWT_SECRET_KEY` in the environment file with a long, randomly generated secret.

### 4. Apply Database Migrations

From the backend directory, run:

```powershell
python -m alembic upgrade head
```

This applies all pending database migrations.

### 5. Start the Backend Server

```powershell
python -m uvicorn app.main:app --reload
```

The backend will run at:

- API: http://127.0.0.1:8000
- Interactive API documentation: http://127.0.0.1:8000/docs
- Health check: http://127.0.0.1:8000/health

Keep the backend terminal running.

### 6. Frontend Setup

Open a second terminal and navigate to the frontend directory:

```powershell
cd frontend
```

Install dependencies:

```powershell
npm install
```

Create the frontend environment file:

```powershell
Copy-Item .env.example .env
```

The default API URL should be:

```env
VITE_API_URL=http://127.0.0.1:8000/api/v1
```

Start the development server:

```powershell
npm run dev
```

Open the application at:

**http://localhost:5173**

## Local Identity Document Management

Identity documents can be attached to hotel guests and PG/apartment residents. The actual PDF/JPG/PNG files are stored in a folder selected by the owner on their own computer; only document metadata and a relative file path are stored in the application database. The browser does not upload document bytes to the FastAPI server.

On the Occupancy page, choose **Select document folder** once. PropertyManager creates a `PropertyManager` directory inside the selected folder, followed by a folder for each property and separate `Customers` or `Residents` folders. The selected directory handle is retained in that browser profile using IndexedDB.

**Browser requirements and limitations:** use a recent desktop version of Chrome or Edge over HTTPS (or localhost for development). The File System Access API is not supported consistently across browsers and is not a substitute for shared cloud storage. Files are available only on the computer and browser profile where the folder was selected. If browser permission is revoked, the folder is moved, or the computer is unavailable, documents cannot be opened or deleted until access is restored. The mobile app will need a separate native file-storage implementation.

The browser checks file extension, MIME type, size (maximum 5 MB) and file signature before saving. Since file bytes remain on the owner's device and are never sent to FastAPI, signature validation is performed in the browser rather than independently by the backend. The backend validates metadata, ownership and relative paths.

Retention cleanup runs once when an authenticated application session starts, and only if the saved folder permission is already granted. Checked-out hotel guest documents are eligible one calendar year after checkout; documents for cancelled bookings where the guest never checked in are eligible one month after cancellation; moved-out PG/apartment resident documents are eligible one calendar year after move-out. Active occupants are retained. The browser deletes the local file first and then marks its metadata as `deleted`; inaccessible files are retried on the next application start. No periodic document cleanup job runs.

Documents created by the earlier server-upload implementation are retained as `legacy` metadata during migration. They are not automatically copied to the owner's computer and their old files under `backend/uploads` are not removed by this migration. Manually migrate any real legacy documents before removing that old folder.

## Background Processing

The backend uses APScheduler to periodically process booking and resident lifecycle events.

The scheduled tasks handle:

- Automatic hotel booking check-in and check-out status updates.
- Automatic resident move-ins when their occupancy start dates are reached.

Lifecycle processing also runs during application startup to bring records up to date.

## API Overview

All main API routes are organized under `/api/v1`.

| API Area | Functionality |
|---|---|
| `/auth` | Owner registration and login |
| `/properties` | Property management |
| `/rooms` | Room and room type management |
| `/occupancy` | Guest bookings and resident management |
| `/rental-agreement` | Rental agreement configuration |
| `/revenue` | Revenue reporting |

For complete endpoint details, request schemas, and response formats, visit:

http://127.0.0.1:8000/docs

## Testing and Production Build

### Run Backend Tests

From the backend directory:

```powershell
python -m pytest
```

### Build the Frontend

From the frontend directory:

```powershell
npm run build
```

### Preview the Production Build

```powershell
npm run preview
```

## Database and Security Notes

- Never commit `.env` files or expose database credentials and JWT secrets.
- Do not commit local database files or backups.
- Back up an existing database before applying migrations.
- Use Alembic to manage database schema changes.
- Do not delete an existing database to resolve migration errors.
- For legacy SQLite migration-repair instructions, refer to `backend/README.md`.

## Current Scope and Limitations

- The application is currently designed for property owners; separate tenant and guest accounts are not included.
- Hotel revenue is based on completed booking records rather than independently verified payment transactions.
- Online payment gateway integration is not currently included.
- Full accounting features such as expense management, tax reporting, and invoice generation are outside the current scope.
- Revenue and occupancy reports depend on the information and pricing configuration entered by the property owner.

## Contributing

This project is maintained as a learning and portfolio project.

Suggestions, bug reports, and improvements are welcome. Please open a GitHub issue with relevant details and reproduction steps.

## License

No license has currently been specified. Unless a license is added to this repository, all rights are reserved by the copyright holder.