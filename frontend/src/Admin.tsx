import { useEffect, useState } from "react";
import { Building2, Search, UserPlus } from "lucide-react";
import { api, ApiError, date } from "./client";
import { NewCredentials } from "./Login";

type Hospital = {
  id: string;
  code: string;
  name: string;
  region: string | null;
  district: string;
  location: string;
  address: string | null;
  pin: string | null;
  kind: string | null;
  active: boolean;
  staff: number;
};
type Member = {
  id: string;
  login: string;
  role: "RESIDENT" | "STAFF";
  code: string | null;
  name: string | null;
  active: boolean;
};
type Event = {
  id: string;
  login: string;
  action: string;
  subject: string;
  changed_at: string;
};
type RecordItem = Hospital | Member | Event;
type Page = { items: RecordItem[]; next: string | null };
type Editor =
  | { type: "hospital"; hospital?: Hospital }
  | { type: "staff"; code?: string }
  | { type: "assign"; member: Member };

function HospitalFields({ hospital: h }: { hospital?: Hospital }) {
  return (
    <div className="admin-fields">
      {!h && <CodeField />}
      <label>
        Hospital name
        <input name="name" defaultValue={h?.name} maxLength={100} required />
      </label>
      <label>
        Hospital type
        <select name="kind" defaultValue={h?.kind ?? ""} required>
          <option value="" disabled>
            Select type
          </option>
          {["Public", "Private", "University", "Community", "Other"].map(
            (k) => (
              <option key={k}>{k}</option>
            ),
          )}
        </select>
      </label>
      <label>
        State
        <input
          name="region"
          defaultValue={h?.region ?? ""}
          maxLength={100}
          required
        />
      </label>
      <label>
        District
        <input
          name="district"
          defaultValue={h?.district}
          maxLength={100}
          required
        />
      </label>
      <label>
        City or locality
        <input
          name="location"
          defaultValue={h?.location}
          maxLength={100}
          required
        />
      </label>
      <label>
        Street address
        <input
          name="address"
          defaultValue={h?.address ?? ""}
          maxLength={160}
          required
        />
      </label>
      <label>
        PIN code
        <input
          name="pin"
          defaultValue={h?.pin ?? ""}
          inputMode="numeric"
          pattern="[1-9][0-9]{5}"
          maxLength={6}
          required
        />
      </label>
    </div>
  );
}

function CodeField({ code }: { code?: string }) {
  return (
    <label>
      Hospital code
      <input
        name="code"
        defaultValue={code}
        placeholder="e.g. HSP-001"
        pattern={"[A-Za-z0-9][A-Za-z0-9\\-]{2,19}"}
        maxLength={20}
        required
      />
      <span className="hint">
        3–20 letters, numbers or hyphens. Start with a letter or number.
      </span>
    </label>
  );
}

