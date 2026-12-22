import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  PackageOpen,
  LogOut,
  Plus,
  Trash2,
  CheckCircle2,
  ChevronRight,
  LockKeyhole,
  ShieldCheck,
  Search,
  X,
  Users,
  EyeOff,
  Pencil,
  Archive,
  BarChart3,
  Receipt,
  Split,
  UserCog,
  Eye,
  Unlock,
  KeyRound,
  ListChecks,
} from "lucide-react";
import "./styles.css";
// Keep authentication same-origin during local development. The Vite proxy
// forwards `/api` to FastAPI, so the browser can persist the Strict session
// cookie and send it back on subsequent requests.
const API = import.meta.env.VITE_API_URL || "/api";
const fmt = (n) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n || 0);
const GST_RATES = [0, 5, 12, 18, 28];
// Same rules as the server: which sections are priced by weight x unit price,
// which need a supplier, and which have no description field.
const BY_WEIGHT = ["fabrication", "busbar"];
const NEEDS_SUPPLIER = ["switchgear"];
const NO_DESCRIPTION = ["switchgear"];
// Starting unit price (₹/kg) for new fabrication and busbar entries; editable.
const DEFAULT_UNIT_PRICE = "155";
// Rupees with paise, for per-kg unit prices.
const fmt2 = (n) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(n || 0);
const gstOf = (amount, rate) => ((amount || 0) * (rate || 0)) / 100;
const labels = {
  fabrication: "Fabrication",
  busbar: "Busbar",
  switchgear: "Switchgear",
};
function App() {
  const [user, setUser] = useState(null),
    [authReady, setAuthReady] = useState(false),
    [projects, setProjects] = useState([]),
    [suppliers, setSuppliers] = useState([]),
    [pid, setPid] = useState(null),
    [tab, setTab] = useState("fabrication"),
    [login, setLogin] = useState({
      email: "",
      password: "",
    }),
    [error, setError] = useState(""),
    [modal, setModal] = useState(""),
    [view, setView] = useState("active"), // home screen: "active" or "archive"
    [page, setPage] = useState("projects"), // "projects", "status", or "report" (owner only)
    [editRec, setEditRec] = useState(null); // purchase being edited, if any
  const owner = user?.role === "owner";
  const api = async (path, opts = {}) => {
    let r = await fetch(API + path, {
      ...opts,
      credentials: "include",
      headers: { "Content-Type": "application/json" },
    });
    let d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = Error(d.detail || `Request failed (${r.status})`);
      err.status = r.status;
      throw err;
    }
    return d;
  };
  const load = async () => {
    try {
      let [p, s] = await Promise.all([api("/projects"), api("/suppliers")]);
      setProjects(p);
      setSuppliers(s);
      setError("");
    } catch (e) {
      setError(e.message);
      // Only a genuine auth failure (expired/invalid session) should sign
      // the user out. A network hiccup or server error here used to nuke
      // a perfectly valid session and silently bounce back to the login
      // screen, which is why login could look like it "didn't work".
      if (e.status === 401) setUser(null);
    }
  };
  useEffect(() => {
    api("/auth/me")
      .then((data) => {
        setUser(data.user);
        return load();
      })
      .catch(() => setUser(null))
      .finally(() => setAuthReady(true));
  }, []);
  // Several people work at once: refresh every 10 s while the tab is visible,
  // and immediately when the user comes back to the tab.
  useEffect(() => {
    if (!user) return;
    const refresh = () => document.visibilityState === "visible" && load();
    const timer = setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [user]);
  const project = projects.find((x) => x.id === pid);
  const shownProjects = projects.filter((p) =>
    view === "archive" ? p.status === "complete" : p.status !== "complete"
  );
  const signIn = async (e) => {
    e.preventDefault();
    try {
      let d = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify(login),
      });
      setUser(d.user);
      await load();
    } catch (e) {
      setError(e.message);
    }
  };
  const logout = async () => {
    await api("/auth/logout", { method: "POST" });
    setUser(null);
    setPid(null);
    setPage("projects");
  };
  if (!authReady) return <div className="login">Loading secure session...</div>;
  if (!user)
    return (
      <div className="login">
        <div className="login-card">
          <div className="brand-mark">
            <PackageOpen size={27} />
          </div>
          <p className="eyebrow">PROJECT PURCHASE</p>
          <h1>Welcome back</h1>
          <p className="muted">Sign in to manage your project purchases.</p>
          <form onSubmit={signIn}>
            <label>
              Email
              <input
                type="email"
                value={login.email}
                onChange={(e) => setLogin({ ...login, email: e.target.value })}
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={login.password}
                onChange={(e) =>
                  setLogin({ ...login, password: e.target.value })
                }
              />
            </label>
            {error && <p className="error">{error}</p>}
            <button className="primary full">
              Sign in <ChevronRight size={17} />
            </button>
          </form>
        </div>
      </div>
    );
  // Add a supplier from inside a purchase/bill form (any user; only the
  // owner can delete suppliers, in the Supplier directory);
  // refreshes the shared list and returns the new supplier.
  const addSupplier = async (name) => {
    const s = await api("/suppliers", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    setSuppliers(await api("/suppliers"));
    return s;
  };
  const change = async (path, method, body) => {
    try {
      await api(path, { method, body: body && JSON.stringify(body) });
    } catch (e) {
      alert(e.message);
    }
    // Reload either way: after a failure (e.g. someone else changed or deleted
    // the record first) this shows the current data instead of a stale copy.
    await load();
  };
  return (
    <>
      <Header user={user} logout={logout} />
      {error && (
        <div className="shell" style={{ padding: "24px 28px 0" }}>
          <div className="notice locked">
            <EyeOff size={19} />
            <span>Couldn't load your data: {error}</span>
            <button
              className="text-btn"
              onClick={() => {
                setError("");
                load();
              }}
            >
              Retry
            </button>
          </div>
        </div>
      )}
      {owner && page === "report" && !project ? (
        <Report api={api} back={() => setPage("projects")} />
      ) : page === "status" && !project ? (
        <StatusPage api={api} owner={owner} back={() => setPage("projects")} />
      ) : !project ? (
        <main className="shell">
          <div className="page-top">
            <div>
              <p className="eyebrow">PROJECTS</p>
              <h1>Purchase overview</h1>
              <p className="muted">
                Select a project to work on its purchase records.
              </p>
            </div>
            <div className="head-actions">
              {owner && (
                <>
                  <button className="soft" onClick={() => setPage("report")}>
                    <BarChart3 size={16} /> Financial report
                  </button>
                  <button className="soft" onClick={() => setModal("employees")}>
                    <UserCog size={16} /> Employees
                  </button>
                </>
              )}
              <button className="soft" onClick={() => setPage("status")}>
                <ListChecks size={16} /> Project status
              </button>
              <button className="soft" onClick={() => setModal("supplier")}>
                <Users size={16} /> {owner ? "Supplier directory" : "Suppliers"}
              </button>
              <button className="soft" onClick={() => setModal("bill")}>
                <Receipt size={16} /> Add bill
              </button>
              {owner && (
                <button className="primary" onClick={() => setModal("project")}>
                  <Plus size={17} /> New project
                </button>
              )}
            </div>
          </div>
          <div className="notice">
            <ShieldCheck size={19} />
            <span>
              {owner
                ? "Owner access — totals, supplier controls and project management are available. Switchgear suppliers are shared across every project."
                : "Choose a project and section to add a new purchase record."}
            </span>
          </div>
          {owner && (
          <div className="tabs view-tabs">
            <button
              className={view === "active" ? "active" : ""}
              onClick={() => setView("active")}
            >
              Active projects ({projects.filter((p) => p.status !== "complete").length})
            </button>
            <button
              className={view === "archive" ? "active" : ""}
              onClick={() => setView("archive")}
            >
              <Archive size={15} /> Archive (
              {projects.filter((p) => p.status === "complete").length})
            </button>
          </div>
          )}
          <div className="projects">
            {!shownProjects.length && (
              <div className="empty">
                {view === "archive" ? <Archive size={30} /> : <PackageOpen size={30} />}
                <h3>
                  {view === "archive" ? "No archived projects" : "No active projects"}
                </h3>
                <p>
                  {view === "archive"
                    ? "Projects marked as complete will appear here."
                    : "Create a new project to get started."}
                </p>
              </div>
            )}
            {shownProjects.map((p) => (
              <button
                className="project-card"
                key={p.id}
                onClick={() => {
                  setPid(p.id);
                  setTab("fabrication");
                }}
              >
                <div className="project-icon">
                  <PackageOpen size={22} />
                </div>
                <div className="project-info">
                  <h3>{p.name}</h3>
                  <p>{p.client}</p>
                  <span
                    className={
                      "pill " + (p.status === "complete" ? "complete" : "")
                    }
                  >
                    {p.status === "complete" ? "Completed" : "In progress"}
                  </span>
                </div>
                {owner && (
                  <div className="project-stats">
                    <div>
                      <small>Expenditure</small>
                      <b>{fmt(p.expenditure)}</b>
                    </div>
                    <div>
                      <small>PO value</small>
                      <b>{p.po_value ? fmt(p.po_value) : "—"}</b>
                    </div>
                    <div>
                      <small>Actual P/L</small>
                      {p.po_value ? (
                        <b className={p.actual_pl < 0 ? "loss" : "profit"}>
                          {p.actual_pl > 0 ? "+" : ""}
                          {((p.actual_pl / p.po_value) * 100).toFixed(1)}%
                        </b>
                      ) : (
                        <b className="na" title="Set a PO value to see P/L">—</b>
                      )}
                    </div>
                  </div>
                )}
                <ChevronRight className="arrow" />
              </button>
            ))}
          </div>
        </main>
      ) : (
        <Project
          project={project}
          owner={owner}
          suppliers={suppliers}
          tab={tab}
          setTab={setTab}
          back={() => setPid(null)}
          open={setModal}
          edit={(r) => {
            setEditRec(r);
            setModal("purchase");
          }}
          change={change}
        />
      )}{" "}
      {modal === "project" && (
        <ProjectModal
          close={() => setModal("")}
          save={async (x) => {
            await change("/projects", "POST", x);
            setModal("");
          }}
        />
      )}
      {modal === "supplier" && (
        <SupplierModal
          suppliers={suppliers}
          close={() => setModal("")}
          change={change}
          canDelete={owner}
        />
      )}{" "}
      {modal === "employees" && owner && (
        <EmployeesModal api={api} close={() => setModal("")} />
      )}
      {modal === "bill" && (
        <BillModal
          projects={projects}
          suppliers={suppliers}
          addSupplier={addSupplier}
          api={api}
          close={() => setModal("")}
          saved={async () => {
            setModal("");
            await load();
          }}
        />
      )}
      {modal === "purchase" && (
        <PurchaseModal
          section={tab}
          suppliers={suppliers}
          addSupplier={addSupplier}
          record={editRec}
          close={() => {
            setModal("");
            setEditRec(null);
          }}
          save={async (x) => {
            if (editRec) await change(`/purchases/${editRec.id}`, "PUT", x);
            else await change(`/projects/${pid}/purchases/${tab}`, "POST", x);
            setModal("");
            setEditRec(null);
          }}
        />
      )}
    </>
  );
}
function Header({ user, logout }) {
  return (
    <header>
      <div className="logo">
        <span>
          <PackageOpen size={21} />
        </span>
        Project Purchase
      </div>
      <div className="user">
        <div className="avatar">
          {user.name
            .split(" ")
            .map((x) => x[0])
            .join("")}
        </div>
        <div>
          <b>{user.name}</b>
          <small>{user.role === "owner" ? "Owner" : "Employee"}</small>
        </div>
        <button title="Log out" onClick={logout}>
          <LogOut size={18} />
        </button>
      </div>
    </header>
  );
}
function Project({
  project,
  owner,
  suppliers,
  tab,
  setTab,
  back,
  open,
  edit,
  change,
}) {
  const archived = project.status === "complete";
  const [filter, setFilter] = useState("all"),
    records = owner ? project.sections?.[tab] || [] : [];
  const shown =
    NEEDS_SUPPLIER.includes(tab) && filter !== "all"
      ? records.filter((x) => x.supplier_id === Number(filter))
      : records;
  return (
    <main className="shell">
      <button className="back" onClick={back}>
        ← {archived ? "Archive" : "All projects"}
      </button>
      <div className="detail-head">
        <div>
          <p className="eyebrow">{project.client}</p>
          <h1>{project.name}</h1>
          <span
            className={
              "pill " + (project.status === "complete" ? "complete" : "")
            }
          >
            {project.status === "complete" ? "Completed" : "In progress"}
          </span>
        </div>
        {owner && (
          <div className="head-actions">
            {project.status === "active" && (
              <button
                className="soft"
                onClick={() =>
                  change(`/projects/${project.id}/complete`, "PATCH")
                }
              >
                <CheckCircle2 size={16} /> Complete project
              </button>
            )}
            {!archived && (
              <button
                className="danger-soft"
                onClick={() =>
                  confirm("Delete this project?") &&
                  change(`/projects/${project.id}`, "DELETE").then(back)
                }
              >
                <Trash2 size={16} /> Delete
              </button>
            )}
          </div>
        )}
      </div>
      {archived && (
        <div className="notice locked">
          <Archive size={19} />
          <span>
            This project is archived. Purchases can still be added and edited,
            but neither the project nor its purchases can be deleted.
          </span>
        </div>
      )}
      {owner && <Financials project={project} change={change} />}
      <div className="tabs">
        {Object.entries(labels).map(([id, n]) => (
          <button
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
            key={id}
          >
            {n}
          </button>
        ))}
      </div>
      {NEEDS_SUPPLIER.includes(tab) && owner && (
        <div className="supplier-bar">
          <div className="supplier-filter">
            <SupplierPicker
              suppliers={suppliers}
              value={filter}
              onChange={setFilter}
              allowAll
              required={false}
            />
          </div>
          {filter !== "all" && (
            <div className="subtotal">
              Subtotal:{" "}
              <strong>{fmt(shown.reduce((a, x) => a + x.price, 0))}</strong>
            </div>
          )}
          <button className="text-btn" onClick={() => open("supplier")}>
            <Users size={16} /> Manage suppliers
          </button>
        </div>
      )}
      <section className="records">
        <div className="records-head">
          <div>
            <h2>{labels[tab]} purchases</h2>
            <p>
              {owner
                ? "Track invoices and purchase amounts."
                : "Record a new purchase for this project section."}
            </p>
          </div>
          <button className="primary" onClick={() => open("purchase")}>
            <Plus size={17} /> Add purchase
          </button>
        </div>
        {!owner ? (
          <div className="empty locked-empty">
            <PackageOpen size={27} />
            <h3>Ready for your next entry</h3>
            <p>
              Use “Add purchase” to record a new {labels[tab].toLowerCase()}{" "}
              item.
            </p>
          </div>
        ) : shown.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice no.</th>
                  <th>Date</th>
                  {!NO_DESCRIPTION.includes(tab) && <th>Description</th>}
                  {BY_WEIGHT.includes(tab) && (
                    <>
                      <th className="right">Weight (kg)</th>
                      <th className="right">Unit price (₹/kg)</th>
                    </>
                  )}
                  {NEEDS_SUPPLIER.includes(tab) && <th>Supplier</th>}
                  <th className="right">Amount (excl. GST)</th>
                  <th className="right">GST</th>
                  <th className="right">Handling &amp; transport</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <b>{r.invoice}</b>
                      {r.split && (
                        <span
                          className="split-tag"
                          title="Part of a bill split across several projects"
                        >
                          <Split size={11} /> Split bill
                        </span>
                      )}
                    </td>
                    <td>{r.date}</td>
                    {!NO_DESCRIPTION.includes(tab) && <td>{r.name}</td>}
                    {BY_WEIGHT.includes(tab) && (
                      <>
                        <td className="right">{r.weight || "—"}</td>
                        <td className="right">
                          {r.unit_price != null ? fmt2(r.unit_price) : "—"}
                        </td>
                      </>
                    )}
                    {NEEDS_SUPPLIER.includes(tab) && (
                      <td>
                        {r.supplier ? (
                          <span className="supplier-tag">{r.supplier}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                    <td className="right amount">{fmt(r.price)}</td>
                    <td className="right gst-cell">
                      {fmt(gstOf(r.price, r.gst_rate))}
                      <small>{r.gst_rate}%</small>
                    </td>
                    <td className="right">
                      {r.handling_charges ? fmt(r.handling_charges) : "—"}
                    </td>
                    <td className="row-actions">
                      <button
                        className="icon-edit"
                        title="Edit purchase"
                        onClick={() => edit(r)}
                      >
                        <Pencil size={16} />
                      </button>
                      {!archived && (
                        <button
                          className="icon-danger"
                          title="Delete purchase"
                          onClick={() =>
                            confirm("Delete purchase?") &&
                            change(`/purchases/${r.id}`, "DELETE")
                          }
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="table-total">
              Section total{" "}
              <strong>{fmt(shown.reduce((a, x) => a + x.price, 0))}</strong>
              <span className="gst-total">
                + GST{" "}
                {fmt(shown.reduce((a, x) => a + gstOf(x.price, x.gst_rate), 0))}
              </span>
              <span className="gst-total">
                Handling &amp; transport{" "}
                {fmt(shown.reduce((a, x) => a + (x.handling_charges || 0), 0))}
              </span>
            </div>
          </div>
        ) : (
          <div className="empty">
            <PackageOpen size={30} />
            <h3>No purchases yet</h3>
            <p>Add the first {tab} purchase to this project.</p>
          </div>
        )}
      </section>
    </main>
  );
}
const pct = (part, whole) =>
  whole ? `${((part / whole) * 100).toFixed(1)}% of PO` : "No PO value set";
function PLValue({ value, po }) {
  const loss = value < 0;
  return (
    <>
      <b className={loss ? "loss" : "profit"}>{fmt(value)}</b>
      <small className={loss ? "loss" : "profit"}>
        {loss ? "Loss" : "Profit"} · {pct(value, po)}
      </small>
    </>
  );
}
function Financials({ project, change }) {
  const round2 = (n) => String(Math.round(n * 100) / 100);
  // Expected P/L defaults to 20% of the PO value until one is entered.
  const DEFAULT_PL_PCT = 20;
  const initial = () => ({
    po_value: project.po_value || "",
    expected_pl: project.expected_pl
      ? project.expected_pl
      : project.po_value
        ? round2((project.po_value * DEFAULT_PL_PCT) / 100)
        : "",
    expected_pct:
      project.po_value && project.expected_pl
        ? round2((project.expected_pl / project.po_value) * 100)
        : project.expected_pl
          ? ""
          : String(DEFAULT_PL_PCT),
    // which expected P/L input was typed in last: "rs" or "pct". With no
    // expected P/L yet, the 20% default is kept as the PO value is typed.
    plMode: project.expected_pl ? "rs" : "pct",
    // Version of the data this edit started from; frozen while editing (the
    // effect below only resets when not editing) so the server can refuse the
    // save if someone else changed the project in the meantime.
    version: project.version,
    invoice_date: project.invoice_date || "",
    po_gst_rate: project.po_gst_rate ?? 18,
  });
  const [editing, setEditing] = useState(false),
    [v, setV] = useState(initial);
  // Keep the ₹ and % expected P/L inputs in step. When the PO value changes,
  // the input typed in last is kept and the other one is recalculated.
  const sync = (next) => {
    const po = +next.po_value || 0;
    if (next.plMode === "pct") {
      next.expected_pl =
        next.expected_pct === "" ? "" : round2((po * +next.expected_pct) / 100);
    } else {
      next.expected_pct =
        next.expected_pl === "" || !po
          ? ""
          : round2((+next.expected_pl / po) * 100);
    }
    setV(next);
  };
  useEffect(() => {
    if (!editing) setV(initial());
  }, [project, editing]);
  const po = editing ? +v.po_value || 0 : project.po_value;
  // Not yet set: show the 20% default, the same figure the edit form starts with.
  const expected = editing
    ? +v.expected_pl || 0
    : project.expected_pl || (project.po_value * DEFAULT_PL_PCT) / 100;
  const actual = po - project.expenditure;
  const save = async (e) => {
    e.preventDefault();
    await change(`/projects/${project.id}/financials`, "PATCH", {
      po_value: +v.po_value || 0,
      expected_pl: +v.expected_pl || 0,
      invoice_date: v.invoice_date || null,
      po_gst_rate: +v.po_gst_rate,
      version: v.version,
    });
    setEditing(false);
  };
  return (
    <form className="financials" onSubmit={save}>
      <div className="financials-head">
        <h2>Financials</h2>
        {editing ? (
          <div className="head-actions">
            <button type="button" className="soft" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button className="primary">Save</button>
          </div>
        ) : (
          <button type="button" className="soft" onClick={() => setEditing(true)}>
            <Pencil size={15} /> Edit
          </button>
        )}
      </div>
      <div className="fin-grid">
        <div className="fin-card">
          <small>Purchase order value</small>
          {editing ? (
            <>
              <input
                type="number"
                min="0"
                step="any"
                placeholder="₹ excl. GST"
                value={v.po_value}
                onChange={(e) => sync({ ...v, po_value: e.target.value })}
              />
              <label className="gst-select">
                GST
                <select
                  value={v.po_gst_rate}
                  onChange={(e) => setV({ ...v, po_gst_rate: e.target.value })}
                >
                  {GST_RATES.map((g) => (
                    <option key={g} value={g}>
                      {g}%
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <b>{fmt(project.po_value)}</b>
              <small className="hint">
                excl. GST · + {project.po_gst_rate}% GST{" "}
                {fmt(gstOf(project.po_value, project.po_gst_rate))}
              </small>
            </>
          )}
        </div>
        <div className="fin-card">
          <small>Expected profit / loss</small>
          {editing ? (
            <>
              <div className="pl-inputs">
                <label className="unit-input">
                  <span>₹</span>
                  <input
                    type="number"
                    step="any"
                    value={v.expected_pl}
                    onChange={(e) =>
                      sync({ ...v, expected_pl: e.target.value, plMode: "rs" })
                    }
                  />
                </label>
                <label className="unit-input">
                  <input
                    type="number"
                    step="any"
                    disabled={!(+v.po_value)}
                    title={+v.po_value ? "" : "Enter a PO value first"}
                    value={v.expected_pct}
                    onChange={(e) =>
                      sync({ ...v, expected_pct: e.target.value, plMode: "pct" })
                    }
                  />
                  <span>%</span>
                </label>
              </div>
              <small className="hint">Negative for a loss · % is of PO value</small>
            </>
          ) : (
            <PLValue value={expected} po={po} />
          )}
        </div>
        <div className="fin-card">
          <small>Date of PO</small>
          {editing ? (
            <input
              type="date"
              value={v.invoice_date}
              onChange={(e) => setV({ ...v, invoice_date: e.target.value })}
            />
          ) : (
            <b>{project.invoice_date || "—"}</b>
          )}
        </div>
        <div className="fin-card auto">
          <small>Expenditure</small>
          <b>{fmt(project.expenditure)}</b>
          <small className="hint">
            Fabrication + busbar + switchgear + handling &amp; transport +
            labour
          </small>
        </div>
        <div className="fin-card auto">
          <small>Labour ({project.labour_pct}%)</small>
          <b>{fmt(project.labour_total)}</b>
          <small className="hint">
            {project.labour_pct}% of purchases · included in expenditure
          </small>
        </div>
        <div className="fin-card auto">
          <small>Actual profit / loss</small>
          <PLValue value={actual} po={po} />
        </div>
      </div>
    </form>
  );
}
// Group a month's purchase invoices by project (largest spend first), with
// per-project subtotals.
const byProject = (items) => {
  const groups = {};
  for (const r of items) {
    const g = (groups[r.project_id] ||= {
      project_id: r.project_id,
      project: r.project,
      items: [],
      cost: 0,
      gst: 0,
    });
    g.items.push(r);
    g.cost += r.cost;
    g.gst += r.gst;
  }
  return Object.values(groups).sort((a, b) => b.cost - a.cost);
};
// Validated categorical palette, slots 1-7 in fixed order; anything past the
// 7th project folds into a neutral "Other" rather than a generated hue.
const PIE_COLORS = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
];
const OTHER_COLOR = "#a3afb3";
// Two groups of chart views: how expenditure splits, and how PO value
// splits (with profit margins).
const PIE_VIEW_GROUPS = [
  {
    label: "Expenditure",
    views: {
      project: "By project",
      client: "By client",
      section: "Fab / Busbar / Switchgear / Labour",
    },
  },
  {
    label: "PO value",
    views: {
      "po-project": "By project",
      "po-client": "By client",
    },
  },
];
const SECTION_COLORS = {
  fabrication: PIE_COLORS[0],
  busbar: PIE_COLORS[1],
  switchgear: PIE_COLORS[2],
  labour: PIE_COLORS[3],
};
// A purchase's share of expenditure: its cost (amount + handling) + labour.
const spendOf = (x) => x.cost + (x.labour || 0);
// Sum `value(item)` per `key(item)`, largest first.
const groupBy = (list, key, name, value) => {
  const out = {};
  for (const x of list) {
    const k = key(x);
    (out[k] ||= { id: k, name: name(x), value: 0, items: [] }).value += value(x);
    out[k].items.push(x);
  }
  return Object.values(out).sort((a, b) => b.value - a.value);
};
// Turn groups into coloured slices. Colours follow the entity (assigned by
// its whole-year rank, so they don't change between months); past the 7th,
// entities fold into a neutral "Other".
const toParts = (groups, yearGroups, noun) => {
  const colorOf = Object.fromEntries(
    yearGroups.slice(0, PIE_COLORS.length).map((g, i) => [g.id, PIE_COLORS[i]])
  );
  const named = groups.filter((g) => colorOf[g.id]);
  const rest = groups.filter((g) => !colorOf[g.id]);
  return [
    ...named.map((g) => ({ ...g, color: colorOf[g.id] })),
    ...(rest.length
      ? [
          {
            id: "__other",
            name: `Other (${rest.length} ${noun}${rest.length > 1 ? "s" : ""})`,
            value: rest.reduce((a, g) => a + g.value, 0),
            items: rest.flatMap((g) => g.items),
            color: OTHER_COLOR,
          },
        ]
      : []),
  ];
};
const marginPct = (po, cost) => (po ? ((po - cost) / po) * 100 : 0);
function ExpenditurePie({ period, items, yearItems, invoices, yearInvoices, onClear, labourPct }) {
  const [hover, setHover] = useState(null),
    [view, setView] = useState("project");
  let parts;
  if (view === "project") {
    const g = (l) => groupBy(l, (x) => x.project_id, (x) => x.project, spendOf);
    parts = toParts(g(items), g(yearItems), "project");
  } else if (view === "client") {
    const g = (l) => groupBy(l, (x) => x.client, (x) => x.client, spendOf);
    parts = toParts(g(items), g(yearItems), "client");
  } else if (view === "section") {
    const sums = groupBy(items, (x) => x.section, (x) => labels[x.section], (x) => x.cost);
    parts = [
      ...Object.keys(labels).map((id) => ({
        id,
        name: labels[id],
        value: sums.find((x) => x.id === id)?.value || 0,
        color: SECTION_COLORS[id],
      })),
      {
        id: "labour",
        name: `Labour (${labourPct}%)`,
        value: items.reduce((a, x) => a + (x.labour || 0), 0),
        color: SECTION_COLORS.labour,
      },
    ];
  } else {
    // PO value views: slices are the PO value of projects invoiced in the
    // period, per project or per client; the legend shows the margin =
    // (PO value - expenditure) / PO value.
    const byClient = view === "po-client";
    const g = (l) =>
      groupBy(
        l.filter((x) => x.po_value > 0),
        (x) => (byClient ? x.client : x.project_id),
        (x) => (byClient ? x.client : x.project),
        (x) => x.po_value
      );
    parts = toParts(g(invoices), g(yearInvoices), byClient ? "client" : "project").map((p) => {
      const cost = p.items.reduce((a, x) => a + x.expenditure, 0);
      return { ...p, cost, margin: marginPct(p.value, cost) };
    });
  }
  const isMargin = view.startsWith("po-");
  const total = parts.reduce((a, x) => a + x.value, 0);
  const totalCost = isMargin ? parts.reduce((a, x) => a + x.cost, 0) : 0;
  const R = 90,
    r = 56,
    C = 100; // outer radius, inner radius, centre (viewBox 200x200)
  const point = (rad, a) => [C + rad * Math.sin(a), C - rad * Math.cos(a)];
  let angle = 0;
  const slices = parts
    .filter((x) => x.value > 0)
    .map((x) => {
      const a0 = angle,
        a1 = angle + (x.value / total) * 2 * Math.PI;
      angle = a1;
      if (a1 - a0 >= 2 * Math.PI - 1e-9) return { ...x, full: true };
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const [x0, y0] = point(R, a0),
        [x1, y1] = point(R, a1),
        [x2, y2] = point(r, a1),
        [x3, y3] = point(r, a0);
      return {
        ...x,
        d: `M${x0} ${y0}A${R} ${R} 0 ${big} 1 ${x1} ${y1}L${x2} ${y2}A${r} ${r} 0 ${big} 0 ${x3} ${y3}Z`,
      };
    });
  const pct = (v) => (total ? ((v / total) * 100).toFixed(1) + "%" : "0%");
  const signedPct = (m) => (
    <span className={m < 0 ? "loss" : "profit"}>
      {m > 0 ? "+" : ""}
      {m.toFixed(1)}%
    </span>
  );
  const active = parts.find((x) => x.id === hover);
  const short = (n) => (n.length > 22 ? n.slice(0, 21) + "…" : n);
  const subtitle = {
    project: "Expenditure by project",
    client: "Expenditure by client",
    section: "Expenditure by section",
    "po-project": "PO value of projects with a PO dated in this period, with each project's profit margin",
    "po-client": "PO value of projects with a PO dated in this period, per client, with each client's profit margin",
  }[view];
  return (
    <section className="pie-card">
      <div className="pie-head">
        <div>
          <h2>{isMargin ? "PO value & profit margins" : "Expenditure split"}</h2>
          <p className="muted">
            {subtitle} · {period}
            {isMargin
              ? " · margin = (PO value − project expenditure) ÷ PO value"
              : ` · includes handling & transport and ${labourPct}% labour, excludes GST`}
          </p>
        </div>
        {onClear && (
          <button className="soft" onClick={onClear}>
            Show whole financial year
          </button>
        )}
      </div>
      <div className="pie-view-groups">
        {PIE_VIEW_GROUPS.map((group) => (
          <div className="pie-view-group" key={group.label}>
            <span className="pie-view-label">{group.label}</span>
            <div className="pie-views" role="tablist" aria-label={group.label}>
              {Object.entries(group.views).map(([id, n]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={view === id}
                  className={view === id ? "active" : ""}
                  onClick={() => {
                    setView(id);
                    setHover(null);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {!total ? (
        <p className="muted pie-empty">
          {isMargin
            ? `No projects have a PO dated in ${period}. A project appears here once its PO value and date of PO are set.`
            : `No expenditure recorded for ${period}.`}
        </p>
      ) : (
        <div className="pie-body">
          <svg
            viewBox="0 0 200 200"
            className="pie"
            role="img"
            aria-label={`${subtitle}, ${period}: ${parts
              .map((x) => `${x.name} ${fmt(x.value)} (${pct(x.value)})`)
              .join(", ")}`}
            onMouseLeave={() => setHover(null)}
          >
            {slices.map((x) =>
              x.full ? (
                <circle
                  key={x.id}
                  cx={C}
                  cy={C}
                  r={(R + r) / 2}
                  fill="none"
                  stroke={x.color}
                  strokeWidth={R - r}
                  onMouseEnter={() => setHover(x.id)}
                />
              ) : (
                <path
                  key={x.id}
                  d={x.d}
                  fill={x.color}
                  className={hover && hover !== x.id ? "dim" : ""}
                  onMouseEnter={() => setHover(x.id)}
                />
              )
            )}
            <text x={C} y={C - 12} className="pie-total-label">
              {active ? short(active.name) : isMargin ? "Total PO value" : "Total"}
            </text>
            <text x={C} y={C + 7} className="pie-total">
              {fmt(active ? active.value : total)}
            </text>
            {isMargin && (
              <text
                x={C}
                y={C + 25}
                className={
                  "pie-total-label " +
                  ((active ? active.margin : marginPct(total, totalCost)) < 0
                    ? "loss-fill"
                    : "profit-fill")
                }
              >
                {(active ? active.margin : marginPct(total, totalCost)).toFixed(1)}%
                margin
              </text>
            )}
          </svg>
          <ul className={"pie-legend" + (isMargin ? " with-margin" : "")}>
            {isMargin && (
              <li className="pie-legend-head">
                <i />
                <span>{view === "po-client" ? "Client" : "Project"}</span>
                <span className="pie-amt">PO value</span>
                <span className="pie-amt">Expenditure</span>
                <span className="pie-pct">Margin</span>
              </li>
            )}
            {parts.map((x) => (
              <li
                key={x.id}
                className={hover === x.id ? "on" : hover ? "dim" : ""}
                onMouseEnter={() => setHover(x.id)}
                onMouseLeave={() => setHover(null)}
              >
                <i style={{ background: x.color }} />
                <span className="pie-name" title={x.name}>
                  {x.name}
                </span>
                <span className="pie-amt">{fmt(x.value)}</span>
                {isMargin && <span className="pie-amt">{fmt(x.cost)}</span>}
                <span className="pie-pct">
                  {isMargin ? signedPct(x.margin) : pct(x.value)}
                </span>
              </li>
            ))}
            <li className="pie-sum">
              <i />
              <span className="pie-name">Total</span>
              <span className="pie-amt">{fmt(total)}</span>
              {isMargin && <span className="pie-amt">{fmt(totalCost)}</span>}
              <span className="pie-pct">
                {isMargin ? signedPct(marginPct(total, totalCost)) : "100%"}
              </span>
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}
const monthName = (ym) =>
  new Date(ym + "-01T00:00:00").toLocaleString("en-IN", {
    month: "long",
    year: "numeric",
  });
// Indian financial year starting in April of `y`: 2025 -> "FY 2025–26".
const fyName = (y) => `FY ${y}–${String((y + 1) % 100).padStart(2, "0")}`;
function Report({ api, back }) {
  const [year, setYear] = useState(null),
    [data, setData] = useState(null),
    [error, setError] = useState(""),
    [open, setOpen] = useState(null); // month whose details are shown
  useEffect(() => {
    api("/reports/monthly" + (year ? `?fy=${year}` : ""))
      .then((d) => {
        setData(d);
        setError("");
      })
      .catch((e) => setError(e.message));
  }, [year]);
  const signed = (n, cls = true) => (
    <span className={cls ? (n < 0 ? "loss" : n > 0 ? "profit" : "") : ""}>
      {fmt(n)}
    </span>
  );
  const detail = data?.months.find((m) => m.month === open);
  return (
    <main className="shell report">
      <button className="back" onClick={back}>
        ← All projects
      </button>
      <div className="page-top">
        <div>
          <p className="eyebrow">OWNER ONLY</p>
          <h1>Financial report</h1>
          <p className="muted">
            Monthly purchases, PO value and GST by financial year (April –
            March). Amounts exclude GST; purchases include their handling &amp;
            transport charges and count in their invoice month; expenditure
            adds {data ? data.labour_pct : 12}% labour on top of purchases; a
            project’s PO value counts in the month of its PO date.
          </p>
        </div>
        {data && (
          <select
            className="year-select"
            value={data.fy}
            onChange={(e) => {
              setYear(+e.target.value);
              setOpen(null);
            }}
          >
            {data.years.map((y) => (
              <option key={y} value={y}>
                {fyName(y)}
              </option>
            ))}
          </select>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {data && (
        <>
          <div className="fin-grid report-summary">
            <div className="fin-card">
              <small>Expenditure {fyName(data.fy)}</small>
              <b>{fmt(data.totals.expenditure)}</b>
              <small className="hint">
                Purchases {fmt(data.totals.purchases)} + labour (
                {data.labour_pct}%) {fmt(data.totals.labour)}
              </small>
            </div>
            <div className="fin-card">
              <small>PO value {fyName(data.fy)}</small>
              <b>{fmt(data.totals.invoiced)}</b>
            </div>
            <div className="fin-card">
              <small>Net (PO value − expenditure)</small>
              <b>{signed(data.totals.net)}</b>
            </div>
            <div className="fin-card">
              <small>Net GST payable</small>
              <b>{fmt(data.totals.net_gst)}</b>
              <small className="hint">
                Output {fmt(data.totals.output_gst)} − input{" "}
                {fmt(data.totals.input_gst)}
              </small>
            </div>
          </div>
          <ExpenditurePie
            period={detail ? monthName(detail.month) : fyName(data.fy)}
            labourPct={data.labour_pct}
            items={
              detail
                ? detail.purchase_items
                : data.months.flatMap((m) => m.purchase_items)
            }
            yearItems={data.months.flatMap((m) => m.purchase_items)}
            invoices={
              detail
                ? detail.invoice_items
                : data.months.flatMap((m) => m.invoice_items)
            }
            yearInvoices={data.months.flatMap((m) => m.invoice_items)}
            onClear={detail ? () => setOpen(null) : null}
          />
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="right">Fabrication</th>
                  <th className="right">Busbar</th>
                  <th className="right">Switchgear</th>
                  <th className="right">Purchases</th>
                  <th className="right">Labour {data.labour_pct}%</th>
                  <th className="right">Expenditure</th>
                  <th className="right">Input GST</th>
                  <th className="right">PO value</th>
                  <th className="right">Output GST</th>
                  <th className="right">Net</th>
                  <th className="right">Net GST</th>
                </tr>
              </thead>
              <tbody>
                {data.months.map((m) => {
                  const empty =
                    !m.purchase_items.length && !m.invoice_items.length;
                  return (
                    <tr
                      key={m.month}
                      className={
                        (empty ? "empty-row " : "clickable ") +
                        (open === m.month ? "selected" : "")
                      }
                      onClick={() =>
                        !empty && setOpen(open === m.month ? null : m.month)
                      }
                    >
                      <td>
                        <b>{monthName(m.month)}</b>
                      </td>
                      <td className="right">{fmt(m.fabrication)}</td>
                      <td className="right">{fmt(m.busbar)}</td>
                      <td className="right">{fmt(m.switchgear)}</td>
                      <td className="right">{fmt(m.purchases)}</td>
                      <td className="right">{fmt(m.labour)}</td>
                      <td className="right">
                        <b>{fmt(m.expenditure)}</b>
                      </td>
                      <td className="right">{fmt(m.input_gst)}</td>
                      <td className="right">
                        <b>{fmt(m.invoiced)}</b>
                      </td>
                      <td className="right">{fmt(m.output_gst)}</td>
                      <td className="right">{signed(m.net)}</td>
                      <td className="right">{fmt(m.net_gst)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    <b>Total {fyName(data.fy)}</b>
                  </td>
                  <td className="right">{fmt(data.totals.fabrication)}</td>
                  <td className="right">{fmt(data.totals.busbar)}</td>
                  <td className="right">{fmt(data.totals.switchgear)}</td>
                  <td className="right">{fmt(data.totals.purchases)}</td>
                  <td className="right">{fmt(data.totals.labour)}</td>
                  <td className="right">{fmt(data.totals.expenditure)}</td>
                  <td className="right">{fmt(data.totals.input_gst)}</td>
                  <td className="right">{fmt(data.totals.invoiced)}</td>
                  <td className="right">{fmt(data.totals.output_gst)}</td>
                  <td className="right">{signed(data.totals.net)}</td>
                  <td className="right">{fmt(data.totals.net_gst)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="muted small-note">
            Click a month to see its purchases and POs, and its expenditure
            split in the chart above.
          </p>
          {detail && (
            <section className="records">
              <h2>{monthName(detail.month)}</h2>
              {!!detail.invoice_items.length && (
                <div className="table-wrap report-detail">
                  <table>
                    <thead>
                      <tr>
                        <th>PO date</th>
                        <th>Project</th>
                        <th>Client</th>
                        <th className="right">PO value</th>
                        <th className="right">GST</th>
                        <th className="right">Total incl. GST</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.invoice_items.map((r) => (
                        <tr key={r.project_id}>
                          <td>{r.date}</td>
                          <td>
                            <b>{r.project}</b>
                          </td>
                          <td>{r.client}</td>
                          <td className="right">{fmt(r.po_value)}</td>
                          <td className="right gst-cell">
                            {fmt(r.gst)}
                            <small>{r.gst_rate}%</small>
                          </td>
                          <td className="right">{fmt(r.po_value + r.gst)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {!!detail.purchase_items.length && (
                <div className="table-wrap report-detail">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Invoice no.</th>
                        <th>Section</th>
                        <th>Description</th>
                        <th className="right" title="Purchase amount + handling &amp; transport">Cost</th>
                        <th className="right">GST</th>
                        <th className="right">Total incl. GST</th>
                      </tr>
                    </thead>
                    {byProject(detail.purchase_items).map((g) => (
                      <tbody key={g.project_id} className="project-group">
                        <tr className="group-head">
                          <td colSpan={4}>
                            <b>{g.project}</b>
                            <small>
                              {g.items.length} invoice{g.items.length > 1 ? "s" : ""}
                            </small>
                          </td>
                          <td className="right">{fmt(g.cost)}</td>
                          <td className="right">{fmt(g.gst)}</td>
                          <td className="right">{fmt(g.cost + g.gst)}</td>
                        </tr>
                        {g.items.map((r) => (
                          <tr key={r.id}>
                            <td>{r.date}</td>
                            <td>
                              <b>{r.invoice}</b>
                            </td>
                            <td>{labels[r.section]}</td>
                            <td>
                              {r.name}
                              {r.supplier && (
                                <span className="supplier-tag">{r.supplier}</span>
                              )}
                            </td>
                            <td className="right">{fmt(r.cost)}</td>
                            <td className="right gst-cell">
                              {fmt(r.gst)}
                              <small>{r.gst_rate}%</small>
                            </td>
                            <td className="right">{fmt(r.cost + r.gst)}</td>
                          </tr>
                        ))}
                      </tbody>
                    ))}
                  </table>
                </div>
              )}
              <div className="month-totals">
                <h3>{monthName(detail.month)} · overall figures</h3>
                <div className="month-grid">
                  {[
                    ["Fabrication", detail.fabrication],
                    ["Busbar", detail.busbar],
                    ["Switchgear", detail.switchgear],
                    ["Purchases", detail.purchases],
                    [`Labour (${data.labour_pct}%)`, detail.labour],
                    ["Expenditure", detail.expenditure, "strong"],
                    ["Input GST", detail.input_gst],
                    ["PO value", detail.invoiced, "strong"],
                    ["Output GST", detail.output_gst],
                    ["Net (PO value − expenditure)", detail.net, "signed"],
                    ["Net GST payable", detail.net_gst],
                  ].map(([name, value, kind]) => (
                    <div key={name} className={"month-fig " + (kind || "")}>
                      <small>{name}</small>
                      <b
                        className={
                          kind === "signed"
                            ? value < 0
                              ? "loss"
                              : value > 0
                                ? "profit"
                                : ""
                            : ""
                        }
                      >
                        {fmt(value)}
                      </b>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}
// Money is compared in paise (integers) so splits add up exactly, with no
// floating-point drift.
const paise = (x) => Math.round((+x || 0) * 100);
const rupees = (p) => String(p / 100);
// Exact decimal text -> integer units (kg -> grams with places=3, ₹ -> paise
// with places=2), rounded half-up; same rule as the server. NaN if invalid.
const toUnits = (value, places) => {
  const t = String(value ?? "").replace(/,/g, "").trim();
  if (!/^\d*\.?\d*$/.test(t) || !/\d/.test(t)) return NaN;
  const [int, frac = ""] = t.split(".");
  let n = Number((int || "0") + (frac + "0".repeat(places)).slice(0, places));
  if (frac.length > places && frac[places] >= "5") n += 1;
  return n;
};
// Fabrication amount in paise = weight (kg) x unit price (₹/kg), worked in
// whole grams and paise exactly as the server does. NaN until both are valid.
const fabPaise = (weight, unitPrice) => {
  const g = toUnits(weight, 3),
    u = toUnits(unitPrice, 2);
  return g > 0 && u > 0 ? Math.floor((g * u + 500) / 1000) : NaN;
};
// Weight + unit price inputs with the calculated amount, for fabrication.
function FabFields({ v, setV }) {
  const amount = fabPaise(v.weight, v.unit_price);
  return (
    <>
      <label>
        Weight (kg)
        <input
          required
          type="number"
          min="0.001"
          step="0.001"
          value={v.weight}
          onChange={(e) => setV({ ...v, weight: e.target.value })}
        />
      </label>
      <label>
        Unit price (₹ per kg, excl. GST)
        <input
          required
          type="number"
          min="0.01"
          step="0.01"
          value={v.unit_price}
          onChange={(e) => setV({ ...v, unit_price: e.target.value })}
        />
      </label>
      <div className="calc-amount">
        <small>Amount (weight × unit price)</small>
        <b>{isNaN(amount) ? "—" : fmt(amount / 100)}</b>
      </div>
    </>
  );
}
// For editing an old fabrication record saved before unit prices existed:
// pull the kg number out of text like "2,450 kg".
const kgNumber = (w) => {
  const m = String(w || "").replace(/,/g, "").match(/\d+(\.\d+)?/);
  return m ? m[0] : "";
};
function BillModal({ projects, suppliers, api, close, saved, addSupplier }) {
  const [section, setSection] = useState(null),
    [v, setV] = useState({
      invoice: "",
      date: new Date().toISOString().slice(0, 10),
      name: "",
      weight: "",
      unit_price: DEFAULT_UNIT_PRICE,
      supplier_id: suppliers[0]?.id || "",
      price: "",
      gst_rate: 18,
      handling_charges: "",
    }),
    [splits, setSplits] = useState([]), // [{ project_id, amount }]
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const isFab = BY_WEIGHT.includes(section); // priced by weight x unit price
  const fabTotal = fabPaise(v.weight, v.unit_price);
  const total = isFab ? (isNaN(fabTotal) ? 0 : fabTotal) : paise(v.price);
  const allocated = splits.reduce((a, x) => a + paise(x.amount), 0);
  const remaining = total - allocated;
  const handling = paise(v.handling_charges);
  // Same rule as the server: handling is divided in proportion to each share,
  // leftover paisa to the largest share.
  const handlingParts = (() => {
    const shares = splits.map((x) => paise(x.amount));
    if (!total || remaining !== 0 || shares.some((x) => x <= 0))
      return shares.map(() => null);
    const parts = shares.map((x) => Math.floor((handling * x) / total));
    parts[shares.indexOf(Math.max(...shares))] +=
      handling - parts.reduce((a, b) => a + b, 0);
    return parts;
  })();
  const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
  const q = query.trim().toLowerCase();
  const results = projects
    .filter((p) => !splits.some((x) => x.project_id === p.id))
    .filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.client.toLowerCase().includes(q)
    )
    .sort((a, b) => (a.status === "complete") - (b.status === "complete"))
    .slice(0, 8);
  const addProject = (id) => {
    setSplits([
      ...splits,
      { project_id: id, amount: remaining > 0 ? rupees(remaining) : "" },
    ]);
    setQuery("");
  };
  const setAmount = (i, amount) =>
    setSplits(splits.map((x, j) => (j === i ? { ...x, amount } : x)));
  const splitEqually = () => {
    const n = splits.length,
      each = Math.floor(total / n),
      extra = total - each * n;
    setSplits(
      splits.map((x, i) => ({ ...x, amount: rupees(each + (i < extra ? 1 : 0)) }))
    );
  };
  const valid =
    total > 0 &&
    splits.length > 0 &&
    remaining === 0 &&
    splits.every((x) => paise(x.amount) > 0);
  const submit = async (e) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError("");
    try {
      await api("/bills", {
        method: "POST",
        body: JSON.stringify({
          section,
          ...v,
          price: total / 100,
          weight: isFab ? v.weight : null,
          unit_price: isFab ? +v.unit_price : null,
          gst_rate: +v.gst_rate,
          handling_charges: handling / 100,
          supplier_id: v.supplier_id ? +v.supplier_id : null,
          splits: splits.map((x) => ({
            project_id: x.project_id,
            amount: paise(x.amount) / 100,
          })),
        }),
      });
      await saved();
    } catch (err) {
      setError(err.message); // keep the form open so nothing typed is lost
      setSaving(false);
    }
  };
  if (!section)
    return (
      <div className="overlay">
        <div className="modal small">
          <button type="button" className="close" onClick={close}>
            <X size={20} />
          </button>
          <p className="eyebrow">NEW BILL</p>
          <h2>What is this bill for?</h2>
          <div className="section-choice">
            {Object.entries(labels).map(([id, n]) => (
              <button key={id} type="button" onClick={() => setSection(id)}>
                {n}
                <ChevronRight size={17} />
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  return (
    <div className="overlay">
      <form className="modal wide" onSubmit={submit}>
        <button type="button" className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">
          NEW BILL ·{" "}
          <button type="button" className="link-btn" onClick={() => setSection(null)}>
            {labels[section]} (change)
          </button>
        </p>
        <h2>Add {labels[section].toLowerCase()} bill</h2>
        <div className="form-grid">
          <label>
            Invoice number
            <input
              required
              value={v.invoice}
              onChange={(e) => setV({ ...v, invoice: e.target.value })}
            />
          </label>
          <label>
            Invoice date
            <input
              required
              type="date"
              value={v.date}
              onChange={(e) => setV({ ...v, date: e.target.value })}
            />
          </label>
          {!NO_DESCRIPTION.includes(section) && (
            <label className="span2">
              Description / name
              <input
                required
                value={v.name}
                onChange={(e) => setV({ ...v, name: e.target.value })}
              />
            </label>
          )}
          {BY_WEIGHT.includes(section) && <FabFields v={v} setV={setV} />}
          {NEEDS_SUPPLIER.includes(section) && (
            <label className="span2">
              Select supplier
              <SupplierPicker
                suppliers={suppliers}
                value={v.supplier_id}
                onChange={(id) => setV({ ...v, supplier_id: id })}
                addSupplier={addSupplier}
              />
            </label>
          )}
          {!isFab && (
            <label>
              Total expenditure excl. GST (₹)
              <input
                required
                min="0.01"
                step="0.01"
                type="number"
                value={v.price}
                onChange={(e) => setV({ ...v, price: e.target.value })}
              />
            </label>
          )}
          <label>
            GST rate
            <select
              value={v.gst_rate}
              onChange={(e) => setV({ ...v, gst_rate: e.target.value })}
            >
              {GST_RATES.map((g) => (
                <option key={g} value={g}>
                  {g}%
                </option>
              ))}
            </select>
          </label>
          <label className="span2">
            Handling &amp; transportation charges (₹)
            <input
              min="0"
              step="0.01"
              type="number"
              placeholder="0"
              value={v.handling_charges}
              onChange={(e) => setV({ ...v, handling_charges: e.target.value })}
            />
          </label>
        </div>

        <div className="split-box">
          <div className="split-head">
            <div>
              <h3>Split between projects</h3>
              <p className="muted">
                Divide the total expenditure of <b>{fmt(total / 100)}</b>{" "}
                between projects. Shares must add up exactly.
              </p>
            </div>
            {splits.length > 1 && total > 0 && (
              <button type="button" className="soft" onClick={splitEqually}>
                Split equally
              </button>
            )}
          </div>
          <div className="project-search">
            <Search size={16} />
            <input
              placeholder="Search projects by name or client…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {(q || !splits.length) && (
            <div className="search-results">
              {results.length ? (
                results.map((p) => (
                  <button type="button" key={p.id} onClick={() => addProject(p.id)}>
                    <span>
                      <b>{p.name}</b> <small>{p.client}</small>
                    </span>
                    {p.status === "complete" && (
                      <span className="pill complete">Archived</span>
                    )}
                    <Plus size={15} />
                  </button>
                ))
              ) : (
                <p className="muted">No matching projects.</p>
              )}
            </div>
          )}
          {!!splits.length && (
            <div className="split-rows">
              {splits.map((x, i) => (
                <div className="split-row" key={x.project_id}>
                  <div className="split-name">
                    <b>{byId[x.project_id]?.name}</b>
                    <small>
                      {byId[x.project_id]?.client}
                      {handling > 0 && handlingParts[i] != null && (
                        <> · handling {fmt(handlingParts[i] / 100)}</>
                      )}
                    </small>
                  </div>
                  <label className="unit-input">
                    <span>₹</span>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={x.amount}
                      onChange={(e) => setAmount(i, e.target.value)}
                    />
                  </label>
                  {remaining !== 0 && (
                    <button
                      type="button"
                      className="text-btn fill-btn"
                      title="Add the unallocated amount to this project"
                      onClick={() =>
                        setAmount(i, rupees(Math.max(0, paise(x.amount) + remaining)))
                      }
                    >
                      {remaining > 0 ? "+ remaining" : "− excess"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-danger"
                    title="Remove from split"
                    onClick={() => setSplits(splits.filter((_, j) => j !== i))}
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div
            className={
              "split-status " +
              (remaining === 0 && splits.length && total ? "ok" : "bad")
            }
          >
            <span>
              Allocated {fmt(allocated / 100)} of {fmt(total / 100)}
            </span>
            <b>
              {!total
                ? "Enter the total expenditure"
                : !splits.length
                  ? "Add at least one project"
                  : remaining === 0
                    ? "✓ Fully allocated"
                    : remaining > 0
                      ? `${fmt(remaining / 100)} left to allocate`
                      : `${fmt(-remaining / 100)} over the bill amount`}
            </b>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="soft" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!valid || saving}>
            {saving
              ? "Saving…"
              : splits.length > 1
                ? `Save bill to ${splits.length} projects`
                : "Save bill"}
          </button>
        </div>
      </form>
    </div>
  );
}
// Searchable supplier box: type to filter, pick from the dropdown (mouse or
// arrow keys + Enter). Used for every supplier field.
//  - addSupplier: offers "+ Add <typed name>" when nothing matches.
//  - allowAll: adds an "All suppliers" choice (value "all"), for filters.
//  - required: the form can't be submitted until a supplier is picked.
//  - noun: what the list holds ("supplier" by default; also used for stages).
function SupplierPicker({
  suppliers,
  value,
  onChange,
  addSupplier = null,
  allowAll = false,
  required = true,
  noun = "supplier",
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [active, setActive] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const listId = React.useId();
  const selected =
    allowAll && value === "all"
      ? { name: "All suppliers" }
      : suppliers.find((s) => String(s.id) === String(value));
  const q = query.trim().toLowerCase();
  const matches = suppliers.filter((s) => s.name.toLowerCase().includes(q));
  const exact = suppliers.some((s) => s.name.toLowerCase() === q);
  const options = [
    ...(allowAll && (!q || "all suppliers".includes(q))
      ? [{ id: "all", name: "All suppliers" }]
      : []),
    ...matches,
    ...(addSupplier && q && !exact
      ? [{ id: "__add", name: query.trim(), add: true }]
      : []),
  ];
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const choose = async (opt) => {
    if (!opt) return;
    if (opt.add) {
      setBusy(true);
      setError("");
      try {
        const s = await addSupplier(opt.name);
        onChange(String(s.id));
        close();
      } catch (e) {
        setError(e.message);
      }
      setBusy(false);
      return;
    }
    onChange(String(opt.id));
    close();
  };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      if (open) {
        e.preventDefault(); // pick, don't submit the form
        choose(options[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        close();
      }
    }
  };
  return (
    <div className="combo">
      <div className={"combo-box" + (open ? " open" : "")}>
        <Search size={15} />
        <input
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          placeholder={selected ? selected.name : `Search ${noun}s…`}
          className={selected && !open ? "has-value" : ""}
          value={open ? query : selected?.name || ""}
          onFocus={() => {
            setOpen(true);
            setQuery("");
            setActive(0);
          }}
          onBlur={close}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        {/* keeps a required form from submitting until a supplier is picked */}
        {required && (
          <input
            className="hidden-required"
            tabIndex={-1}
            required
            value={selected ? String(value) : ""}
            onChange={() => {}}
            aria-hidden="true"
          />
        )}
      </div>
      {open && (
        <ul className="combo-list" id={listId} role="listbox">
          {options.length ? (
            options.map((o, i) => (
              <li
                key={o.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={String(o.id) === String(value)}
                className={
                  (i === active ? "active " : "") +
                  (String(o.id) === String(value) ? "chosen " : "") +
                  (o.add ? "add" : "")
                }
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus so blur doesn't close first
                  choose(o);
                }}
                onMouseEnter={() => setActive(i)}
              >
                {o.add ? (
                  <>
                    <Plus size={14} /> Add “{o.name}”
                  </>
                ) : (
                  o.name
                )}
              </li>
            ))
          ) : (
            <li className="combo-empty">
              {suppliers.length
                ? `No matching ${noun}s`
                : addSupplier
                  ? `No ${noun}s yet - type a name to add one`
                  : `No ${noun}s yet - ask the owner to add them`}
            </li>
          )}
        </ul>
      )}
      {busy && <small className="hint-note">Adding {noun}…</small>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
function PurchaseModal({ section, suppliers, record, close, save, addSupplier }) {
  const [v, setV] = useState(
    record
      ? {
          invoice: record.invoice,
          date: record.date,
          name: record.name,
          // Old fabrication records have no unit price: derive it from the
          // stored amount and weight so editing starts from the same figures.
          weight: BY_WEIGHT.includes(section) ? kgNumber(record.weight) : record.weight || "",
          unit_price:
            record.unit_price ??
            (BY_WEIGHT.includes(section) && +kgNumber(record.weight)
              ? String(Math.round((record.price / +kgNumber(record.weight)) * 100) / 100)
              : ""),
          price: record.price,
          supplier_id: record.supplier_id || "",
          gst_rate: record.gst_rate ?? 18,
          handling_charges: record.handling_charges || "",
          version: record.version,
        }
      : {
          invoice: "",
          date: new Date().toISOString().slice(0, 10),
          name: "",
          weight: "",
          unit_price: BY_WEIGHT.includes(section) ? DEFAULT_UNIT_PRICE : "",
          price: "",
          gst_rate: 18,
          handling_charges: "",
          supplier_id: suppliers[0]?.id || "",
        }
  );
  const isFab = BY_WEIGHT.includes(section); // priced by weight x unit price
  const fabAmount = fabPaise(v.weight, v.unit_price);
  const amount = isFab ? (isNaN(fabAmount) ? 0 : fabAmount / 100) : +v.price || 0;
  return (
    <div className="overlay">
      <form
        className="modal"
        onSubmit={(e) => {
          e.preventDefault();
          save({
            ...v,
            price: amount,
            weight: isFab ? v.weight : null,
            unit_price: isFab ? +v.unit_price : null,
            gst_rate: +v.gst_rate,
            handling_charges: +v.handling_charges || 0,
            supplier_id: v.supplier_id ? +v.supplier_id : null,
          });
        }}
      >
        <button type="button" className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">{record ? "EDIT PURCHASE" : "NEW PURCHASE"}</p>
        <h2>
          {record ? "Edit" : "Add"} {labels[section]} record
        </h2>
        <div className="form-grid">
          <label>
            Invoice number
            <input
              required
              value={v.invoice}
              onChange={(e) => setV({ ...v, invoice: e.target.value })}
            />
          </label>
          <label>
            Invoice date
            <input
              required
              type="date"
              value={v.date}
              onChange={(e) => setV({ ...v, date: e.target.value })}
            />
          </label>
          {!NO_DESCRIPTION.includes(section) && (
            <label className="span2">
              Description / name
              <input
                required
                value={v.name}
                onChange={(e) => setV({ ...v, name: e.target.value })}
              />
            </label>
          )}
          {BY_WEIGHT.includes(section) && <FabFields v={v} setV={setV} />}
          {NEEDS_SUPPLIER.includes(section) && (
            <label className="span2">
              Select supplier
              <SupplierPicker
                suppliers={suppliers}
                value={v.supplier_id}
                onChange={(id) => setV({ ...v, supplier_id: id })}
                addSupplier={addSupplier}
              />
            </label>
          )}
          {!isFab && (
            <label>
              Amount excl. GST (₹)
              <input
                required
                min="0"
                step="any"
                type="number"
                value={v.price}
                onChange={(e) => setV({ ...v, price: e.target.value })}
              />
            </label>
          )}
          <label>
            GST rate
            <select
              value={v.gst_rate}
              onChange={(e) => setV({ ...v, gst_rate: e.target.value })}
            >
              {GST_RATES.map((g) => (
                <option key={g} value={g}>
                  {g}%
                </option>
              ))}
            </select>
          </label>
          <label className="span2">
            Handling &amp; transportation charges (₹)
            <input
              min="0"
              step="any"
              type="number"
              placeholder="0"
              value={v.handling_charges}
              onChange={(e) => setV({ ...v, handling_charges: e.target.value })}
            />
          </label>
          <p className="span2 gst-summary">
            GST {fmt(gstOf(amount, +v.gst_rate))} · Total incl. GST{" "}
            <b>{fmt(amount + gstOf(amount, +v.gst_rate))}</b>
          </p>
        </div>
        <div className="modal-actions">
          <button type="button" className="soft" onClick={close}>
            Cancel
          </button>
          <button className="primary">
            {record ? "Save changes" : "Save purchase"}
          </button>
        </div>
      </form>
    </div>
  );
}
function ProjectModal({ close, save }) {
  const [x, setX] = useState({ name: "", client: "" });
  return (
    <div className="overlay">
      <form
        className="modal small"
        onSubmit={(e) => {
          e.preventDefault();
          save(x);
        }}
      >
        <button type="button" className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">NEW PROJECT</p>
        <h2>Create project</h2>
        <label>
          Project name
          <input
            required
            value={x.name}
            onChange={(e) => setX({ ...x, name: e.target.value })}
          />
        </label>
        <label>
          Client / company
          <input
            required
            value={x.client}
            onChange={(e) => setX({ ...x, client: e.target.value })}
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="soft" onClick={close}>
            Cancel
          </button>
          <button className="primary">Create project</button>
        </div>
      </form>
    </div>
  );
}
function EmployeesModal({ api, close }) {
  const blank = { name: "", email: "", password: "" };
  const [list, setList] = useState(null),
    [form, setForm] = useState(blank),
    [editing, setEditing] = useState(null), // employee id being edited, or null for "add"
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [showPw, setShowPw] = useState(false);
  // Strong random password (no look-alike characters) the owner can share.
  const generate = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    const bytes = crypto.getRandomValues(new Uint32Array(12));
    setForm({ ...form, password: [...bytes].map((b) => chars[b % chars.length]).join("") });
    setShowPw(true);
  };
  const unlock = async (emp) => {
    try {
      await api(`/employees/${emp.id}/unlock`, { method: "POST" });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  };
  const refresh = () =>
    api("/employees")
      .then(setList)
      .catch((e) => setError(e.message));
  useEffect(() => {
    refresh();
  }, []);
  const reset = () => {
    setForm(blank);
    setEditing(null);
    setError("");
    setShowPw(false);
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (editing) {
        await api(`/employees/${editing}`, {
          method: "PUT",
          body: JSON.stringify({ ...form, password: form.password || null }),
        });
      } else {
        await api("/employees", { method: "POST", body: JSON.stringify(form) });
      }
      reset();
      await refresh();
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };
  const remove = async (emp) => {
    if (
      !confirm(
        `Remove ${emp.name}? They will be signed out and can no longer log in.` +
          (emp.purchases
            ? ` The ${emp.purchases} purchase(s) they recorded will be kept.`
            : "")
      )
    )
      return;
    try {
      await api(`/employees/${emp.id}`, { method: "DELETE" });
      if (editing === emp.id) reset();
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <div className="overlay">
      <div className="modal">
        <button className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">OWNER ONLY</p>
        <h2>Manage employees</h2>
        <p className="muted">
          Employees can add purchases and bills but never see totals or
          financials.
        </p>
        <form className="employee-form" onSubmit={submit}>
          <h3>{editing ? "Edit employee" : "Add employee"}</h3>
          <div className="form-grid">
            <label>
              Name
              <input
                required
                maxLength={100}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              Email (used to log in)
              <input
                required
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </label>
            <label className="span2">
              {editing ? "New password (leave blank to keep current)" : "Password"}
              <div className="pw-row">
                <input
                  type={showPw ? "text" : "password"}
                  autoComplete="new-password"
                  required={!editing}
                  minLength={8}
                  maxLength={128}
                  placeholder="At least 8 characters"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                />
                <button
                  type="button"
                  className="soft"
                  title={showPw ? "Hide password" : "Show password"}
                  onClick={() => setShowPw(!showPw)}
                >
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
                <button type="button" className="soft" onClick={generate}>
                  <KeyRound size={16} /> Generate
                </button>
              </div>
            </label>
          </div>
          {editing && form.password && (
            <p className="hint-note">
              Setting a new password unlocks the account and signs this
              employee out of all devices.
            </p>
          )}
          {form.password && (
            <p className="muted pw-note">
              Note the password down before saving: for security it is stored
              in a form that can't be read back, so it can't be shown again later.
            </p>
          )}
          {error && <p className="error">{error}</p>}
          <div className="modal-actions">
            {editing && (
              <button type="button" className="soft" onClick={reset}>
                Cancel edit
              </button>
            )}
            <button className="primary" disabled={busy}>
              {editing ? "Save changes" : (
                <>
                  <Plus size={16} /> Add employee
                </>
              )}
            </button>
          </div>
        </form>
        <div className="supplier-list employee-list">
          {list === null ? (
            <p className="muted">Loading…</p>
          ) : !list.length ? (
            <p className="muted">No employees yet.</p>
          ) : (
            list.map((emp) => (
              <div key={emp.id} className={editing === emp.id ? "selected" : ""}>
                <span>
                  <b>{emp.name}</b>
                  {emp.locked ? (
                    <span className="lock-badge">Locked</span>
                  ) : emp.failed_attempts ? (
                    <span className="attempts-badge">
                      {emp.failed_attempts} failed login
                      {emp.failed_attempts > 1 ? "s" : ""}
                    </span>
                  ) : null}
                  <small>{emp.email}</small>
                </span>
                <span className="employee-actions">
                  {!!emp.failed_attempts && (
                    <button
                      className="soft unlock-btn"
                      title="Reset failed login attempts"
                      onClick={() => unlock(emp)}
                    >
                      <Unlock size={14} /> {emp.locked ? "Unlock" : "Reset"}
                    </button>
                  )}
                  <button
                    className="icon-edit"
                    title="Edit"
                    onClick={() => {
                      setEditing(emp.id);
                      setForm({ name: emp.name, email: emp.email, password: "" });
                      setError("");
                      setShowPw(false);
                    }}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    className="icon-danger"
                    title="Remove"
                    onClick={() => remove(emp)}
                  >
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
// Everyone can add suppliers; only the owner sees the delete buttons (the
// server also refuses deletes from employees).
function SupplierModal({ suppliers, close, change, canDelete }) {
  const [name, setName] = useState("");
  return (
    <div className="overlay">
      <div className="modal small">
        <button className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">GLOBAL CATALOGUE</p>
        <h2>{canDelete ? "Manage suppliers" : "Suppliers"}</h2>
        <p className="muted">
          These suppliers are shared by every project’s switchgear section.
          {!canDelete && " Only the owner can remove a supplier."}
        </p>
        <div className="add-supplier">
          <input
            placeholder="New supplier name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            className="primary"
            onClick={() =>
              name &&
              change("/suppliers", "POST", { name }).then(() => setName(""))
            }
          >
            Add
          </button>
        </div>
        <div className="supplier-list">
          {suppliers.map((s) => (
            <div key={s.id}>
              {s.name}
              {canDelete && (
                <button
                  className="icon-danger"
                  onClick={() =>
                    confirm("Delete supplier?") &&
                    change(`/suppliers/${s.id}`, "DELETE")
                  }
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
// ---- Project status ---------------------------------------------------------
// Everyone sees the status of active projects; only the owner changes it.
// Stages have no fixed order: each project's statuses are listed in the order
// they were set, and the latest one is the current status.
const fmtDate = (d) =>
  d
    ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";
const todayISO = () => {
  const t = new Date();
  return new Date(t.getTime() - t.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};
// Whole days from a to b (ISO dates).
const daysBetween = (a, b) =>
  Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 86400000);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
// Re-run `fn` every 10 s while the tab is visible, like the main data.
function usePoll(fn, deps) {
  useEffect(() => {
    fn();
    const tick = () => document.visibilityState === "visible" && fn();
    const t = setInterval(tick, 10000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, deps);
}
// The newest delay remark, if any.
const latestRemark = (s) => s?.delay2_remark || s?.delay1_remark || "";
// Status of a row: done (finished), late (has a delay) or on track.
const stateOf = (s) =>
  !s ? "none" : s.finished_date ? "done" : s.delay1_date ? "late" : "open";

function StatusPage({ api, owner, back }) {
  const [rows, setRows] = useState(null),
    [error, setError] = useState(""),
    [openId, setOpenId] = useState(null),
    [stagesOpen, setStagesOpen] = useState(false);
  const load = () =>
    api("/status")
      .then((d) => {
        setRows(d);
        setError("");
      })
      .catch((e) => setError(e.message));
  usePoll(load, []);
  if (openId)
    return (
      <StatusDetail
        api={api}
        owner={owner}
        id={openId}
        back={() => {
          setOpenId(null);
          load();
        }}
      />
    );
  return (
    <main className="shell status-page">
      <button className="back" onClick={back}>
        ← All projects
      </button>
      <div className="page-top">
        <div>
          <p className="eyebrow">PROJECT STATUS</p>
          <h1>Project status</h1>
          <p className="muted">
            The current status of every active project. Click a project to
            see all its statuses, past dates and time taken per status.
          </p>
        </div>
        {owner && (
          <div className="head-actions">
            <button className="soft" onClick={() => setStagesOpen(true)}>
              <ListChecks size={16} /> Manage stages
            </button>
          </div>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {rows && !rows.length && (
        <div className="empty">
          <PackageOpen size={30} />
          <h3>No active projects</h3>
          <p>Active projects will appear here.</p>
        </div>
      )}
      {rows && !!rows.length && (
        <div className="table-wrap">
          <table className="status-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Client</th>
                <th className="right">Qty of panels</th>
                <th>Current status</th>
                <th>Date scheduled</th>
                <th>Date finished</th>
                <th>Delayed date 1</th>
                <th>Delayed date 2</th>
                <th>Remark</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const c = r.current;
                return (
                  <tr
                    key={r.id}
                    className="clickable"
                    tabIndex={0}
                    onClick={() => setOpenId(r.id)}
                    onKeyDown={(e) => e.key === "Enter" && setOpenId(r.id)}
                  >
                    <td>
                      <b>{r.name}</b>
                    </td>
                    <td>{r.client}</td>
                    <td className="right">{r.panel_qty ?? "—"}</td>
                    <td>
                      <StatusPill status={c} />
                    </td>
                    <td>{fmtDate(c?.scheduled_date)}</td>
                    <td className={c?.finished_date ? "done-date" : ""}>
                      {fmtDate(c?.finished_date)}
                    </td>
                    <td className={c?.delay1_date ? "late-date" : ""}>
                      {fmtDate(c?.delay1_date)}
                    </td>
                    <td className={c?.delay2_date ? "late-date" : ""}>
                      {fmtDate(c?.delay2_date)}
                    </td>
                    <td className="remark-cell" title={latestRemark(c)}>
                      {latestRemark(c) || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {stagesOpen && (
        <StagesModal api={api} close={() => setStagesOpen(false)} />
      )}
    </main>
  );
}
function StatusPill({ status }) {
  const st = stateOf(status);
  if (st === "none") return <span className="status-pill none">Not started</span>;
  return (
    <span className={"status-pill " + st}>
      {status.stage}
      <small>
        {st === "done" ? "Finished" : st === "late" ? "Delayed" : "In progress"}
      </small>
    </span>
  );
}
function StatusDetail({ api, owner, id, back }) {
  const [d, setD] = useState(null),
    [stages, setStages] = useState([]),
    [error, setError] = useState(""),
    [modal, setModal] = useState(null); // "meta" | "new" | status row being edited
  const load = () =>
    Promise.all([api(`/status/${id}`), api("/stages")])
      .then(([detail, st]) => {
        setD(detail);
        setStages(st);
        setError("");
      })
      .catch((e) => setError(e.message));
  usePoll(load, [id]);
  // Save, then reload whatever happened (a 409 means someone else changed it).
  const send = async (path, method, body) => {
    try {
      await api(path, { method, body: body && JSON.stringify(body) });
      setModal(null);
    } catch (e) {
      if (e.status === 409) setModal(null);
      alert(e.message);
    }
    await load();
  };
  const addStage = async (name) => {
    const s = await api("/stages", { method: "POST", body: JSON.stringify({ name }) });
    setStages(await api("/stages"));
    return s;
  };
  if (!d)
    return (
      <main className="shell status-page">
        <button className="back" onClick={back}>
          ← Project status
        </button>
        {error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}
      </main>
    );
  const current = d.statuses[d.statuses.length - 1];
  return (
    <main className="shell status-page">
      <button className="back" onClick={back}>
        ← Project status
      </button>
      <div className="page-top">
        <div>
          <p className="eyebrow">{d.client}</p>
          <h1>{d.name}</h1>
          <div className="status-meta">
            <span>
              <small>Qty of panels</small>
              <b>{d.panel_qty ?? "—"}</b>
            </span>
            <span>
              <small>Start date</small>
              <b>{fmtDate(d.start_date)}</b>
            </span>
            <span>
              <small>Current status</small>
              <StatusPill status={current} />
            </span>
          </div>
        </div>
        {owner && (
          <div className="head-actions">
            <button className="soft" onClick={() => setModal("meta")}>
              <Pencil size={15} /> Panels &amp; start date
            </button>
            <button className="primary" onClick={() => setModal("new")}>
              <Plus size={17} /> Change status
            </button>
          </div>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <section className="records">
        <h2>Statuses</h2>
        {!d.statuses.length ? (
          <div className="empty">
            <ListChecks size={28} />
            <h3>No statuses yet</h3>
            <p>
              {owner
                ? "Use “Change status” to set this project's first status."
                : "The owner hasn't set a status for this project yet."}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="status-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Status</th>
                  <th>Date scheduled</th>
                  <th>Date finished</th>
                  <th>Delayed date 1</th>
                  <th>Delayed date 2</th>
                  {owner && <th></th>}
                </tr>
              </thead>
              <tbody>
                {d.statuses.map((s, i) => (
                  <tr key={s.id} className={s === current ? "current-row" : ""}>
                    <td className="muted">{i + 1}</td>
                    <td>
                      <StatusPill status={s} />
                    </td>
                    <td>{fmtDate(s.scheduled_date)}</td>
                    <td className={s.finished_date ? "done-date" : ""}>
                      {fmtDate(s.finished_date)}
                    </td>
                    <td className={s.delay1_date ? "late-date" : ""}>
                      {fmtDate(s.delay1_date)}
                      {s.delay1_remark && <small className="remark">{s.delay1_remark}</small>}
                    </td>
                    <td className={s.delay2_date ? "late-date" : ""}>
                      {fmtDate(s.delay2_date)}
                      {s.delay2_remark && <small className="remark">{s.delay2_remark}</small>}
                    </td>
                    {owner && (
                      <td className="row-actions">
                        <button
                          className="icon-edit"
                          title="Edit dates"
                          onClick={() => setModal(s)}
                        >
                          <Pencil size={16} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <StatusChart statuses={d.statuses} startDate={d.start_date} />
      <StatusHistory log={d.log} />
      {modal === "meta" && (
        <StatusMetaModal
          d={d}
          close={() => setModal(null)}
          save={(x) => send(`/status/${id}`, "PATCH", x)}
        />
      )}
      {modal === "new" && (
        <NewStatusModal
          stages={stages}
          current={current}
          addStage={addStage}
          close={() => setModal(null)}
          save={(x) => send(`/status/${id}`, "POST", x)}
        />
      )}
      {modal && typeof modal === "object" && (
        <EditStatusModal
          s={modal}
          close={() => setModal(null)}
          save={(x) => send(`/status/entries/${modal.id}`, "PUT", x)}
          remove={() =>
            confirm(`Remove the “${modal.stage}” status? This is recorded in the history.`) &&
            send(`/status/entries/${modal.id}`, "DELETE")
          }
        />
      )}
    </main>
  );
}
// Time per status: ONE bar for the whole project, with a segment per status
// in the order they were set. A status runs from the previous status's finish
// (the first from the project's start date) to its own finish, or to today
// while in progress (labelled "Current"). Days past a status's scheduled
// date are slashed. Each stage keeps one colour (a
// repeated stage gets the same colour); past 7 stages, colours fold to grey.
const DELAY_COLOR = "#f47230";
function StatusChart({ statuses, startDate }) {
  const [hover, setHover] = useState(null);
  const today = todayISO();
  const stageColor = {};
  for (const s of statuses)
    if (!(s.stage_id in stageColor))
      stageColor[s.stage_id] = PIE_COLORS[Object.keys(stageColor).length] || OTHER_COLOR;
  const parts = statuses.map((s, i) => {
    const start = i === 0 ? startDate : statuses[i - 1].finished_date;
    const end = s.finished_date || today;
    if (!start || end < start) return { s, i, missing: true };
    const days = daysBetween(start, end);
    const planned = s.scheduled_date ? Math.max(0, daysBetween(start, s.scheduled_date)) : days;
    const onTime = Math.min(days, planned);
    return {
      s,
      i,
      start,
      end,
      days,
      planned,
      onTime,
      delay: days - onTime,
      open: !s.finished_date,
      color: stageColor[s.stage_id],
    };
  });
  const shown = parts.filter((p) => !p.missing && p.days > 0);
  const total = shown.reduce((a, p) => a + p.days, 0);
  const totalDelay = shown.reduce((a, p) => a + p.delay, 0);
  const pct = (n) => `${(n / total) * 100}%`;
  const anyMissing = parts.some((p) => p.missing);
  const active = parts.find((p) => p.i === hover);
  return (
    <section className="records status-chart-card">
      <h2>Time per status</h2>
      {!statuses.length ? (
        <p className="muted">The chart appears once a status has been set.</p>
      ) : !total ? (
        <p className="muted">
          Not enough dates to chart yet - set the project's start date and the
          finish dates of its statuses.
        </p>
      ) : (
        <div className="status-chart" onMouseLeave={() => setHover(null)}>
          <div className="timeline-head">
            <span>
              <b>{plural(total, "day")}</b> from {fmtDate(shown[0].start)} to{" "}
              {shown[shown.length - 1].open ? "today" : fmtDate(shown[shown.length - 1].end)}
            </span>
            {totalDelay > 0 && (
              <span className="late-total">{plural(totalDelay, "day")} late in total</span>
            )}
          </div>
          <div
            className="timeline"
            role="img"
            aria-label={shown
              .map((p) => `${p.s.stage} ${plural(p.days, "day")}${p.delay ? `, ${p.delay} late` : ""}`)
              .join("; ")}
          >
            {shown.map((p) => (
              <div
                key={p.s.id}
                className={"tl-seg" + (hover != null && hover !== p.i ? " dim" : "")}
                style={{ flexGrow: p.days }}
                onMouseEnter={() => setHover(p.i)}
              >
                <div
                  className="tl-fill"
                  style={{ "--c": p.color }}
                >
                  {p.delay > 0 && (
                    <span
                      className="tl-overlay"
                      style={{ left: `${(p.onTime / p.days) * 100}%` }}
                    />
                  )}
                  {p.open ? (
                    <span className="tl-label">
                      Current{p.days / total >= 0.12 ? ` · ${p.days}d` : ""}
                    </span>
                  ) : (
                    p.days / total >= 0.08 && <span className="tl-label">{p.days}d</span>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="timeline-axis">
            <span>0</span>
            <span>{Math.round(total / 2)}</span>
            <span>{total} days</span>
          </div>
          <div className="chart-readout" aria-live="polite">
            {active && !active.missing ? (
              <>
                <b>{active.s.stage}</b>: {fmtDate(active.start)} →{" "}
                {active.open ? "today" : fmtDate(active.end)} ·{" "}
                {plural(active.days, "day")} ({((active.days / total) * 100).toFixed(0)}% of the
                time) · scheduled {fmtDate(active.s.scheduled_date)}
                {active.delay > 0 ? ` · ${plural(active.delay, "day")} late` : " · on schedule"}
              </>
            ) : (
              "Hover over a segment or a row below for its dates."
            )}
          </div>
          <ul className="timeline-legend">
            {parts.map((p) => (
              <li
                key={p.s.id}
                className={hover === p.i ? "on" : hover != null ? "dim" : ""}
                onMouseEnter={() => setHover(p.i)}
              >
                <i
                  style={{ "--c": p.color || OTHER_COLOR }}
                />
                <span className="tl-name" title={p.s.stage}>
                  {p.i + 1}. {p.s.stage}
                </span>
                <span className="tl-days">
                  {p.missing ? "—" : plural(p.days, "day")}
                </span>
                <span className="tl-late">
                  {!p.missing && p.delay > 0
                    ? `${p.delay} late`
                    : p.missing
                      ? ""
                      : p.open
                        ? "current"
                        : "on time"}
                </span>
              </li>
            ))}
          </ul>
          <div className="chart-legend">
            <span>
              <i className="delay-swatch" /> Slashed: days past the date scheduled
            </span>
            <span>“Current” marks the status still in progress (up to today)</span>
          </div>
        </div>
      )}
      {anyMissing && (
        <p className="muted small-note">
          “—” means the status has no start point yet: the first status starts
          on the project's start date, and each later one when the previous
          status finished.
        </p>
      )}
    </section>
  );
}
const LOG_FIELDS = {
  scheduled_date: "date scheduled",
  finished_date: "date finished",
  delay1_date: "delayed date 1",
  delay2_date: "delayed date 2",
  panel_qty: "qty of panels",
  start_date: "start date",
};
function StatusHistory({ log }) {
  const val = (f, v) => (v == null ? "—" : f.endsWith("_date") ? fmtDate(v) : v);
  const when = (t) =>
    new Date(t).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  return (
    <section className="records">
      <h2>History</h2>
      {!log.length ? (
        <p className="muted">No changes recorded yet.</p>
      ) : (
        <ul className="status-history">
          {log.map((l) => (
            <li key={l.id}>
              <span className="when">
                {when(l.changed_at)} · {l.changed_by || "Unknown"}
              </span>
              <span className="what">
                {l.field === "status" ? (
                  <>
                    Status changed to <b>{l.new_value}</b>
                    {l.old_value && <> (from {l.old_value})</>}
                  </>
                ) : l.field === "removed" ? (
                  <>
                    Removed the <b>{l.old_value}</b> status
                  </>
                ) : (
                  <>
                    {l.stage && <b>{l.stage}: </b>}
                    {LOG_FIELDS[l.field] || l.field}{" "}
                    {l.old_value == null
                      ? <>set to {val(l.field, l.new_value)}</>
                      : l.new_value == null
                        ? <>cleared (was {val(l.field, l.old_value)})</>
                        : <>changed from {val(l.field, l.old_value)} to {val(l.field, l.new_value)}</>}
                    {l.remark && <span className="remark"> – “{l.remark}”</span>}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function StatusMetaModal({ d, close, save }) {
  const [v, setV] = useState({
    panel_qty: d.panel_qty ?? "",
    start_date: d.start_date || "",
  });
  return (
    <div className="overlay">
      <form
        className="modal small"
        onSubmit={(e) => {
          e.preventDefault();
          save({
            panel_qty: v.panel_qty === "" ? null : +v.panel_qty,
            start_date: v.start_date || null,
            version: d.version,
          });
        }}
      >
        <button type="button" className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">{d.name}</p>
        <h2>Panels &amp; start date</h2>
        <label>
          Qty of panels
          <input
            type="number"
            min="0"
            step="1"
            value={v.panel_qty}
            onChange={(e) => setV({ ...v, panel_qty: e.target.value })}
          />
        </label>
        <label>
          Start date
          <input
            type="date"
            value={v.start_date}
            onChange={(e) => setV({ ...v, start_date: e.target.value })}
          />
          <small className="hint-note">
            When work started - the first status is timed from here.
          </small>
        </label>
        <div className="modal-actions">
          <button type="button" className="soft" onClick={close}>
            Cancel
          </button>
          <button className="primary">Save</button>
        </div>
      </form>
    </div>
  );
}
function NewStatusModal({ stages, current, addStage, close, save }) {
  const open = current && !current.finished_date;
  const [v, setV] = useState({
    stage_id: "",
    scheduled_date: "",
    previous_finished: open ? todayISO() : "",
  });
  return (
    <div className="overlay">
      <form
        className="modal small"
        onSubmit={(e) => {
          e.preventDefault();
          save({
            stage_id: +v.stage_id,
            scheduled_date: v.scheduled_date,
            previous_finished: open ? v.previous_finished : null,
          });
        }}
      >
        <button type="button" className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">CHANGE STATUS</p>
        <h2>Set a new status</h2>
        {open && (
          <label>
            Date “{current.stage}” finished
            <input
              required
              type="date"
              value={v.previous_finished}
              onChange={(e) => setV({ ...v, previous_finished: e.target.value })}
            />
            <small className="hint-note">
              The current status is still open, so it is closed on this date.
            </small>
          </label>
        )}
        <label>
          New status
          <SupplierPicker
            suppliers={stages}
            value={v.stage_id}
            onChange={(id) => setV({ ...v, stage_id: id })}
            addSupplier={addStage}
            noun="stage"
          />
        </label>
        <label>
          Date scheduled
          <input
            required
            type="date"
            value={v.scheduled_date}
            onChange={(e) => setV({ ...v, scheduled_date: e.target.value })}
          />
          <small className="hint-note">When this status is due to finish.</small>
        </label>
        <div className="modal-actions">
          <button type="button" className="soft" onClick={close}>
            Cancel
          </button>
          <button className="primary">Set status</button>
        </div>
      </form>
    </div>
  );
}
function EditStatusModal({ s, close, save, remove }) {
  const [v, setV] = useState({
    scheduled_date: s.scheduled_date || "",
    finished_date: s.finished_date || "",
    delay1_date: s.delay1_date || "",
    delay1_remark: s.delay1_remark || "",
    delay2_date: s.delay2_date || "",
    delay2_remark: s.delay2_remark || "",
  });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const delay = (n) => (
    <div className="delay-pair">
      <label>
        Delayed date {n}
        <input
          type="date"
          disabled={n === 2 && !v.delay1_date}
          title={n === 2 && !v.delay1_date ? "Fill in delayed date 1 first" : ""}
          value={v[`delay${n}_date`]}
          onChange={set(`delay${n}_date`)}
        />
      </label>
      {v[`delay${n}_date`] && (
        <label>
          Remark (reason for delay)
          <input
            required
            maxLength={200}
            placeholder="One line, e.g. CT supplier late"
            value={v[`delay${n}_remark`]}
            onChange={set(`delay${n}_remark`)}
          />
        </label>
      )}
    </div>
  );
  return (
    <div className="overlay">
      <form
        className="modal"
        onSubmit={(e) => {
          e.preventDefault();
          const out = { ...v, version: s.version };
          if (!out.delay1_date) Object.assign(out, { delay2_date: "", delay2_remark: "" });
          save(out);
        }}
      >
        <button type="button" className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">EDIT STATUS</p>
        <h2>{s.stage}</h2>
        <div className="form-grid">
          <label>
            Date scheduled
            <input required type="date" value={v.scheduled_date} onChange={set("scheduled_date")} />
          </label>
          <label>
            Date finished
            <input type="date" value={v.finished_date} onChange={set("finished_date")} />
          </label>
        </div>
        {delay(1)}
        {delay(2)}
        <div className="modal-actions">
          <button type="button" className="danger-text" onClick={remove}>
            <Trash2 size={15} /> Remove status
          </button>
          <span className="spacer" />
          <button type="button" className="soft" onClick={close}>
            Cancel
          </button>
          <button className="primary">Save</button>
        </div>
      </form>
    </div>
  );
}
function StagesModal({ api, close }) {
  const [list, setList] = useState([]),
    [name, setName] = useState(""),
    [editing, setEditing] = useState(null), // { id, name }
    [error, setError] = useState("");
  const load = () => api("/stages").then(setList).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);
  const run = async (path, method, body) => {
    setError("");
    try {
      await api(path, { method, body: body && JSON.stringify(body) });
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      await load();
    }
  };
  return (
    <div className="overlay">
      <div className="modal small">
        <button className="close" onClick={close}>
          <X size={20} />
        </button>
        <p className="eyebrow">PROJECT STATUS</p>
        <h2>Manage stages</h2>
        <p className="muted">
          The list of statuses a project can be given, in any order. A stage
          that a project has used can be renamed but not deleted.
        </p>
        <form
          className="add-supplier"
          onSubmit={async (e) => {
            e.preventDefault();
            if (name.trim() && (await run("/stages", "POST", { name }))) setName("");
          }}
        >
          <input
            placeholder="New stage name"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="primary">Add</button>
        </form>
        {error && <p className="error">{error}</p>}
        <div className="supplier-list">
          {list.map((s) =>
            editing?.id === s.id ? (
              <form
                key={s.id}
                className="stage-edit"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await run(`/stages/${s.id}`, "PATCH", { name: editing.name }))
                    setEditing(null);
                }}
              >
                <input
                  autoFocus
                  maxLength={60}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
                <button className="primary">Save</button>
                <button type="button" className="soft" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <div key={s.id}>
                <span>{s.name}</span>
                <span className="stage-actions">
                  <button
                    className="icon-edit"
                    title="Rename"
                    onClick={() => setEditing({ id: s.id, name: s.name })}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon-danger"
                    disabled={!!s.used}
                    title={s.used ? "Used by a project - rename it instead" : "Delete"}
                    onClick={() =>
                      confirm(`Delete the “${s.name}” stage?`) &&
                      run(`/stages/${s.id}`, "DELETE")
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
