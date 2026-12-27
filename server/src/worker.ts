import { SQS } from "@aws-sdk/client-sqs";
import { setTimeout as sleep } from "node:timers/promises";
import { db, role, log, close, code } from "./db.js";
import { deliver, publish, sweep } from "./delivery.js";
import { writeFile } from "node:fs/promises";
if (role !== "worker") throw Error("Expected worker role");
const QueueUrl = process.env.QUEUE_URL;
const sqs = QueueUrl ? new SQS({ maxAttempts: 2 }) : undefined;
const timeout = () => ({ abortSignal: AbortSignal.timeout(8000) });
async function consume() {
  if (!sqs) return;
  const { Messages } = await sqs.receiveMessage(
    { QueueUrl, WaitTimeSeconds: 2, MaxNumberOfMessages: 10 },
    timeout(),
  );
  for (const message of Messages ?? []) {
    try {
      await deliver(message.Body ?? "");
      await sqs.deleteMessage(
        { QueueUrl, ReceiptHandle: message.ReceiptHandle },
        timeout(),
      );
    } catch {
      log.error("Message left for redelivery");
    }
  }
}
const stop = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => stop.abort());
async function loop(job: string, delay: number, run: () => Promise<unknown>) {
  while (!stop.signal.aborted) {
    const start = performance.now();
    try {
      await run();
      if (job === "sweep")
        await writeFile("/tmp/doserelay-worker", String(Date.now()));
      log.debug({ job, ms: performance.now() - start }, "Job completed");
    } catch (e) {
      log.error({ job, code: code(e) }, "Job failed");
    }
    try {
      await sleep(delay, null, { signal: stop.signal });
    } catch (e) {
      if (!stop.signal.aborted) throw e;
    }
  }
}
await Promise.all([
  loop("sweep", 1000, sweep),
  loop("publish", 500, () =>
    publish(
      sqs
        ? async (id) => {
            await sqs.sendMessage({ QueueUrl, MessageBody: id }, timeout());
          }
        : deliver,
    ),
  ),
  loop("prune", 60000, () => db.query("SELECT prune_request_keys()")),
  ...(sqs ? [loop("consume", 1000, consume)] : []),
]);
sqs?.destroy();
await close();