export function Admin({
  tab,
  busy,
  refresh,
  run,
  reload,
  expire,
}: {
  tab: string;
  busy: boolean;
  refresh: number;
  run: (job: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
  expire: () => void;
}) {
  const [page, setPage] = useState<Page>();
  const [query, setQuery] = useState("");
  const [stack, setStack] = useState<string[]>([]);
  const [editor, setEditor] = useState<Editor>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [readError, setReadError] = useState(false);
  const cursor = stack.at(-1);
  const list = tab === "Activity" ? "history" : tab.toLowerCase();
  useEffect(() => {
    let current = true;
    const params = new URLSearchParams({ q: query });
    if (cursor) params.set("cursor", cursor);
    api<Page>("/admin/" + list + "?" + params)
      .then((data) => {
        if (current) {
          setPage(data);
          setReadError(false);
        }
      })
      .catch((e) => {
        if (!current) return;
        if (e instanceof ApiError && e.status === 401) expire();
        else setReadError(true);
      });
    return () => {
      current = false;
    };
  }, [list, query, cursor, refresh]);
  function edit(form?: Editor) {
    setEditor(form);
    setError("");
    setNotice("");
  }
  function go(pages: string[]) {
    setPage(undefined);
    setStack(pages);
    setReadError(false);
  }
  function save(
    path: string,
    method: string,
    body: unknown,
    success: string,
    conflict: string,
  ) {
    setError("");
    setNotice("");
    void run(async () => {
      try {
        await api("/admin/" + path, method, body);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) setError(conflict);
        else if (e instanceof ApiError && e.status === 422)
          setError(
            "Check the hospital code. Only active hospitals can receive staff.",
          );
        else throw e;
        return;
      }
      setEditor(undefined);
      setNotice(success);
      await reload();
    });
  }
  function toggle(item: Member | Hospital) {
    const hospital = "staff" in item;
    const subject = hospital ? item.name : item.login;
    const action = item.active
      ? hospital
        ? "Deactivate"
        : "Disable"
      : hospital
        ? "Activate"
        : "Enable";
    if (
      !confirm(
        action +
          " " +
          subject +
          "?" +
          (hospital
            ? " Appointment history will be kept."
            : " This invalidates existing sessions."),
      )
    )
      return;
    save(
      hospital ? "hospitals/" + item.id + "/status" : "accounts/" + item.id,
      "PATCH",
      { active: !item.active },
      subject + " access updated.",
      hospital
        ? "Refresh and check for upcoming published drives. These must finish before deactivation."
        : "Refresh and check for upcoming active appointments. Resolve them before disabling this account.",
    );
  }
  return (
    <div className="admin">
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      {error && <div role="alert">{error}</div>}
      {editor ? (
        <form
          className="panel admin-editor"
          onSubmit={(e) => {
            e.preventDefault();
            const data = Object.fromEntries(new FormData(e.currentTarget));
            if (editor.type === "hospital") {
              const h = editor.hospital;
              save(
                h ? "hospitals/" + h.id : "hospitals",
                h ? "PUT" : "POST",
                data,
                String(data.name) +
                  " saved · " +
                  (h?.code ?? String(data.code).toUpperCase()),
                "Hospital code already exists. Choose a different code.",
              );
            } else if (editor.type === "staff") {
              save(
                "staff",
                "POST",
                data,
                "Staff account created for " +
                  data.username +
                  " · " +
                  String(data.code).toUpperCase(),
                "Username taken. Choose another demo username.",
              );
            } else {
              save(
                "accounts/" + editor.member.id,
                "PATCH",
                data,
                editor.member.login +
                  " reassigned. Sign in again to use the new assignment.",
                "Choose a different active hospital.",
              );
            }
          }}
        >
          {editor.type === "hospital" ? (
            <>
              <h2>
                {editor.hospital
                  ? "Edit hospital · " + editor.hospital.code
                  : "Register hospital"}
              </h2>
              <p>Use fictional details. Hospital codes are permanent.</p>
              <HospitalFields hospital={editor.hospital} />
            </>
          ) : editor.type === "staff" ? (
            <>
              <h2>Create staff account</h2>
              <p>Use a synthetic staff login. Copy the code from Hospitals.</p>
              <CodeField code={editor.code} />
              <NewCredentials />
            </>
          ) : (
            <>
              <h2>Reassign {editor.member.login}</h2>
              <p>
                Currently at {editor.member.name} · {editor.member.code}.
                Reassignment ends this staff member’s sessions.
              </p>
              <CodeField />
            </>
          )}
          <div className="row">
            <button disabled={busy}>
              {editor.type === "hospital"
                ? "Save hospital"
                : editor.type === "staff"
                  ? "Create staff"
                  : "Save assignment"}
            </button>
            <button
              type="button"
              className="plain"
              disabled={busy}
              onClick={() => edit()}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="admin-toolbar">
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const q = String(new FormData(e.currentTarget).get("q")).trim();
                if (q !== query || stack.length) {
                  go([]);
                  setQuery(q);
                } else void run(reload);
              }}
            >
              <input
                name="q"
                type="search"
                maxLength={100}
                defaultValue={query}
                aria-label={"Search " + tab}
                placeholder={
                  tab === "Hospitals"
                    ? "Name, code, district or PIN"
                    : tab === "Accounts"
                      ? "Username, role or hospital code"
                      : "Action, account or code"
                }
              />
              <button className="plain" disabled={busy}>
                <Search size={16} />
                Search
              </button>
            </form>
            {tab === "Hospitals" && (
              <button
                disabled={busy}
                onClick={() => edit({ type: "hospital" })}
              >
                <Building2 size={17} />
                Add hospital
              </button>
            )}
            {tab === "Accounts" && (
              <button disabled={busy} onClick={() => edit({ type: "staff" })}>
                <UserPlus size={17} />
                Add staff
              </button>
            )}
          </div>
          {readError ? (
            <div role="alert">
              Could not load {tab.toLowerCase()}. Use Refresh to try again.
            </div>
          ) : !page ? (
            <p role="status">Loading {tab.toLowerCase()}…</p>
          ) : !page.items.length ? (
            <p>No matching records.</p>
          ) : (
            page.items.map((item) => (
              <article key={item.id} className="admin-record">
                {"action" in item ? (
                  <>
                    <div>
                      <h2>{item.action}</h2>
                      <p>{item.subject}</p>
                    </div>
                    <small>
                      {date(item.changed_at)} · {item.login}
                    </small>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="row">
                        <h2>{"staff" in item ? item.name : item.login}</h2>
                        <span className={item.active ? "enabled" : "disabled"}>
                          {item.active ? "Active" : "Inactive"}
                        </span>
                      </div>
                      {"staff" in item ? (
                        <>
                          <p>
                            {item.code} · {item.location}, {item.district}{" "}
                            {item.pin}
                          </p>
                          <small>
                            {item.staff} active staff
                            {item.kind ? " · " + item.kind : ""}
                          </small>
                        </>
                      ) : (
                        <p>
                          {item.role === "STAFF"
                            ? "Staff · " + item.name + " · " + item.code
                            : "Resident"}
                        </p>
                      )}
                    </div>
                    <div className="row">
                      {"staff" in item ? (
                        <>
                          <button
                            className="plain"
                            disabled={busy}
                            onClick={() =>
                              edit({ type: "hospital", hospital: item })
                            }
                          >
                            Edit
                          </button>
                          {item.active && (
                            <button
                              className="plain"
                              disabled={busy}
                              onClick={() =>
                                edit({ type: "staff", code: item.code })
                              }
                            >
                              Add staff
                            </button>
                          )}
                        </>
                      ) : (
                        item.role === "STAFF" && (
                          <button
                            className="plain"
                            disabled={busy}
                            onClick={() =>
                              edit({ type: "assign", member: item })
                            }
                          >
                            Reassign
                          </button>
                        )
                      )}
                      <button
                        className="plain"
                        disabled={busy}
                        onClick={() => toggle(item)}
                      >
                        {"staff" in item
                          ? item.active
                            ? "Deactivate"
                            : "Activate"
                          : item.active
                            ? "Disable"
                            : "Enable"}
                      </button>
                    </div>
                  </>
                )}
              </article>
            ))
          )}
          {(stack.length > 0 || page?.next) && (
            <div className="row">
              <button
                disabled={busy || !stack.length}
                onClick={() => go(stack.slice(0, -1))}
              >
                Previous
              </button>
              Page {stack.length + 1}
              <button
                disabled={busy || !page?.next}
                onClick={() => page?.next && go([...stack, page.next])}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
