import { useState } from "react";
import { api, ApiError } from "./client";
import { StatusPanel } from "./StatusPanel";

export function NewCredentials() {
  return (
    <>
      <label>
        Demo username
        <input
          name="username"
          required
          autoComplete="off"
          pattern={"[a-zA-Z][a-zA-Z0-9_\\-]{3,31}"}
          maxLength={32}
          placeholder="e.g. maple_42"
          aria-describedby="username-guide"
        />
        <span id="username-guide" className="hint">
          4–32 characters. Start with a letter, then use letters, digits, _ or
          -.
        </span>
      </label>
      <label>
        New password
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={72}
          aria-describedby="password-guide"
        />
        <span id="password-guide" className="hint">
          Use a unique demo password of at least 12 characters, up to 72 bytes.
        </span>
      </label>
    </>
  );
}

export function Login({
  busy,
  run,
  session,
}: {
  busy: boolean;
  run: (job: () => Promise<void>) => Promise<void>;
  session: () => Promise<void>;
}) {
  const [signup, setSignup] = useState(false);
  const [created, setCreated] = useState("");
  const [issue, setIssue] = useState("");
  return (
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
        key={signup ? "signup" : "login"}
        className="panel"
        onSubmit={(ev) => {
          ev.preventDefault();
          const form = new FormData(ev.currentTarget);
          const username = String(form.get("username")).trim().toLowerCase();
          const password = String(form.get("password"));
          setIssue("");
          void run(async () => {
            if (signup) {
              try {
                await api("/residents", "POST", { username, password });
                setCreated(username);
                setSignup(false);
              } catch (e) {
                if (e instanceof ApiError && e.status === 409)
                  setIssue("Username taken. Choose another demo username.");
                else throw e;
              }
              return;
            }
            await api(
              "/session",
              "POST",
              new URLSearchParams({ username, password }),
            );
            await session();
          });
        }}
      >
        <h2>{signup ? "Create a resident account" : "Sign in to DoseRelay"}</h2>
        {issue && <div role="alert">{issue}</div>}
        {signup ? (
          <>
            <p>
              Use a made-up username. Keep real personal and medical details out
              of this demo.
            </p>
            <NewCredentials />
          </>
        ) : (
          <>
            {created && (
              <p role="status">Account created. Sign in as {created}.</p>
            )}
            <label>
              Demo account
              <input
                name="username"
                defaultValue={created}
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
          </>
        )}
        <button disabled={busy}>{signup ? "Create account" : "Sign in"}</button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => {
            setIssue("");
            setCreated("");
            setSignup(!signup);
          }}
        >
          {signup ? "Back to sign in" : "Register as a resident"}
        </button>
      </form>
    </div>
  );
}
