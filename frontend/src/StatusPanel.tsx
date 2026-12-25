import { api } from "./client";
import { useEffect, useState } from "react";
import { Activity, CircleCheck, CircleAlert, RefreshCw } from "lucide-react";
type Status = "checking" | "up" | "down";

export function StatusPanel() {
  const [status, setStatus] = useState<Status>("checking");
  const [time, setTime] = useState("");

  async function check() {
    setStatus("checking");
    try {
      const ready =
        (
          await api<{ status: string }>(
            "/ops/health",
            "GET",
            undefined,
            undefined,
            { timeout: 5000 },
          )
        ).status === "UP";
      setStatus(ready ? "up" : "down");
    } catch {
      setStatus("down");
    } finally {
      setTime(
        new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }),
      );
    }
  }

  useEffect(() => {
    void check();
  }, []);
  const Icon =
    status === "checking"
      ? Activity
      : status === "up"
        ? CircleCheck
        : CircleAlert;
  return (
    <>
      <section aria-live="polite" aria-live="polite" className={status}>
        <Icon size={32} />
        <div>
          <h2>
            {status === "checking"
              ? "Checking services…"
              : status === "up"
                ? "Service available"
                : "Service unavailable"}
          </h2>
          <p>
            {status === "down"
              ? "Check the API and database, then try again."
              : status === "up"
                ? "The API passed its health check."
                : "Waiting for the API."}
          </p>
        </div>
      </section>
      <footer>
        <button disabled={status === "checking"} onClick={check}>
          <RefreshCw size={16} />
          Check again
        </button>
        {time && <span>Last checked {time} IST</span>}
      </footer>
    </>
  );
}
