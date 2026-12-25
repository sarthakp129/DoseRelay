import { api } from "./client";
import { StatusPanel } from "./StatusPanel";
export function Login({
  busy,
  run,
  session,
}: {
  busy: boolean;
  run: (job: () => Promise<void>) => Promise<void>;
  session: () => Promise<void>;
}) {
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
          Use a synthetic resident, staff or operator account and the password
          set during setup.
        </p>
      </form>
    </div>
  );
}
