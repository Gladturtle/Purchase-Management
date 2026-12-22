# Purchase Management

This uses a React frontend along with a REST API backend to keep track of items required in a certain order. It is to be deployed on a single machine and deployed locally via Caddy.

A web app for a switchboard and panel manufacturer to track every project's purchases, costs, profitability and production status. Several people use it at the same time on a local network, with separate owner and employee access.

**Stack:** FastAPI · SQLite · React 19 · Vite · Caddy (HTTPS reverse proxy)

## Features

### Purchases
- Each project has three purchase sections: fabrication, busbar and switchgear.
- Fabrication and busbar are priced as weight (kg) × unit price (₹/kg). The amount is calculated in whole grams and paise, so it's exact.
- Each purchase records its GST rate and a handling & transport charge.
- The switchgear section uses a shared supplier directory, with a searchable picker.
- **Add bill** splits one bill across several projects. The shares must add up to the paisa, and handling charges are split in the same proportion.

### Financials (owner only)
- Each project shows its PO value, expected P/L (entered in ₹ or as a %), date of PO, and calculated expenditure and actual P/L.
- Expenditure = purchases + handling & transport + a fixed 12% labour charge.
- The financial report runs by Indian financial year (April–March).
  - A monthly table shows purchases, labour, expenditure, PO value, input/output GST and net.
  - Clicking a month shows a breakdown of its purchases by project.
  - A donut chart switches between expenditure by project, by client or by section, and PO value with profit margins.
- Completed projects move to an archive, where they can still be edited but not deleted.

### Project status
- The owner defines a list of stages. Projects move through them in any order, and a stage can repeat.
- Each status has a scheduled date, a finished date and up to two delay dates. Every delay date requires a one-line reason.
- An overview table shows each project's current status. Clicking a project shows its full status history and a timeline of time taken per status, with late days marked.
- Every change is recorded in an audit log, with who made it and when.

### Users & security
- **Roles:** an owner and employees. Employees see no money figures and no archived projects. Every request checks permissions on the server, and employee data is returned through an allow-list of fields.
- **Sessions:** HttpOnly, Secure, SameSite cookies holding a JWT, revocable on the server. The role is re-read from the database on each request.
- **Passwords:** hashed with PBKDF2-SHA256 at 310k iterations.
- **Login lockout:** after 5 failed attempts, employees are locked until the owner unlocks them, and the owner is locked for 1 hour. The attempt is counted before the password check, so many guesses sent at once can't get past the limit.
- **Employee management:** the owner can add, edit, remove, unlock and reset the password of employees.
- **Responses:** sent with `Cache-Control: no-store`. The API docs are disabled in production.

### Multiple users at once
- SQLite runs in WAL mode with a busy timeout, and every write runs in a `BEGIN IMMEDIATE` transaction, so a request's checks and its changes happen as one step.
- Edits are checked against a version number. If someone else changed the record first, the save is refused with HTTP 409 and the latest data is reloaded.
- The browser refreshes data every 10 seconds while the tab is open.

## Running locally

Requirements: Python 3.12+ and Node 18+.

```bash
# backend
pip install -r backend/requirements.txt
python -m uvicorn backend.server:app --reload --port 8000

# frontend (separate terminal)
npm install
npm run dev        # http://localhost:5173, proxies /api to :8000
```

On first run the database is created with a demo owner account, `owner@purchase.app` / `owner123`. Change it straight away:

```bash
python backend/set_owner.py
```

### Deployment
- Run `npm run build` to build the frontend into `dist/`.
- In production, Caddy serves `dist/` over HTTPS and proxies `/api` to uvicorn on port 8000. `run.bat` starts the stack on Windows.
- Set `JWT_SECRET` in the environment, or let the server generate `backend/.jwt_secret` on first run.
- The database file, its backups and the signing key are git-ignored.

## Project layout

```
backend/server.py      FastAPI app: schema and migrations, auth, all endpoints
backend/set_owner.py   Change the owner's name, email and password
src/main.jsx           React app (projects, report, status page, modals)
src/styles.css         Styles
dist/                  Production build served by Caddy
```
