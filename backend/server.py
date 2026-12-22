import os, re, sqlite3, hashlib, secrets
from uuid import uuid4
from datetime import datetime, timedelta, timezone
from contextlib import contextmanager
from typing import Literal
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

import jwt
from fastapi import FastAPI, Depends, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

BASE = os.path.dirname(__file__)
DB = os.path.join(BASE, "purchase.db")
SECRET_FILE = os.path.join(BASE, ".jwt_secret")


def load_secret():
    """Key that signs login cookies. Uses $JWT_SECRET if set; otherwise a
    random key generated once and kept in backend/.jwt_secret (never in git),
    so nobody can forge a session from knowing the source code."""
    if os.getenv("JWT_SECRET"):
        return os.environ["JWT_SECRET"]
    try:
        with open(SECRET_FILE, encoding="utf-8") as f:
            key = f.read().strip()
            if len(key) >= 32:
                return key
    except FileNotFoundError:
        pass
    key = secrets.token_urlsafe(48)
    with open(SECRET_FILE, "w", encoding="utf-8") as f:
        f.write(key)
    return key


SECRET = load_secret()
ALGORITHM = "HS256"
COOKIE_NAME = "purchase_session"
COOKIE_SECURE = "true"
# The auto-generated API docs (/docs, /redoc, /openapi.json) are switched off:
# they are public and would list every field, including the financial ones.
app = FastAPI(
    title="Project Purchase API", docs_url=None, redoc_url=None, openapi_url=None
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://dragonheart.local:5173",
        "https://dragonheart.local:5173",
        "http://dragonheart.local",
        "https://dragonheart.local",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def no_store(request: Request, call_next):
    # API responses hold per-user (and for the owner, financial) data: never
    # let the browser or any proxy keep a copy that another login could see.
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@contextmanager
def conn(write=False):
    """One connection + one transaction per request.

    Several people use the app at once and FastAPI runs requests on parallel
    threads, so:
      * the DB is in WAL mode (set in setup) - readers never block writers;
      * busy_timeout makes a writer wait for another writer instead of
        failing with "database is locked";
      * write=True starts the transaction with BEGIN IMMEDIATE, taking the
        write lock up front, so a request's checks ("is the project
        archived?", "is the supplier in use?") and its changes happen
        atomically - no other request can change the data in between;
      * read-only requests get a single consistent snapshot.
    """
    db = sqlite3.connect(DB, timeout=15, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA busy_timeout=15000")
    db.execute("PRAGMA foreign_keys=ON")
    try:
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db
        db.execute("COMMIT")
    except BaseException:
        if db.in_transaction:
            db.execute("ROLLBACK")
        raise
    finally:
        db.close()


def stale(what):
    return HTTPException(
        409,
        detail=f"This {what} was changed by someone else while you were editing. "
        "The latest version has been loaded - please make your change again.",
    )


def hash_password(password: str, salt: str | None = None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), salt.encode(), 310000
    ).hex()
    return f"{salt}${digest}"


def check_password(password, encoded):
    salt, _ = encoded.split("$", 1)
    return secrets.compare_digest(hash_password(password, salt), encoded)


def setup():
    raw = sqlite3.connect(DB, timeout=15)
    raw.execute("PRAGMA journal_mode=WAL")  # persistent: stored in the DB file
    # The stage list is seeded only when its table is first created, so stages
    # the owner deletes later don't come back on restart.
    new_stages = not raw.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='stages'"
    ).fetchone()
    raw.executescript("""
        CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','employee')));
        CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL, client TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active');
        CREATE TABLE IF NOT EXISTS suppliers (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
        CREATE TABLE IF NOT EXISTS purchases (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, section TEXT NOT NULL CHECK(section IN ('fabrication','busbar','switchgear')), invoice TEXT NOT NULL, invoice_date TEXT NOT NULL, name TEXT NOT NULL, weight TEXT, price REAL NOT NULL, supplier_id INTEGER, created_by INTEGER NOT NULL, FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(supplier_id) REFERENCES suppliers(id), FOREIGN KEY(created_by) REFERENCES users(id));
        CREATE TABLE IF NOT EXISTS sessions (jti TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(user_id) REFERENCES users(id));
        -- Project status tracking. `stages` is the owner's list of stage names
        -- (no fixed order). Each project's statuses are rows in
        -- project_statuses, in the order they were set (by id); the latest is
        -- the current status. status_log keeps every change ever made.
        CREATE TABLE IF NOT EXISTS stages (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL COLLATE NOCASE);
        CREATE TABLE IF NOT EXISTS project_statuses (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, stage_id INTEGER NOT NULL, scheduled_date TEXT, finished_date TEXT, delay1_date TEXT, delay1_remark TEXT, delay2_date TEXT, delay2_remark TEXT, created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(stage_id) REFERENCES stages(id));
        CREATE INDEX IF NOT EXISTS project_statuses_project ON project_statuses(project_id);
        CREATE TABLE IF NOT EXISTS status_log (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, status_id INTEGER, stage TEXT, field TEXT NOT NULL, old_value TEXT, new_value TEXT, remark TEXT, changed_by INTEGER NOT NULL, changed_at TEXT NOT NULL, FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(changed_by) REFERENCES users(id));
        CREATE INDEX IF NOT EXISTS status_log_project ON status_log(project_id);
        """)
    if new_stages:
        raw.executemany(
            "INSERT OR IGNORE INTO stages(name) VALUES (?)",
            [
                (x,)
                for x in (
                    "Drawing approval",
                    "Fabrication",
                    "Busbar",
                    "Assembly & wiring",
                    "Testing",
                    "Dispatch",
                )
            ],
        )
        raw.commit()
    raw.close()
    with conn(write=True) as db:
        # Columns added after the initial schema: migrate older DBs in place.
        # `version` is bumped on every edit so a save based on stale data can be
        # detected and refused instead of silently overwriting someone's change.
        for table, col, ddl in (
            ("projects", "po_value", "REAL NOT NULL DEFAULT 0"),
            ("projects", "expected_pl", "REAL NOT NULL DEFAULT 0"),
            ("projects", "project_invoice_date", "TEXT"),
            ("projects", "version", "INTEGER NOT NULL DEFAULT 0"),
            ("purchases", "version", "INTEGER NOT NULL DEFAULT 0"),
            # GST: purchase amounts and the PO value are entered excluding GST;
            # the rate (%) is stored per purchase / per project PO.
            ("purchases", "gst_rate", "REAL NOT NULL DEFAULT 18"),
            ("projects", "po_gst_rate", "REAL NOT NULL DEFAULT 18"),
            # Handling & transportation charges per purchase. Counted in the
            # project's expenditure (and so P/L), but only itemised on the
            # project page - not shown separately in summaries.
            ("purchases", "handling_charges", "REAL NOT NULL DEFAULT 0"),
            # Purchases created together from one split bill share a bill_ref.
            ("purchases", "bill_ref", "TEXT"),
            # Removed employees who have purchase history are deactivated
            # (active=0) rather than deleted, so their records stay intact.
            ("users", "active", "INTEGER NOT NULL DEFAULT 1"),
            # Login lockout: consecutive failed attempts, and (owners only)
            # when the 1-hour lock ends.
            ("users", "failed_attempts", "INTEGER NOT NULL DEFAULT 0"),
            ("users", "locked_until", "TEXT"),
            # Fabrication: price per kg. The purchase amount (price) is
            # weight (kg) x unit_price, calculated by the server.
            ("purchases", "unit_price", "REAL"),
            # Project status page: number of panels, the date work started
            # (start of the first status in the time-per-status chart) and a
            # version for those two fields.
            ("projects", "panel_qty", "INTEGER"),
            ("projects", "start_date", "TEXT"),
            ("projects", "status_version", "INTEGER NOT NULL DEFAULT 0"),
        ):
            existing = {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}
            if col not in existing:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
        if not db.execute("SELECT 1 FROM users LIMIT 1").fetchone():
            db.executemany(
                "INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)",
                [
                    (
                        "Alex Morgan",
                        "owner@purchase.app",
                        hash_password("owner123"),
                        "owner",
                    ),
                    (
                        "Jordan Lee",
                        "employee@purchase.app",
                        hash_password("employee123"),
                        "employee",
                    ),
                ],
            )
            db.executemany(
                "INSERT INTO suppliers (name) VALUES (?)",
                [
                    (x,)
                    for x in [
                        "Schneider Electric",
                        "ABB India",
                        "Siemens",
                        "L&T Electrical",
                        "Legrand",
                    ]
                ],
            )
            db.execute(
                "INSERT INTO projects (name,client,status) VALUES ('Aurora Tech Park','Aurora Developments','active')"
            )
            p = db.execute(
                "SELECT id FROM projects WHERE name='Aurora Tech Park'"
            ).fetchone()[0]
            owner = db.execute("SELECT id FROM users WHERE role='owner'").fetchone()[0]
            schneider = db.execute(
                "SELECT id FROM suppliers WHERE name='Schneider Electric'"
            ).fetchone()[0]
            db.executemany(
                "INSERT INTO purchases (project_id,section,invoice,invoice_date,name,weight,price,supplier_id,created_by) VALUES (?,?,?,?,?,?,?,?,?)",
                [
                    (
                        p,
                        "fabrication",
                        "FAB-1048",
                        "2026-07-12",
                        "Steel Frame Assembly",
                        "2,450 kg",
                        148000,
                        None,
                        owner,
                    ),
                    (
                        p,
                        "busbar",
                        "BUS-772",
                        "2026-07-18",
                        "400A Busbar Trunking",
                        None,
                        92400,
                        None,
                        owner,
                    ),
                    (
                        p,
                        "switchgear",
                        "SW-311",
                        "2026-07-21",
                        "ACB Panel - 1600A",
                        None,
                        285000,
                        schneider,
                        owner,
                    ),
                ],
            )
            db.execute(
                "INSERT INTO projects (name,client,status) VALUES ('Greenfield Hospital','Greenfield Healthcare','active')"
            )


