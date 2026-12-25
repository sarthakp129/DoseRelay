// Summarize completed benchmark-series.sh runs. Never drop failed trials.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = (name) => readFileSync(join(process.argv[2], name), "utf8");
const ms = (v) => {
  const [, value, unit] = v.match(/^([.\d]+)(µs|ms|s)$/);
  return Number(value) * { µs: 0.001, ms: 1, s: 1000 }[unit];
};
function spread(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return [sorted[2], sorted[0], sorted[4]].map((v) => +v.toFixed(3));
}
const revision = read("revision").trim();
if (!/^[a-f0-9]{40}$/.test(revision)) throw Error("Missing revision");
const results = [];
for (const type of [0, 1]) {
  const runs = [];
  for (let i = 1; i <= 5; i++) {
    const file = i + "-" + type + ".log";
    const log = read(file);
    const result = log.trimEnd().split("\n").at(-1);
    if (!["PASS", "FAIL"].includes(result))
      throw Error(file + " is incomplete");
    const line = (name) =>
      log.split("\n").find((l) => l.trimStart().startsWith(name + "."));
    const metric = (name) =>
      Number(line(name).split(":")[1].trim().split(/\s/)[0]);
    const percentile = (name, p) =>
      ms(
        line(name)
          .split("p(" + p + ")=")[1]
          .trim()
          .split(/\s/)[0],
      );
    const [failed, total] = line("http_req_failed")
      .match(/(\d+) out of (\d+)/)
      .slice(1)
      .map(Number);
    const run = {
      file,
      result,
      confirmed: metric("confirmed"),
      waiting: metric("waiting"),
      failed,
      total,
      httpPerSec: parseFloat(line("http_reqs").match(/([.\d]+)\/s/)[1]),
      p95: percentile("allocation_ms", 95),
      p99: percentile("allocation_ms", 99),
      delivered: log.match(/Inbox deliveries: (\d+)/)?.[1] ?? "unchecked",
    };
    if (type)
      for (const rate of [10, 25, 50])
        for (const p of [95, 99]) {
          run["write" + rate + "p" + p] = percentile("write_ms_at_" + rate, p);
        }
    runs.push(run);
  }
  const summary = {};
  for (const key of Object.keys(runs[0]))
    if (typeof runs[0][key] === "number") {
      summary[key] = spread(runs.map((r) => r[key]));
    }
  results.push({
    revision,
    type: type ? "paced" : "burst",
    runs,
    medianMinMax: summary,
  });
  if (runs.some((r) => r.result !== "PASS")) process.exitCode = 1;
}
console.log(JSON.stringify(results, null, 2));
