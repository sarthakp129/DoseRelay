import { useState, useEffect } from "react";
import { type Entry, date } from "./client";
export function Countdown({ until }: { until: string }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  return (
    <b>
      <span className="sr-only" aria-live="polite">
        {s > 60
          ? "Offer available"
          : s > 0
            ? "Less than a minute left"
            : "Checking expiry"}
      </span>
      <span aria-hidden="true">
        {s
          ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + " left"
          : "Checking expiry…"}
      </span>
    </b>
  );
}

export function Appointments({
  list,
  staff,
  busy,
  change,
}: {
  list: Entry[];
  staff: boolean;
  busy: boolean;
  change: (e: Entry, a: string) => void;
}) {
  return (
    <>
      {!list.length && <p>No appointments to display.</p>}
      {list.map((e) => (
        <article key={e.id}>
          <div className="row justify-between">
            <h2>{e.name}</h2>
            <small>{e.state.replace("_", " ")}</small>
          </div>
          <p>{date(e.starts_at)}</p>
          <p>
            Reference <b>DR-{e.id.slice(0, 8).toUpperCase()}</b>
          </p>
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
}