setup()


DUMMY_HASH = hash_password(secrets.token_hex(16))
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def clean_email(email: str) -> str:
    email = email.strip().lower()
    if not EMAIL_RE.match(email) or len(email) > 254:
        raise HTTPException(400, detail="Enter a valid email address")
    return email


class EmployeeIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: str
    password: str = Field(min_length=8, max_length=128)


class EmployeeUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: str
    # Optional: set only to reset the employee's password.
    password: str | None = Field(None, min_length=8, max_length=128)


class Login(BaseModel):
    email: str
    password: str


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    client: str = Field(min_length=1, max_length=100)


class ProjectFinancialsIn(BaseModel):
    po_value: float = Field(ge=0)
    expected_pl: float
    invoice_date: str | None = None
    po_gst_rate: float = Field(18, ge=0, le=100)
    version: int


class PurchaseIn(BaseModel):
    invoice: str
    date: str
    name: str = ""  # not used for fabrication
    price: float = Field(0, ge=0)  # ignored for weight-priced sections (calculated)
    weight: str | None = None  # fabrication / busbar: kg
    unit_price: float | None = Field(None, ge=0)  # fabrication / busbar: ₹ per kg
    supplier_id: int | None = None
    gst_rate: float = Field(18, ge=0, le=100)
    handling_charges: float = Field(0, ge=0)
    version: int | None = None  # required when editing an existing purchase


class BillSplit(BaseModel):
    project_id: int
    amount: float = Field(gt=0)


class BillIn(BaseModel):
    section: Literal["fabrication", "busbar", "switchgear"]
    invoice: str = Field(min_length=1)
    date: str = Field(min_length=1)
    name: str = ""  # not used for fabrication
    weight: str | None = None  # fabrication / busbar: kg
    unit_price: float | None = Field(None, ge=0)  # fabrication / busbar: ₹ per kg
    supplier_id: int | None = None
    # Bill amount excl. GST - the value that is split. For fabrication and
    # busbar it is calculated from weight x unit price instead.
    price: float = Field(0, ge=0)
    gst_rate: float = Field(18, ge=0, le=100)
    handling_charges: float = Field(0, ge=0)
    splits: list[BillSplit] = Field(min_length=1)


# Sections priced as weight (kg) x unit price (₹/kg) instead of a typed amount.
BY_WEIGHT = ("fabrication", "busbar")
# Sections where a supplier must be chosen.
NEEDS_SUPPLIER = ("switchgear",)
# Sections without a description field.
NO_DESCRIPTION = ("switchgear",)


def purchase_name(section, name):
    """Description, or "" for sections that don't have one."""
    if section in NO_DESCRIPTION:
        return ""
    if not (name or "").strip():
        raise HTTPException(400, detail="Enter a description")
    return name.strip()


def to_paise(x: float) -> int:
    return round(x * 100)


