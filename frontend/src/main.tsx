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
import { StatusPanel } from "./StatusPanel";
import "./style.css";

function Countdown({ until }: { until: string }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  return (
    <b>
      {s
        ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + " left"
        : "Checking expiry…"}
    </b>
  );
}

function App() {
  const [user, setUser] = useState<User>();
  const [tab, setTab] = useState("");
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
  const tabs = operator
    ? ["Operations"]
    : staff
      ? ["My drives", "Create drive"]
      : ["Find a drive", "Appointments", "Inbox"];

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
    if (u.role === "OPERATOR") setMetrics(await api("/ops/summary"));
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
      } else if (id) setRefresh((n) => n + 1);
    }
  }

  async function session() {
    const u = await api<User>("/me");
    setUser(u);
    setTab(
      u.role === "STAFF"
        ? "My drives"
        : u.role === "OPERATOR"
          ? "Operations"
          : "Find a drive",
    );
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
    <>
      {!list.length && <p>No appointments to display.</p>}
      {list.map((e) => (
        <article key={e.id}>
          <div className="row justify-between">
            <h2>{e.name}</h2>
            <small>{e.state.replace("_", " ")}</small>
          </div>
          <p>{date(e.starts_at)}</p>
          <code>{e.id}</code>
          {e.position && <b>Waitlist position {e.position}</b>}
          {e.expires_at && <Countdown until={e.expires_at} />}
          <div className="row">
            {staff
              ? e.state === "CONFIRMED" && (
                  <button
                    disabled={busy || Date.parse(e.starts_at) > Date.now()}
                    onClick={() => change(e, "Check-in")}
                  >
                    Check-in
                  </button>
                )
              : (e.state === "OFFERED"
                  ? ["Accept", "Decline"]
                  : ["WAITING", "CONFIRMED"].includes(e.state) &&
                      Date.parse(e.starts_at) > Date.now()
                    ? ["Cancel"]
                    : []
                ).map((a) => (
                  <button disabled={busy} key={a} onClick={() => change(e, a)}>
                    {a}
                  </button>
                ))}
          </div>
        </article>
      ))}
    </>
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
          <div className="welcome">
            <div>
              <small>VACCINATION APPOINTMENTS</small>
              <h1>
                Reliable appointments.
                <br />
                Fair access.
              </h1>
              <p>
                Find a nearby drive or join its waitlist. When a place opens up,
                you’ll have a limited time to accept it.
              </p>
              <StatusPanel />
            </div>
            <form
              className="panel"
              onSubmit={(ev) => {
                ev.preventDefault();
                const form = new FormData(ev.currentTarget);
                void run(async () => {
                  await api(
                    "/session",
                    "POST",
                    new URLSearchParams({
                      username: String(form.get("username")),
                      password: String(form.get("password")),
                    }),
                  );
                  await session();
                });
              }}
            >
              <h2>Sign in to DoseRelay</h2>
              <label>
                Demo account
                <input
                  name="username"
                  placeholder="resident1"
                  autoComplete="username"
                  required
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                />
              </label>
              <button disabled={busy}>Sign in</button>
              <p>
                Use a synthetic resident, staff or operator account and the
                password set during setup.
              </p>
            </form>
          </div>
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
            <nav>
              {tabs.map((t) => (
                <button
                  key={t}
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                >
                  {t}
                </button>
              ))}
            </nav>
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
              <form
                className="panel"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const f = new FormData(ev.currentTarget);
                  const ist = (field: string) => f.get(field) + ":00+05:30";
                  void run(async () => {
                    await api("/drives", "POST", {
                      capacity: Number(f.get("capacity")),
                      opens: ist("opens"),
                      cutoff: ist("cutoff"),
                      start: ist("start"),
                    });
                    setTab("My drives");
                    setQuery("");
                    select("");
                    await load(user, "", "", []);
                  });
                }}
              >
                <label>
                  Capacity
                  <input
                    type="number"
                    min="1"
                    max="10000"
                    name="capacity"
                    required
                  />
                </label>
                <label>
                  Booking opens (IST)
                  <input type="datetime-local" name="opens" required />
                </label>
                <label>
                  Booking closes (IST)
                  <input type="datetime-local" name="cutoff" required />
                </label>
                <label>
                  Drive starts (IST)
                  <input type="datetime-local" name="start" required />
                </label>
                <button disabled={busy}>Save draft</button>
              </form>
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
                      placeholder="Centre, district or location"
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
                        </p>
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
                  drives.find((d) => d.id === selected)?.name ?? "Appointments"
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
createRoot(document.getElementById("root")!).render(<App />);
