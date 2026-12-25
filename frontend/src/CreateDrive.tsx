import { api } from "./client";
export function CreateDrive({
  busy,
  run,
  saved,
}: {
  busy: boolean;
  run: (job: () => Promise<void>) => Promise<void>;
  saved: () => Promise<void>;
}) {
  return (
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
          await saved();
        });
      }}
    >
      <label>
        Capacity
        <input type="number" min="1" max="10000" name="capacity" required />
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
  );
}
