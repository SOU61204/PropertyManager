# PropertyManager — Local Identity Document Management patch

This patch overlays the listed files onto the current PropertyManager source tree. It is not a complete replacement repository.

## Before applying

1. Stop the FastAPI and Vite development servers.
2. Back up the database and the existing source folder. In PowerShell, from the project root:

   ```powershell
   Copy-Item .\backend\property_manager.db .\backend\property_manager_before_local_documents.db
   ```

   If your database is stored elsewhere or you use PostgreSQL, back it up using your normal database backup process.
3. Keep the old `backend/uploads` directory until any real documents from the previous server-upload implementation have been manually migrated or are no longer needed.

## Apply the patch

Extract the archive into the existing `PropertyManager` project root and allow the listed files to overwrite their counterparts. Do not delete other project files.

## Database migration

From PowerShell:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python -m alembic upgrade head
```

The migration adds actual checkout/cancellation timestamps and adapts the existing `occupant_documents` table. It preserves old document metadata, marks old server-upload records as `legacy`, and removes the unused deletion-audit table. It does not delete the old files in `backend/uploads`.

## Run the application

Backend terminal:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python -m uvicorn app.main:app --reload
```

Frontend terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the app in a recent desktop Chrome or Edge browser using `http://localhost:5173`.

## First-time local folder setup

1. Open a property's Occupancy page.
2. Click **Select document folder**.
3. Choose a parent folder such as `Documents` (do not choose the PropertyManager folder itself).
4. The app creates `PropertyManager` and property/customer/resident subfolders inside it.
5. Upload PDF, JPG, JPEG or PNG documents (maximum 5 MB per file).

The folder handle is saved in that browser profile's IndexedDB. Use the same computer and browser profile to access those files later. If permission is revoked, use the folder button to reconnect to the same original folder. The implementation intentionally prevents silently switching to a different folder because that would orphan existing metadata paths.

## Retention behaviour

- Checked-out hotel guest: one year after the recorded checkout timestamp.
- Cancelled hotel booking where the guest never checked in: one month after cancellation.
- Moved-out PG/apartment resident: one year after the recorded move-out date.
- Active occupants: retained.
- Cancelled PG resident agreements are retained because no cancellation retention rule was specified.
- Cleanup runs once after an authenticated application session starts. It does not run periodically. If the folder is unavailable or permission is not already granted at startup, cleanup is skipped and retried on a later application start.
- A file is marked `deleted` only after the browser successfully deletes it (or confirms that it is already absent).

## Important limitations

- The File System Access API is supported mainly by Chromium desktop browsers. Use HTTPS in production; localhost is permitted for development.
- Files are local to one computer/browser profile. They do not sync to another computer and are not automatically available to the planned React Native app. Mobile will need a separate native-storage design.
- The backend stores metadata and relative paths only; document bytes are not sent to FastAPI. Therefore file signature validation is performed in the browser. The backend can validate metadata, ownership and relative paths, but cannot independently inspect local file bytes without receiving them.
- Existing server-upload documents are shown as **Legacy file unavailable**. Their metadata is preserved and their old files remain in `backend/uploads`; they are not automatically copied into the selected folder.

## Verification performed while preparing this patch

- TypeScript: `tsc --noEmit` passed.
- Backend tests: 39 passed using temporary test-only stubs for `pwdlib` and APScheduler because those runtime packages were not installed in the inspection environment. Install the project's normal `backend/requirements.txt` before running tests locally.
- Alembic upgrade tested against both a fresh SQLite database and a copy of the uploaded database at revision `20261206_009`.
- A production Vite bundle was not verified in this Linux inspection environment because the uploaded `node_modules` contains Windows-only native optional dependencies. Run `npm run build` in your Windows development environment after applying the patch.
