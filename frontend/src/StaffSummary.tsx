import { useEffect, useState } from "react";
import { api, type Entry } from "./client";

type Summary = {
  items: Entry[];
  counts: Record<string, number>;
  total: number;
  nextCursor: string | null;
};

export function StaffSummary({
  drive,
  name,
  refresh,
  render,
}: {
  drive: string;
  name: string;
  refresh: number;
  render: (entries: Entry[]) => React.ReactNode;
}) {
  const [reference, setReference] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [page, setPage] = useState<Summary>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const cursor = history.at(-1);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      async () => {
        const params = new URLSearchParams({
          ref: reference.trim().replace(/^DR-/i, ""),
        });
        if (cursor) params.set("cursor", cursor);
        try {
          const result = await api<Summary>(
            "/drives/" + drive + "/summary?" + params,
          );
          if (current) {
            setPage(result);
            setError("");
          }
        } catch {
          if (current) setError("Could not refresh appointments.");
        }
      },
      reference ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [drive, reference, cursor, refresh, retry]);

  function navigate(stack: string[]) {
    setPage(undefined);
    setError("");
    setHistory(stack);
  }

  return (
    <>
      <h2 className="mt-8">
        {name} {page && "· " + page.total + " records"}
      </h2>
      <div className="row my-4">
        {Object.entries(page?.counts ?? {}).map(([state, count]) => (
          <small key={state}>
            {state.replace("_", " ")} {count}
          </small>
        ))}
      </div>
      <input
        placeholder="Search reference"
        aria-label="Search reference"
        value={reference}
        onChange={(e) => {
          setReference(e.target.value);
          navigate([]);
        }}
      />
      {error ? (
        <p role="alert">
          {error} <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </p>
      ) : !page ? (
        <p role="status">Loading appointments…</p>
      ) : (
        render(page.items)
      )}
      <nav className="row" aria-label="Appointment pages">
        <button
          disabled={!history.length}
          onClick={() => navigate(history.slice(0, -1))}
        >
          Previous
        </button>
        <span aria-live="polite">Page {history.length + 1}</span>
        <button
          disabled={!page?.nextCursor || !!error}
          onClick={() => {
            if (page?.nextCursor) navigate([...history, page.nextCursor]);
          }}
        >
          Next
        </button>
      </nav>
    </>
  );
}
