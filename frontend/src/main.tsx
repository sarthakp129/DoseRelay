import { HashRouter, useLocation, useNavigate } from "react-router";
import { Hospitals } from "./Hospitals";
import { Admin } from "./Admin";
import { CreateDrive } from "./CreateDrive";
import { StaffSummary } from "./StaffSummary";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CalendarDays,
  Hospital,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  api,
  ApiError,
  date,
  type User,
  type Entry,
  type Drive,
  type Message,
} from "./client";
import { PortalTabs, PortalBoundary } from "./Portal";
import { Login } from "./Login";
import { Appointments, Countdown } from "./Appointments";
import { StatusPanel } from "./StatusPanel";
import "./style.css";

function App() {
  const [user, setUser] = useState<User>();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pathFor = (label: string) =>
    "/" + label.toLowerCase().replaceAll(" ", "-");
  const setTab = (label: string) => navigate(pathFor(label));
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [drives, setDrives] = useState<Drive[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [drivePages, setDrivePages] = useState<string[]>([]);
  const [mailPages, setMailPages] = useState<string[]>([]);
  const [moreDrives, setMoreDrives] = useState<string | null>(null);
  const [moreMail, setMoreMail] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [metrics, setMetrics] = useState<Record<string, number>>({});
  const [selected, select] = useState("");
  const [query, setQuery] = useState("");
  const [refresh, setRefresh] = useState(0);
  const pending = useRef(false);
  const staff = user?.role === "STAFF";
  const operator = user?.role === "OPERATOR";
  const admin = user?.role === "ADMIN";
  const tabs = admin
    ? ["Hospitals", "Accounts", "Activity"]
    : operator
      ? ["Operations"]
      : staff
        ? ["My drives", "Create drive"]
        : ["Find a drive", "Hospitals", "Appointments", "Inbox"];

  const tab = tabs.find((t) => pathFor(t) === pathname) ?? tabs[0];

  async function run(job: () => Promise<void>, quiet = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    if (!quiet) setError("");
    try {
      await job();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(undefined);
      setError(
        e instanceof ApiError
          ? e.message
          : "Connection interrupted. Refresh or retry your request.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function load(
    u = user,
    q = query,
    id = selected,
    dp = drivePages,
    mp = mailPages,
  ) {
    if (!u) return;
    if (u.role === "ADMIN") {
      setMetrics(await api("/admin/summary"));
      setRefresh((n) => n + 1);
    } else if (u.role === "OPERATOR") setMetrics(await api("/ops/summary"));
    else {
      const params = new URLSearchParams(q);
      if (dp.length) params.set("cursor", dp[dp.length - 1]);
      setDrives(
        await api("/drives?" + params, "GET", undefined, undefined, {
          onCursor: setMoreDrives,
        }),
      );
      setDrivePages(dp);
      if (u.role === "RESIDENT") {
        setEntries(await api("/me/entries"));
        setMessages(
          await api(
            "/me/inbox" + (mp.length ? "?cursor=" + mp.at(-1) : ""),
            "GET",
            undefined,
            undefined,
            { onCursor: setMoreMail },
          ),
        );
        setMailPages(mp);
        setRefresh((n) => n + 1);
      } else if (id) setRefresh((n) => n + 1);
    }
  }

  async function session() {
    const u = await api<User>("/me");
    setUser(u);
    setEntries([]);
    setMessages([]);
    setDrives([]);
    setMetrics({});
    select("");
    setQuery("");

    await load(u, "", "", [], []);
  }
  useEffect(() => {
    void run(async () => {
      try {
        await session();
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
      }
    });
  }, []);
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      if (!document.hidden) void run(() => load(), true);
    }, 10000);
    return () => clearInterval(timer);
  }, [user, query, selected, drivePages, mailPages]);

  function pages(mail: boolean) {
    const stack = mail ? mailPages : drivePages;
    const next = mail ? moreMail : moreDrives;
    if (!next && !stack.length) return null;
    const go = (newStack: string[]) =>
      run(async () => {
        if (mail) await load(user, query, selected, drivePages, newStack);
        else {
          await load(user, query, "", newStack);
          select("");
        }
      });
    return (
      <nav className="row" aria-label={mail ? "Inbox pages" : "Drive pages"}>
        <button
          disabled={busy || !stack.length}
          onClick={() => go(stack.slice(0, -1))}
        >
          Previous page
        </button>
        <span aria-live="polite">Page {stack.length + 1}</span>
        <button
          disabled={busy || !next}
          onClick={() => next && go([...stack, next])}
        >
          Next page
        </button>
      </nav>
    );
  }

  function book(d: Drive) {
    if (
      !confirm(
        "Request a place at " +
          d.name +
          "? If full, you will join the waitlist.",
      )
    )
      return;
    void run(async () => {
      const slot = "booking:" + user!.id + ":" + d.id;
      const key = sessionStorage.getItem(slot) ?? crypto.randomUUID();
      sessionStorage.setItem(slot, key);
      try {
        await api("/entries", "POST", { driveId: d.id }, key);
      } catch (e) {
        if (e instanceof ApiError && [404, 409, 422].includes(e.status))
          sessionStorage.removeItem(slot);
        throw e;
      }
      sessionStorage.removeItem(slot);
      setTab("Appointments");
      await load();
    });
  }

  function change(e: Entry, action: string) {
    if (!confirm(action + " · " + e.name + "?")) return;
    void run(async () => {
      if (staff) await api("/check-ins", "POST", { entryId: e.id });
      else await api("/entries/" + e.id + "/" + action.toLowerCase(), "POST");
      await load();
    });
  }

  const nextOffer = entries.find((e) => e.state === "OFFERED");
  const renderEntries = (list: Entry[]) => (
    <Appointments list={list} staff={staff} busy={busy} change={change} />
  );
  return (
    <>
      <header>
        <strong>
          <Plus strokeWidth={4} />
          DoseRelay
        </strong>
        {user ? (
          <div className="row">
            <span>{user.login}</span>
            <button
              className="plain"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api("/session", "DELETE");
                  navigate("/", { replace: true });
                  setUser(undefined);
                })
              }
            >
              <LogOut size={17} />
              Sign out
            </button>
          </div>
        ) : (
          <span>Synthetic demo</span>
        )}
      </header>
      <main aria-busy={busy}>
        {error && <div role="alert">{error}</div>}
        {!user ? (
          <Login busy={busy} run={run} session={session} />
        ) : (
          <>
            {!staff && !operator && nextOffer && tab !== "Appointments" && (
              <article role="status">
                <h2>Appointment offered at {nextOffer.name}</h2>
                <Countdown until={nextOffer.expires_at!} />
                <button onClick={() => setTab("Appointments")}>
                  Review offer
                </button>
              </article>
            )}
            {admin && (
              <div className="admin-summary">
                <small>PLATFORM ADMINISTRATION</small>
                <dl>
                  {Object.entries(metrics).map(([label, total]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{total.toLocaleString("en-IN")}</dd>
                    </div>
                  ))}
                </dl>
                <p>
                  Active hospitals and accounts · Current appointment states
                </p>
              </div>
            )}
            <PortalTabs tabs={tabs} active={tab} select={setTab} />
            <div
              id="portal-panel"
              role="tabpanel"
              aria-labelledby={"tab-" + tabs.indexOf(tab)}
            >
              <div className="row justify-between">
                <h1>{tab}</h1>
                <button
                  className="plain"
                  disabled={busy}
                  onClick={() => run(() => load())}
                >
                  <RefreshCw size={16} />
                  Refresh
                </button>
              </div>
              {admin && (
                <Admin
                  key={tab}
                  tab={tab}
                  busy={busy}
                  refresh={refresh}
                  run={run}
                  reload={() => load()}
                  expire={() => setUser(undefined)}
                />
              )}
              {user.role === "RESIDENT" && tab === "Hospitals" && (
                <Hospitals
                  busy={busy}
                  refresh={refresh}
                  view={(h) =>
                    void run(async () => {
                      const q = new URLSearchParams({
                        clinicId: h.id,
                        q: h.name,
                      }).toString();
                      await load(user, q, "", []);
                      select("");
                      setQuery(q);
                      setTab("Find a drive");
                    })
                  }
                />
              )}
              {tab === "Operations" && (
                <>
                  <div className="grid sm:grid-cols-3 gap-4">
                    {Object.entries(metrics).map(([name, n]) => (
                      <article key={name}>
                        <small>{name.replaceAll("_", " ").toUpperCase()}</small>
                        <h2>{n}</h2>
                      </article>
                    ))}
                  </div>
                  <StatusPanel />
                </>
              )}
              {tab === "Create drive" && (
                <CreateDrive
                  busy={busy}
                  run={run}
                  saved={async () => {
                    setTab("My drives");
                    setQuery("");
                    select("");
                    await load(user, "", "", []);
                  }}
                />
              )}
              {["Find a drive", "My drives"].includes(tab) && (
                <>
                  {!staff && (
                    <form
                      className="row search"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        const f = new FormData(ev.currentTarget);
                        const q = new URLSearchParams({
                          q: String(f.get("q")),
                          date: String(f.get("date")),
                        }).toString();
                        void run(async () => {
                          await load(user, q, "", []);
                          setQuery(q);
                          select("");
                        });
                      }}
                    >
                      <input
                        name="q"
                        aria-label="Clinic or district"
                        placeholder="Centre, district, location or PIN code"
                        defaultValue={new URLSearchParams(query).get("q") ?? ""}
                      />
                      <input
                        name="date"
                        type="date"
                        aria-label="Drive date"
                        defaultValue={
                          new URLSearchParams(query).get("date") ?? ""
                        }
                      />
                      <button disabled={busy}>
                        <Search size={16} />
                        Search
                      </button>
                    </form>
                  )}
                  {!busy && !drives.length && <p>No matching drives.</p>}
                  <div className="grid gap-4 md:grid-cols-2">
                    {drives.map((d) => {
                      const existing = entries.find(
                        (e) =>
                          e.drive_id === d.id &&
                          !["EXPIRED", "CANCELLED"].includes(e.state),
                      );
                      return (
                        <article key={d.id}>
                          <div className="row">
                            <Hospital />
                            <h2>{d.name}</h2>
                          </div>
                          <p>
                            <MapPin size={16} />
                            {d.location} · {d.district}
                            {d.pin && " · " + d.pin}
                          </p>
                          {d.address && <p>{d.address}</p>}
                          <p>
                            <CalendarDays size={16} />
                            {date(d.starts_at)}
                          </p>
                          <div className="row justify-between">
                            <b>
                              {d.remaining} of {d.capacity} free
                            </b>
                            {staff ? (
                              d.published_at ? (
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    run(async () => {
                                      await load(user, query, d.id);
                                      select(d.id);
                                    })
                                  }
                                >
                                  Manage
                                </button>
                              ) : d.active === false ? (
                                <span>Hospital inactive</span>
                              ) : (
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    run(async () => {
                                      await api(
                                        "/drives/" + d.id + "/publish",
                                        "POST",
                                      );
                                      await load();
                                    })
                                  }
                                >
                                  Publish
                                </button>
                              )
                            ) : existing ? (
                              <button onClick={() => setTab("Appointments")}>
                                View booking
                              </button>
                            ) : (
                              <button
                                disabled={busy || !d.open}
                                onClick={() => book(d)}
                              >
                                {!d.open
                                  ? "Booking closed"
                                  : d.remaining
                                    ? "Book appointment"
                                    : "Join waitlist"}
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </>
              )}
              {(tab === "Find a drive" || tab === "My drives") && pages(false)}
              {tab === "Inbox" && pages(true)}
              {staff && tab === "My drives" && selected && (
                <StaffSummary
                  key={selected}
                  drive={selected}
                  name={
                    drives.find((d) => d.id === selected)?.name ??
                    "Appointments"
                  }
                  refresh={refresh}
                  render={renderEntries}
                />
              )}
              {tab === "Appointments" && renderEntries(entries)}
              {tab === "Inbox" &&
                (!messages.length ? (
                  <p>No notifications yet.</p>
                ) : (
                  messages.map((m) => (
                    <article key={m.id}>
                      <h2>{m.name}</h2>
                      <p>
                        {m.to_state.replace("_", " ")} · {date(m.changed_at)}
                      </p>
                    </article>
                  ))
                ))}
            </div>
          </>
        )}
        <aside>
          Engineering demo · Synthetic data only · No real vaccinations can be
          booked here.
        </aside>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <PortalBoundary>
    <HashRouter>
      <App />
    </HashRouter>
  </PortalBoundary>,
);
