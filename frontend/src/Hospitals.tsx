import { useEffect, useState } from "react";
import { MapPin, Search } from "lucide-react";
import { api } from "./client";

type Hospital = {
  id: string;
  name: string;
  location: string;
  district: string;
  region?: string;
  address?: string;
  pin?: string;
  kind?: string;
};

export function Hospitals({
  busy,
  refresh,
  view,
}: {
  busy: boolean;
  refresh: number;
  view: (h: Hospital) => void;
}) {
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [page, setPage] = useState<{
    items: Hospital[];
    next: string | null;
  }>();
  const [error, setError] = useState(false);
  const cursor = history.at(-1);
  useEffect(() => {
    let current = true;
    let next: string | null = null;
    const params = new URLSearchParams({ q: query, size: "12" });
    if (cursor) params.set("cursor", cursor);
    api<Hospital[]>("/clinics?" + params, "GET", undefined, undefined, {
      onCursor: (c) => {
        next = c;
      },
    })
      .then((items) => {
        if (current) {
          setPage({ items, next });
          setError(false);
        }
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [query, cursor, refresh]);
  function navigate(stack: string[]) {
    setPage(undefined);
    setError(false);
    setHistory(stack);
  }
  return (
    <>
      <form
        className="row search"
        onSubmit={(e) => {
          e.preventDefault();
          const q = String(new FormData(e.currentTarget).get("q")).trim();
          if (q !== query || cursor) {
            navigate([]);
            setQuery(q);
          }
        }}
      >
        <input
          name="q"
          aria-label="Search hospitals"
          placeholder="Hospital, city, district or PIN code"
          type="search"
          maxLength={100}
        />
        <button disabled={busy}>
          <Search size={16} />
          Search
        </button>
      </form>
      {error ? (
        <div role="alert">
          Could not load hospitals. Use Refresh to try again.
        </div>
      ) : !page ? (
        <p role="status">Loading hospitals…</p>
      ) : !page.items.length ? (
        <p>No hospitals match your search.</p>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {page.items.map((h) => (
            <article key={h.id}>
              <h2>{h.name}</h2>
              {h.kind && <small>{h.kind}</small>}
              <p>
                <MapPin size={16} />
                {[h.address, h.location, h.district, h.region, h.pin]
                  .filter(Boolean)
                  .join(", ")}
              </p>
              <button disabled={busy} onClick={() => view(h)}>
                View drives
              </button>
            </article>
          ))}
        </div>
      )}
      {(cursor || page?.next) && (
        <div className="row">
          <button
            disabled={!cursor || busy}
            onClick={() => navigate(history.slice(0, -1))}
          >
            Previous
          </button>
          Page {history.length + 1}
          <button
            disabled={!page?.next || busy}
            onClick={() => page?.next && navigate([...history, page.next])}
          >
            Next
          </button>
        </div>
      )}
    </>
  );
}