# Labour is a fixed 12% of each purchase's cost (amount + handling &
# transport), worked per purchase in paise and rounded half-up, so project,
# monthly and yearly figures all add up to the same paisa.
LABOUR_PCT = 12


def labour_of(price, handling) -> float:
    cost = to_paise(price or 0) + to_paise(handling or 0)
    return ((cost * LABOUR_PCT + 50) // 100) / 100


def _units(value, places: int, what: str) -> int:
    """Exact decimal -> integer units (e.g. kg -> grams), rounded half-up."""
    try:
        d = Decimal(str(value).replace(",", "").strip())
    except InvalidOperation:
        raise HTTPException(400, detail=f"{what} must be a number")
    if not d.is_finite() or d <= 0:
        raise HTTPException(400, detail=f"{what} must be more than 0")
    return int((d * 10**places).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def fabrication_amount(weight, unit_price):
    """Weight (kg, to the gram) x unit price (₹/kg, to the paisa) -> amount.

    Worked in whole grams and paise so the result is exact and matches the
    browser's calculation to the paisa. Returns (grams, unit_paise, amount_paise).
    """
    if weight in (None, ""):
        raise HTTPException(400, detail="Enter the weight in kg")
    if unit_price is None:
        raise HTTPException(400, detail="Enter the unit price per kg")
    grams = _units(weight, 3, "Weight")
    unit = _units(unit_price, 2, "Unit price")
    return grams, unit, (grams * unit + 500) // 1000


def kg_text(grams: int) -> str:
    """Whole grams -> kg text without trailing decimal zeros: 2450000 -> "2450"."""
    text = format(Decimal(grams) / 1000, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


class SupplierIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)


def current_user(request: Request):
    try:
        token = request.cookies.get(COOKIE_NAME)
        if not token:
            raise jwt.PyJWTError("Missing session cookie")
        payload = jwt.decode(token, SECRET, algorithms=[ALGORITHM])
        with conn() as db:
            # Name, role and active status come from the users table on every
            # request (not from the token), so removing an employee or
            # changing their details takes effect immediately.
            row = db.execute(
                "SELECT u.id, u.name, u.role, u.active, s.revoked FROM sessions s "
                "JOIN users u ON u.id=s.user_id WHERE s.jti=? AND s.user_id=?",
                (payload["jti"], int(payload["sub"])),
            ).fetchone()
        if not row or row["revoked"] or not row["active"]:
            raise jwt.PyJWTError("Revoked session")
        return {"id": row["id"], "name": row["name"], "role": row["role"]}
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid or expired session")


def owner(user=Depends(current_user)):
    if user["role"] != "owner":
        raise HTTPException(status_code=403, detail="Owner permission required")
    return user


MAX_LOGIN_ATTEMPTS = 5
OWNER_LOCK = timedelta(hours=1)


def locked_error(role, until=None):
    if role == "owner":
        mins = max(1, int((until - datetime.now(timezone.utc)).total_seconds() // 60) + 1)
        detail = f"Too many failed attempts. This account is locked - try again in {mins} minute{'s' if mins != 1 else ''}."
    else:
        detail = "Too many failed attempts. This account is locked - ask the owner to unlock it."
    return HTTPException(status_code=429, detail=detail)


@app.post("/auth/login")
def login(body: Login, response: Response):
    """Log in, with a lockout after MAX_LOGIN_ATTEMPTS wrong passwords in a row.

    Employees stay locked until the owner unlocks them; owners are locked for
    one hour. An attempt is counted *before* the password is checked (in a
    write transaction), so firing many guesses at once can't get past the limit.
    """
    email = body.email.strip().lower()
    now = datetime.now(timezone.utc)
    with conn(write=True) as db:
        row = db.execute(
            "SELECT * FROM users WHERE email=? AND active=1", (email,)
        ).fetchone()
        if row:
            attempts = row["failed_attempts"]
            if attempts >= MAX_LOGIN_ATTEMPTS:
                until = (
                    datetime.fromisoformat(row["locked_until"])
                    if row["locked_until"]
                    else None
                )
                if row["role"] == "owner" and (until is None or until <= now):
                    attempts = 0  # owner's hour is up: start counting afresh
                else:
                    raise locked_error(row["role"], until)
            attempts += 1
            db.execute(
                "UPDATE users SET failed_attempts=?, locked_until=? WHERE id=?",
                (
                    attempts,
                    (now + OWNER_LOCK).isoformat()
                    if row["role"] == "owner" and attempts >= MAX_LOGIN_ATTEMPTS
                    else None,
                    row["id"],
                ),
            )
    # Always run the (slow) hash check, even for unknown emails, so response
    # time doesn't reveal which emails have accounts.
    ok = check_password(body.password, row["password_hash"] if row else DUMMY_HASH)
    if not row or not ok:
        if row and attempts >= MAX_LOGIN_ATTEMPTS:
            raise locked_error(row["role"], now + OWNER_LOCK)
        left = MAX_LOGIN_ATTEMPTS - attempts if row else None
        raise HTTPException(
            status_code=401,
            detail="Incorrect email or password"
            + (f" - {left} attempt{'s' if left != 1 else ''} left" if left else ""),
        )
    with conn(write=True) as db:
        db.execute(
            "UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?",
            (row["id"],),
        )
    user = {"id": row["id"], "name": row["name"], "role": row["role"]}
    expiry = datetime.now(timezone.utc) + timedelta(hours=8)
    jti = str(uuid4())
    token = jwt.encode(
        {
            "sub": str(user["id"]),
            "name": user["name"],
            "role": user["role"],
            "exp": expiry,
            "jti": jti,
        },
        SECRET,
        algorithm=ALGORITHM,
    )
    with conn(write=True) as db:
        db.execute(
            "INSERT INTO sessions(jti,user_id,expires_at) VALUES(?,?,?)",
            (jti, user["id"], expiry.isoformat()),
        )
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=8 * 60 * 60,
        path="/",
    )
    return {"user": user}


@app.get("/auth/me")
def get_current_user(user=Depends(current_user)):
    return {"user": user}


@app.post("/auth/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE_NAME)
    if token:
        try:
            payload = jwt.decode(token, SECRET, algorithms=[ALGORITHM])
            with conn(write=True) as db:
                db.execute(
                    "UPDATE sessions SET revoked=1 WHERE jti=?", (payload.get("jti"),)
                )
        except jwt.PyJWTError:
            pass
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


def serialize_project(db, p, include_details):
    result = {
        "id": p["id"],
        "name": p["name"],
        "client": p["client"],
        "status": p["status"],
    }
    if not include_details:
        # Employee view: no money figures at all. This is an allow-list on
        # purpose, so a financial field added later can't leak by accident.
        return result
    result["version"] = p["version"]
    rows = db.execute(
        "SELECT p.*, s.name supplier FROM purchases p LEFT JOIN suppliers s ON s.id=p.supplier_id WHERE project_id=? ORDER BY p.id DESC",
        (p["id"],),
    ).fetchall()
    result["total"] = sum(r["price"] for r in rows)
    # Financials: PO value, expected P/L and invoice date are entered by the owner;
    # expenditure (sum of fabrication + busbar + switchgear) and actual P/L are derived.
    result["po_value"] = p["po_value"] or 0
    result["expected_pl"] = p["expected_pl"] or 0
    result["invoice_date"] = p["project_invoice_date"]
    result["po_gst_rate"] = p["po_gst_rate"]
    # Expenditure = all purchase amounts + their handling & transport charges
    # + 12% labour on top of both.
    result["handling_total"] = sum(r["handling_charges"] for r in rows)
    result["labour_pct"] = LABOUR_PCT
    result["labour_total"] = round(
        sum(labour_of(r["price"], r["handling_charges"]) for r in rows), 2
    )
    result["expenditure"] = round(
        result["total"] + result["handling_total"] + result["labour_total"], 2
    )
    result["actual_pl"] = result["po_value"] - result["expenditure"]
    result["sections"] = {x: [] for x in ("fabrication", "busbar", "switchgear")}
    for r in rows:
        result["sections"][r["section"]].append(
            dict(
                id=r["id"],
                invoice=r["invoice"],
                date=r["invoice_date"],
                name=r["name"],
                weight=r["weight"],
                unit_price=r["unit_price"],
                price=r["price"],
                supplier=r["supplier"],
                supplier_id=r["supplier_id"],
                gst_rate=r["gst_rate"],
                handling_charges=r["handling_charges"],
                split=bool(r["bill_ref"]),
                version=r["version"],
            )
        )
    return result


@app.get("/projects")
def list_projects(user=Depends(current_user)):
    is_owner = user["role"] == "owner"
    with conn() as db:
        # Employees only ever see active projects; the archive is owner-only.
        projects = [
            serialize_project(db, p, is_owner)
            for p in db.execute(
                "SELECT * FROM projects "
                + ("" if is_owner else "WHERE status!='complete' ")
                + "ORDER BY id DESC"
            )
        ]
    return projects


@app.get("/suppliers")
def list_suppliers(user=Depends(current_user)):
    with conn() as db:
        return [
            dict(x) for x in db.execute("SELECT id,name FROM suppliers ORDER BY name")
        ]


@app.post("/projects")
def create_project(body: ProjectIn, user=Depends(owner)):
    with conn(write=True) as db:
        cur = db.execute(
            "INSERT INTO projects(name,client) VALUES (?,?)", (body.name, body.client)
        )
        row = db.execute(
            "SELECT * FROM projects WHERE id=?", (cur.lastrowid,)
        ).fetchone()
        return serialize_project(db, row, True)


@app.patch("/projects/{project_id}/financials")
def update_financials(
    project_id: int, body: ProjectFinancialsIn, user=Depends(owner)
):
    with conn(write=True) as db:
        if not db.execute(
            "UPDATE projects SET po_value=?, expected_pl=?, project_invoice_date=?, po_gst_rate=?, version=version+1 WHERE id=? AND version=?",
            (
                body.po_value,
                body.expected_pl,
                body.invoice_date or None,
                body.po_gst_rate,
                project_id,
                body.version,
            ),
        ).rowcount:
            if not db.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
                raise HTTPException(404, detail="Project not found")
            raise stale("project")
        row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
        return serialize_project(db, row, True)


@app.patch("/projects/{project_id}/complete")
def complete_project(project_id: int, user=Depends(owner)):
    with conn(write=True) as db:
        if not db.execute(
            "UPDATE projects SET status='complete', version=version+1 WHERE id=?",
            (project_id,),
        ).rowcount:
            raise HTTPException(404, detail="Project not found")
    return {"ok": True}


@app.delete("/projects/{project_id}")
def delete_project(project_id: int, user=Depends(owner)):
    with conn(write=True) as db:
        project = db.execute(
            "SELECT status FROM projects WHERE id=?", (project_id,)
        ).fetchone()
        if not project:
            raise HTTPException(404, detail="Project not found")
        if project["status"] == "complete":
            raise HTTPException(400, detail="Archived projects cannot be deleted")
        db.execute("DELETE FROM purchases WHERE project_id=?", (project_id,))
        db.execute("DELETE FROM project_statuses WHERE project_id=?", (project_id,))
        db.execute("DELETE FROM status_log WHERE project_id=?", (project_id,))
        db.execute("DELETE FROM projects WHERE id=?", (project_id,))
    return {"ok": True}


@app.post("/projects/{project_id}/purchases/{section}")
def add_purchase(
    project_id: int,
    section: Literal["fabrication", "busbar", "switchgear"],
    body: PurchaseIn,
    user=Depends(current_user),
):
    with conn(write=True) as db:
        project = db.execute(
            "SELECT * FROM projects WHERE id=?", (project_id,)
        ).fetchone()
        # To an employee an archived project doesn't exist.
        if not project or (
            user["role"] != "owner" and project["status"] == "complete"
        ):
            raise HTTPException(404, detail="Project not found")
        if section in NEEDS_SUPPLIER:
            if (
                not body.supplier_id
                or not db.execute(
                    "SELECT 1 FROM suppliers WHERE id=?", (body.supplier_id,)
                ).fetchone()
            ):
                raise HTTPException(400, detail="Choose a valid supplier")
        weight, unit_price, price = None, None, body.price
        if section in BY_WEIGHT:
            grams, unit, amount = fabrication_amount(body.weight, body.unit_price)
            weight, unit_price, price = kg_text(grams), unit / 100, amount / 100
        cur = db.execute(
            "INSERT INTO purchases(project_id,section,invoice,invoice_date,name,weight,unit_price,price,supplier_id,gst_rate,handling_charges,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                project_id,
                section,
                body.invoice,
                body.date,
                purchase_name(section, body.name),
                weight,
                unit_price,
                price,
                body.supplier_id if section in NEEDS_SUPPLIER else None,
                body.gst_rate,
                body.handling_charges,
                user["id"],
            ),
        )
    return {"ok": True, "id": cur.lastrowid}


def purchase_with_project(db, purchase_id):
    row = db.execute(
        "SELECT p.section, pr.status FROM purchases p JOIN projects pr ON pr.id=p.project_id WHERE p.id=?",
        (purchase_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, detail="Purchase not found")
    return row


@app.put("/purchases/{purchase_id}")
def update_purchase(purchase_id: int, body: PurchaseIn, user=Depends(owner)):
    with conn(write=True) as db:
        section = purchase_with_project(db, purchase_id)["section"]
        if body.version is None:
            raise HTTPException(400, detail="Missing purchase version")
        if section in NEEDS_SUPPLIER and (
            not body.supplier_id
            or not db.execute(
                "SELECT 1 FROM suppliers WHERE id=?", (body.supplier_id,)
            ).fetchone()
        ):
            raise HTTPException(400, detail="Choose a valid supplier")
        weight, unit_price, price = None, None, body.price
        if section in BY_WEIGHT:
            grams, unit, amount = fabrication_amount(body.weight, body.unit_price)
            weight, unit_price, price = kg_text(grams), unit / 100, amount / 100
        updated = db.execute(
            "UPDATE purchases SET invoice=?, invoice_date=?, name=?, weight=?, unit_price=?, price=?, supplier_id=?, gst_rate=?, handling_charges=?, version=version+1 WHERE id=? AND version=?",
            (
                body.invoice,
                body.date,
                purchase_name(section, body.name),
                weight,
                unit_price,
                price,
                body.supplier_id if section in NEEDS_SUPPLIER else None,
                body.gst_rate,
                body.handling_charges,
                purchase_id,
                body.version,
            ),
        ).rowcount
        if not updated:
            raise stale("purchase")
    return {"ok": True}


@app.delete("/purchases/{purchase_id}")
def delete_purchase(purchase_id: int, user=Depends(owner)):
    with conn(write=True) as db:
        if purchase_with_project(db, purchase_id)["status"] == "complete":
            raise HTTPException(
                400, detail="Purchases in archived projects cannot be deleted"
            )
        db.execute("DELETE FROM purchases WHERE id=?", (purchase_id,))
    return {"ok": True}


@app.post("/suppliers")
def add_supplier(body: SupplierIn, user=Depends(current_user)):
    """Any signed-in user can add a supplier; only the owner can delete one."""
    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(400, detail="Enter a supplier name")
    with conn(write=True) as db:
        existing = db.execute(
            "SELECT id, name FROM suppliers WHERE lower(name)=lower(?)", (name,)
        ).fetchone()
        if existing:  # same name, different case/spacing: reuse it
            return dict(existing)
        cur = db.execute("INSERT INTO suppliers(name) VALUES(?)", (name,))
        return {"id": cur.lastrowid, "name": name}


@app.delete("/suppliers/{supplier_id}")
def delete_supplier(supplier_id: int, user=Depends(owner)):
    with conn(write=True) as db:
        if db.execute(
            "SELECT 1 FROM purchases WHERE supplier_id=?", (supplier_id,)
        ).fetchone():
            raise HTTPException(
                400, detail="Supplier is used by a purchase and cannot be deleted"
            )
        if not db.execute("DELETE FROM suppliers WHERE id=?", (supplier_id,)).rowcount:
            raise HTTPException(404, detail="Supplier not found")
    return {"ok": True}


@app.get("/reports/monthly")
def monthly_report(fy: int | None = None, user=Depends(owner)):
    """Owner-only monthly financial report for one Indian financial year.

    `fy` is the year the financial year starts in: fy=2025 is FY 2025-26,
    1 April 2025 to 31 March 2026. Purchases count in the month of their
    invoice date; a project's PO value counts in the month of the project's
    PO date. All base amounts exclude GST; GST is shown separately. Labour
    (12% of each purchase's cost) is added on top of purchases to give
    expenditure.
    """

    def fy_of(date_text):
        y, m = int(date_text[:4]), int(date_text[5:7])
        return y if m >= 4 else y - 1

    now = datetime.now()
    with conn() as db:
        dates = [
            r[0]
            for r in db.execute(
                "SELECT invoice_date FROM purchases WHERE invoice_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]*' "
                "UNION SELECT project_invoice_date FROM projects WHERE project_invoice_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]*'"
            )
        ]
        years = sorted(
            {fy_of(d) for d in dates} | {now.year if now.month >= 4 else now.year - 1},
            reverse=True,
        )
        fy = fy or years[0]
        start, end = f"{fy:04d}-04-01", f"{fy + 1:04d}-04-01"
        purchases = db.execute(
            "SELECT pu.id, pu.invoice, pu.invoice_date date, pu.name, pu.section, pu.price, pu.gst_rate, pu.handling_charges, "
            "pr.id project_id, pr.name project, pr.client, s.name supplier "
            "FROM purchases pu JOIN projects pr ON pr.id=pu.project_id LEFT JOIN suppliers s ON s.id=pu.supplier_id "
            "WHERE pu.invoice_date >= ? AND pu.invoice_date < ? ORDER BY pu.invoice_date, pu.id",
            (start, end),
        ).fetchall()
        invoices = db.execute(
            "SELECT id project_id, name project, client, project_invoice_date date, po_value, po_gst_rate gst_rate, status "
            "FROM projects WHERE project_invoice_date >= ? AND project_invoice_date < ? ORDER BY project_invoice_date, id",
            (start, end),
        ).fetchall()
        # Each invoiced project's whole expenditure (all purchases + handling
        # + labour, in any year), for its profit margin.
        spend = {}
        for r in db.execute("SELECT project_id, price, handling_charges FROM purchases"):
            spend[r[0]] = (
                spend.get(r[0], 0)
                + r[1] + r[2] + labour_of(r[1], r[2])
            )

    def blank(year, m):
        return {
            "month": f"{year:04d}-{m:02d}",
            "fabrication": 0.0,
            "busbar": 0.0,
            "switchgear": 0.0,
            "purchases": 0.0,
            "labour": 0.0,
            "input_gst": 0.0,
            "invoiced": 0.0,
            "output_gst": 0.0,
            "purchase_items": [],
            "invoice_items": [],
        }

    # April .. March
    order = [(fy, m) for m in range(4, 13)] + [(fy + 1, m) for m in range(1, 4)]
    months = {f"{y:04d}-{m:02d}": blank(y, m) for y, m in order}
    for r in purchases:
        m = months.get(r["date"][:7])
        if not m:
            continue
        # Handling & transport charges count towards the purchase's cost (its
        # section column, purchases and net) but are not itemised; GST is
        # charged on the purchase amount only. Labour is 12% of that cost.
        gst = r["price"] * r["gst_rate"] / 100
        item = dict(r)
        cost = item.pop("handling_charges") + r["price"]
        labour = labour_of(r["price"], r["handling_charges"])
        m[r["section"]] += cost
        m["purchases"] += cost
        m["labour"] += labour
        m["input_gst"] += gst
        m["purchase_items"].append({**item, "cost": cost, "labour": labour, "gst": gst})
    for r in invoices:
        m = months.get(r["date"][:7])
        if not m:
            continue
        gst = r["po_value"] * r["gst_rate"] / 100
        m["invoiced"] += r["po_value"]
        m["output_gst"] += gst
        m["invoice_items"].append(
            {**dict(r), "gst": gst, "expenditure": round(spend.get(r["project_id"], 0), 2)}
        )
    rows = list(months.values())
    for m in rows:
        m["labour"] = round(m["labour"], 2)
        m["expenditure"] = m["purchases"] + m["labour"]
        m["net"] = m["invoiced"] - m["expenditure"]
        m["net_gst"] = m["output_gst"] - m["input_gst"]
    keys = ("fabrication", "busbar", "switchgear", "purchases", "labour",
            "expenditure", "input_gst", "invoiced", "output_gst", "net", "net_gst")
    totals = {k: sum(m[k] for m in rows) for k in keys}
    return {
        "fy": fy,
        "years": years,
        "labour_pct": LABOUR_PCT,
        "months": rows,
        "totals": totals,
    }


@app.post("/bills")
def add_bill(body: BillIn, user=Depends(current_user)):
    """Record one supplier bill, split by amount across one or more projects.

    Each project gets its own purchase row for its share. The shares must add
    up to the bill amount exactly (checked in paise, so no float drift), and
    nothing is added on top: GST is worked out on each share at the bill's
    rate, and the bill's handling & transport charges are divided in the same
    proportion as the amount, with any leftover paisa going to the largest
    share so they too add up exactly. All rows are written in one transaction.
    """
    name = purchase_name(body.section, body.name)
    grams = unit = None
    if body.section in BY_WEIGHT:
        grams, unit, total = fabrication_amount(body.weight, body.unit_price)
    else:
        total = to_paise(body.price)
    if total <= 0:
        raise HTTPException(400, detail="The bill amount must be more than ₹0")
    shares = [to_paise(x.amount) for x in body.splits]
    if any(x <= 0 for x in shares):
        raise HTTPException(400, detail="Every project's share must be more than ₹0")
    if sum(shares) != total:
        raise HTTPException(
            400,
            detail=f"The shares add up to ₹{sum(shares) / 100:,.2f} but the bill amount is ₹{total / 100:,.2f}",
        )
    ids = [x.project_id for x in body.splits]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, detail="A project appears more than once in the split")
    handling = to_paise(body.handling_charges)
    handling_parts = [handling * x // total for x in shares]
    handling_parts[shares.index(max(shares))] += handling - sum(handling_parts)
    # Weight-priced sections: each project's row records its share of the weight (in
    # proportion to its share of the amount) at the bill's unit price.
    weights = (
        [kg_text((grams * x + total // 2) // total) for x in shares]
        if grams is not None
        else [None] * len(shares)
    )
    ref = str(uuid4())
    with conn(write=True) as db:
        found = {
            r[0]
            for r in db.execute(
                f"SELECT id FROM projects WHERE id IN ({','.join('?' * len(ids))})"
                # employees can't put bills on archived projects
                + ("" if user["role"] == "owner" else " AND status!='complete'"),
                ids,
            )
        }
        if missing := [i for i in ids if i not in found]:
            raise HTTPException(404, detail=f"Project not found (id {missing[0]})")
        if body.section in NEEDS_SUPPLIER and (
            not body.supplier_id
            or not db.execute(
                "SELECT 1 FROM suppliers WHERE id=?", (body.supplier_id,)
            ).fetchone()
        ):
            raise HTTPException(400, detail="Choose a valid supplier")
        for pid, share, h, w in zip(ids, shares, handling_parts, weights):
            db.execute(
                "INSERT INTO purchases(project_id,section,invoice,invoice_date,name,weight,unit_price,price,supplier_id,gst_rate,handling_charges,bill_ref,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    pid,
                    body.section,
                    body.invoice,
                    body.date,
                    name,
                    w,
                    unit / 100 if unit is not None else None,
                    share / 100,
                    body.supplier_id if body.section in NEEDS_SUPPLIER else None,
                    body.gst_rate,
                    h / 100,
                    ref if len(ids) > 1 else None,
                    user["id"],
                ),
            )
    return {"ok": True, "purchases": len(ids)}


# ---- Employee management (owner only) -------------------------------------
# Only employee accounts can be created, changed or removed here; owner
# accounts (including your own) are never touched by these endpoints.


def employee_row(db, user_id):
    row = db.execute(
        "SELECT * FROM users WHERE id=? AND role='employee' AND active=1", (user_id,)
    ).fetchone()
    if not row:
        raise HTTPException(404, detail="Employee not found")
    return row


@app.get("/employees")
def list_employees(user=Depends(owner)):
    with conn() as db:
        return [
            dict(r)
            for r in db.execute(
                "SELECT u.id, u.name, u.email, u.failed_attempts, "
                f"u.failed_attempts >= {MAX_LOGIN_ATTEMPTS} locked, "
                "(SELECT COUNT(*) FROM purchases p WHERE p.created_by=u.id) purchases "
                "FROM users u WHERE u.role='employee' AND u.active=1 ORDER BY u.name"
            )
        ]


@app.post("/employees")
def add_employee(body: EmployeeIn, user=Depends(owner)):
    email = clean_email(body.email)
    with conn(write=True) as db:
        try:
            cur = db.execute(
                "INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'employee')",
                (body.name.strip(), email, hash_password(body.password)),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(400, detail="An account with this email already exists")
    return {"id": cur.lastrowid, "name": body.name.strip(), "email": email}


@app.put("/employees/{user_id}")
def update_employee(user_id: int, body: EmployeeUpdate, user=Depends(owner)):
    email = clean_email(body.email)
    with conn(write=True) as db:
        employee_row(db, user_id)
        try:
            db.execute(
                "UPDATE users SET name=?, email=? WHERE id=?",
                (body.name.strip(), email, user_id),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(400, detail="An account with this email already exists")
        if body.password:
            # A password reset also clears any login lockout...
            db.execute(
                "UPDATE users SET password_hash=?, failed_attempts=0, locked_until=NULL WHERE id=?",
                (hash_password(body.password), user_id),
            )
            # ...and signs the employee out everywhere.
            db.execute("UPDATE sessions SET revoked=1 WHERE user_id=?", (user_id,))
    return {"ok": True}


@app.post("/employees/{user_id}/unlock")
def unlock_employee(user_id: int, user=Depends(owner)):
    """Reset an employee's failed-login counter (unlocks a locked account)."""
    with conn(write=True) as db:
        employee_row(db, user_id)
        db.execute(
            "UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?",
            (user_id,),
        )
    return {"ok": True}


@app.delete("/employees/{user_id}")
def delete_employee(user_id: int, user=Depends(owner)):
    with conn(write=True) as db:
        row = employee_row(db, user_id)
        # Sign them out everywhere straight away.
        db.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
        if db.execute(
            "SELECT 1 FROM purchases WHERE created_by=? LIMIT 1", (user_id,)
        ).fetchone():
            # They recorded purchases: keep the account row for history, but
            # disable it, scramble the password and free up the email address.
            db.execute(
                "UPDATE users SET active=0, email=?, password_hash=? WHERE id=?",
                (
                    f"removed-{user_id}-{secrets.token_hex(4)}@{row['email'].split('@')[-1]}",
                    hash_password(secrets.token_hex(32)),
                    user_id,
                ),
            )
        else:
            db.execute("DELETE FROM users WHERE id=?", (user_id,))
    return {"ok": True}


# ---- Project status ---------------------------------------------------------
# Any signed-in user can view the status of active projects (no money figures
# here); only the owner can change statuses, dates, panel counts or stages.

STATUS_DATES = ("scheduled_date", "finished_date", "delay1_date", "delay2_date")
FIELD_LABELS = {
    "scheduled_date": "date scheduled",
    "finished_date": "date finished",
    "delay1_date": "delayed date 1",
    "delay2_date": "delayed date 2",
    "panel_qty": "qty of panels",
    "start_date": "start date",
}


class StageIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class StatusMetaIn(BaseModel):
    panel_qty: int | None = Field(None, ge=0, le=100000)
    start_date: str | None = None
    version: int


class StatusNewIn(BaseModel):
    stage_id: int
    scheduled_date: str
    # Finish date for the current status, needed when it is still open.
    previous_finished: str | None = None


class StatusEntryIn(BaseModel):
    scheduled_date: str | None = None
    finished_date: str | None = None
    delay1_date: str | None = None
    delay1_remark: str | None = None
    delay2_date: str | None = None
    delay2_remark: str | None = None
    version: int


def iso_date(value, label, required=False):
    """'YYYY-MM-DD' or None; anything else is a 400."""
    value = (value or "").strip()
    if not value:
        if required:
            raise HTTPException(400, detail=f"Enter the {label}")
        return None
    try:
        if len(value) != 10:
            raise ValueError
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(400, detail=f"Enter a valid {label}")
    return value


def one_line(text, max_len=200):
    return " ".join((text or "").split())[:max_len]


def now_text():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def active_project(db, project_id):
    # Only active projects are on the status page, for everyone.
    p = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
    if not p or p["status"] == "complete":
        raise HTTPException(404, detail="Project not found")
    return p


def log_change(db, user, project_id, field, old, new, status_id=None, stage=None, remark=None):
    db.execute(
        "INSERT INTO status_log(project_id,status_id,stage,field,old_value,new_value,remark,changed_by,changed_at) VALUES(?,?,?,?,?,?,?,?,?)",
        (project_id, status_id, stage, field,
         None if old is None else str(old),
         None if new is None else str(new),
         remark, user["id"], now_text()),
    )


def status_rows(db, project_id):
    return db.execute(
        "SELECT ps.*, s.name stage FROM project_statuses ps JOIN stages s ON s.id=ps.stage_id "
        "WHERE ps.project_id=? ORDER BY ps.id",
        (project_id,),
    ).fetchall()


STATUS_FIELDS = ("id", "stage_id", "stage", "scheduled_date", "finished_date",
                 "delay1_date", "delay1_remark", "delay2_date", "delay2_remark",
                 "version")


@app.get("/stages")
def list_stages(user=Depends(current_user)):
    with conn() as db:
        return [
            dict(r)
            for r in db.execute(
                "SELECT s.id, s.name, EXISTS(SELECT 1 FROM project_statuses WHERE stage_id=s.id) used "
                "FROM stages s ORDER BY s.name COLLATE NOCASE"
            )
        ]


@app.post("/stages")
def add_stage(body: StageIn, user=Depends(owner)):
    name = one_line(body.name, 60)
    if not name:
        raise HTTPException(400, detail="Enter a stage name")
    with conn(write=True) as db:
        if db.execute("SELECT 1 FROM stages WHERE name=?", (name,)).fetchone():
            raise HTTPException(400, detail="That stage already exists")
        cur = db.execute("INSERT INTO stages(name) VALUES(?)", (name,))
        return {"id": cur.lastrowid, "name": name}


@app.patch("/stages/{stage_id}")
def rename_stage(stage_id: int, body: StageIn, user=Depends(owner)):
    name = one_line(body.name, 60)
    if not name:
        raise HTTPException(400, detail="Enter a stage name")
    with conn(write=True) as db:
        if db.execute(
            "SELECT 1 FROM stages WHERE name=? AND id!=?", (name, stage_id)
        ).fetchone():
            raise HTTPException(400, detail="That stage already exists")
        if not db.execute(
            "UPDATE stages SET name=? WHERE id=?", (name, stage_id)
        ).rowcount:
            raise HTTPException(404, detail="Stage not found")
    return {"ok": True}


@app.delete("/stages/{stage_id}")
def delete_stage(stage_id: int, user=Depends(owner)):
    with conn(write=True) as db:
        if db.execute(
            "SELECT 1 FROM project_statuses WHERE stage_id=? LIMIT 1", (stage_id,)
        ).fetchone():
            raise HTTPException(
                400, detail="This stage is used by a project and cannot be deleted - rename it instead"
            )
        if not db.execute("DELETE FROM stages WHERE id=?", (stage_id,)).rowcount:
            raise HTTPException(404, detail="Stage not found")
    return {"ok": True}


@app.get("/status")
def status_overview(user=Depends(current_user)):
    """One row per active project with its current (latest) status."""
    with conn() as db:
        out = []
        for p in db.execute(
            "SELECT id, name, client, panel_qty FROM projects WHERE status!='complete' ORDER BY id DESC"
        ):
            cur = db.execute(
                "SELECT ps.*, s.name stage FROM project_statuses ps JOIN stages s ON s.id=ps.stage_id "
                "WHERE ps.project_id=? ORDER BY ps.id DESC LIMIT 1",
                (p["id"],),
            ).fetchone()
            row = {k: p[k] for k in ("id", "name", "client", "panel_qty")}
            row["current"] = (
                {k: cur[k] for k in STATUS_FIELDS if k != "version"} if cur else None
            )
            out.append(row)
    return out


@app.get("/status/{project_id}")
def status_detail(project_id: int, user=Depends(current_user)):
    with conn() as db:
        p = active_project(db, project_id)
        return {
            "id": p["id"],
            "name": p["name"],
            "client": p["client"],
            "panel_qty": p["panel_qty"],
            "start_date": p["start_date"],
            "version": p["status_version"],
            "statuses": [
                {k: r[k] for k in STATUS_FIELDS} for r in status_rows(db, project_id)
            ],
            "log": [
                dict(r)
                for r in db.execute(
                    "SELECT l.id, l.stage, l.field, l.old_value, l.new_value, l.remark, l.changed_at, u.name changed_by "
                    "FROM status_log l LEFT JOIN users u ON u.id=l.changed_by "
                    "WHERE l.project_id=? ORDER BY l.id DESC",
                    (project_id,),
                )
            ],
        }


@app.patch("/status/{project_id}")
def update_status_meta(project_id: int, body: StatusMetaIn, user=Depends(owner)):
    start = iso_date(body.start_date, "start date")
    with conn(write=True) as db:
        p = active_project(db, project_id)
        if p["status_version"] != body.version:
            raise stale("project")
        db.execute(
            "UPDATE projects SET panel_qty=?, start_date=?, status_version=status_version+1 WHERE id=?",
            (body.panel_qty, start, project_id),
        )
        for field, new in (("panel_qty", body.panel_qty), ("start_date", start)):
            if p[field] != new:
                log_change(db, user, project_id, field, p[field], new)
    return {"ok": True}


@app.post("/status/{project_id}")
def set_status(project_id: int, body: StatusNewIn, user=Depends(owner)):
    scheduled = iso_date(body.scheduled_date, "date scheduled", required=True)
    prev_finished = iso_date(body.previous_finished, "finish date of the current status")
    with conn(write=True) as db:
        active_project(db, project_id)
        stage = db.execute(
            "SELECT name FROM stages WHERE id=?", (body.stage_id,)
        ).fetchone()
        if not stage:
            raise HTTPException(400, detail="Choose a valid stage")
        rows = status_rows(db, project_id)
        if rows and not rows[-1]["finished_date"]:
            last = rows[-1]
            if not prev_finished:
                raise HTTPException(
                    400, detail=f"Enter the date “{last['stage']}” finished first"
                )
            db.execute(
                "UPDATE project_statuses SET finished_date=?, version=version+1 WHERE id=?",
                (prev_finished, last["id"]),
            )
            log_change(db, user, project_id, "finished_date", None, prev_finished,
                       last["id"], last["stage"])
        cur = db.execute(
            "INSERT INTO project_statuses(project_id,stage_id,scheduled_date,created_at) VALUES(?,?,?,?)",
            (project_id, body.stage_id, scheduled, now_text()),
        )
        log_change(db, user, project_id, "status", rows[-1]["stage"] if rows else None,
                   stage["name"], cur.lastrowid, stage["name"])
        log_change(db, user, project_id, "scheduled_date", None, scheduled,
                   cur.lastrowid, stage["name"])
    return {"ok": True, "id": cur.lastrowid}


def status_entry(db, entry_id):
    row = db.execute(
        "SELECT ps.*, s.name stage, p.status project_status FROM project_statuses ps "
        "JOIN stages s ON s.id=ps.stage_id JOIN projects p ON p.id=ps.project_id WHERE ps.id=?",
        (entry_id,),
    ).fetchone()
    if not row or row["project_status"] == "complete":
        raise HTTPException(404, detail="Status not found")
    return row


@app.put("/status/entries/{entry_id}")
def update_status_entry(entry_id: int, body: StatusEntryIn, user=Depends(owner)):
    new = {f: iso_date(getattr(body, f), FIELD_LABELS[f]) for f in STATUS_DATES}
    if not new["scheduled_date"]:
        raise HTTPException(400, detail="Enter the date scheduled")
    if new["delay2_date"] and not new["delay1_date"]:
        raise HTTPException(400, detail="Fill in delayed date 1 before delayed date 2")
    # A delay date needs a one-line reason; clearing the date clears it.
    for n in ("1", "2"):
        remark = one_line(getattr(body, f"delay{n}_remark"))
        if new[f"delay{n}_date"] and not remark:
            raise HTTPException(400, detail=f"Enter a remark for delayed date {n}")
        new[f"delay{n}_remark"] = remark if new[f"delay{n}_date"] else None
    with conn(write=True) as db:
        old = status_entry(db, entry_id)
        if old["version"] != body.version:
            raise stale("status")
        db.execute(
            "UPDATE project_statuses SET scheduled_date=?, finished_date=?, delay1_date=?, delay1_remark=?, "
            "delay2_date=?, delay2_remark=?, version=version+1 WHERE id=?",
            (new["scheduled_date"], new["finished_date"], new["delay1_date"],
             new["delay1_remark"], new["delay2_date"], new["delay2_remark"], entry_id),
        )
        for f in STATUS_DATES:
            remark_key = {"delay1_date": "delay1_remark", "delay2_date": "delay2_remark"}.get(f)
            remark = new[remark_key] if remark_key else None
            changed = old[f] != new[f] or (remark_key and old[remark_key] != remark)
            if changed:
                log_change(db, user, old["project_id"], f, old[f], new[f],
                           entry_id, old["stage"], remark)
    return {"ok": True}


@app.delete("/status/entries/{entry_id}")
def delete_status_entry(entry_id: int, user=Depends(owner)):
    with conn(write=True) as db:
        old = status_entry(db, entry_id)
        db.execute("DELETE FROM project_statuses WHERE id=?", (entry_id,))
        log_change(db, user, old["project_id"], "removed", old["stage"], None,
                   entry_id, old["stage"])
    return {"ok": True}
