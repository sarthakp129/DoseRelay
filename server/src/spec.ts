import { STATUS_CODES } from "node:http";
const paths: Record<string, Record<string, unknown>> = {};
function route(
  method: string,
  path: string,
  summary: string,
  status = 200,
  fields: Record<string, string> = {},
) {
  const write = method !== "get",
    login = method === "post" && path === "/session";
  const headers = write
    ? ["X-CSRF-TOKEN", ...(path === "/entries" ? ["Idempotency-Key"] : [])]
    : [];
  const keys = Object.keys(fields);
  const schema =
    path === "/admin/accounts/{id}"
      ? {
          oneOf: ["active", "code"].map((key) => ({
            type: "object",
            additionalProperties: false,
            required: [key],
            properties: { [key]: { type: fields[key] } },
          })),
        }
      : {
          type: "object",
          required: keys,
          properties: Object.fromEntries(
            keys.map((k) => [k, { type: fields[k] }]),
          ),
        };
  const operation = {
    summary,
    security:
      login ||
      path === "/residents" ||
      path === "/csrf" ||
      path.startsWith("/ops/health")
        ? []
        : [{ session: [] }],
    parameters: [
      ...(path.includes("{id}")
        ? [
            {
              in: "path",
              name: "id",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ]
        : []),
      ...headers.map((name) => ({
        in: "header",
        name,
        required: true,
        schema: { type: "string" },
      })),
    ],
    ...(keys.length
      ? {
          requestBody: {
            required: true,
            content: {
              [login
                ? "application/x-www-form-urlencoded"
                : "application/json"]: {
                schema,
              },
            },
          },
        }
      : {}),
    responses: {
      [status]: { description: STATUS_CODES[status] },
      default: { description: "Problem detail with status and requestId" },
    },
  };
  (paths["/api/v1" + path] ??= {})[method] = operation;
}
route("post", "/session", "Sign in using a fresh CSRF token", 204, {
  username: "string",
  password: "string",
});
const credentials = { username: "string", password: "string" };
const hospital = {
  name: "string",
  region: "string",
  district: "string",
  location: "string",
  address: "string",
  pin: "string",
  kind: "string",
};
route(
  "post",
  "/residents",
  "Register a synthetic resident as a guest",
  201,
  credentials,
);
for (const page of ["summary", "accounts", "hospitals", "history"])
  route("get", "/admin/" + page, "Admin only · " + page);
route("post", "/admin/hospitals", "Register hospital", 201, {
  ...hospital,
  code: "string",
});
route("put", "/admin/hospitals/{id}", "Edit hospital details", 200, hospital);
route(
  "patch",
  "/admin/hospitals/{id}/status",
  "Activate or deactivate hospital",
  204,
  { active: "boolean" },
);
route("post", "/admin/staff", "Create staff at active hospital", 201, {
  ...credentials,
  code: "string",
});
route(
  "patch",
  "/admin/accounts/{id}",
  "Set access or assign staff by hospital code",
  204,
  { active: "boolean", code: "string" },
);
route("delete", "/session", "Sign out", 204);
for (const [path, label] of Object.entries({
  "/csrf": "Get a CSRF token",
  "/me": "Current account",
  "/me/entries": "Appointment history",
  "/me/inbox": "Notifications",
  "/clinics": "Clinics",
  "/drives": "Drives",
  "/drives/{id}/summary": "Staff summary",
  "/ops/summary": "Operator metrics",
  "/ops/prometheus": "Prometheus scrape",
  "/ops/health": "Health",
  "/ops/health/liveness": "Process",
  "/ops/health/readiness": "Database",
}))
  route("get", path, label);
route("post", "/drives", "Create drive", 201, {
  capacity: "integer",
  opens: "string",
  cutoff: "string",
  start: "string",
});
route("post", "/drives/{id}/publish", "Publish drive", 204);
route("post", "/entries", "Book or queue", 201, { driveId: "string" });
for (const action of ["accept", "decline", "cancel"])
  route("post", "/entries/{id}/" + action, action);
route("post", "/check-ins", "Check in", 200, { entryId: "string" });
route("post", "/ops/outbox/{id}/requeue", "Retry exhausted delivery", 204);
export const spec = {
  openapi: "3.0.3",
  info: { title: "DoseRelay", version: "1.0" },
  paths,
  components: {
    securitySchemes: {
      session: { type: "apiKey", in: "cookie", name: "SESSION" },
    },
  },
};
