// Preload before Express and pg. Sending telemetry requires an explicit endpoint.
if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  const { NodeSDK } = await import("@opentelemetry/sdk-node");
  const { HttpInstrumentation } =
    await import("@opentelemetry/instrumentation-http");
  const { PgInstrumentation } =
    await import("@opentelemetry/instrumentation-pg");
  const sdk = new NodeSDK({
    serviceName: "doserelay-" + process.env.APP_ROLE,
    instrumentations: [
      new HttpInstrumentation({ disableOutgoingRequestInstrumentation: true }),
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
    ],
  });
  sdk.start();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => void sdk.shutdown());
}
export {};
