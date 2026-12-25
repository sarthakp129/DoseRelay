# Package the CI-tested Vite bundle alongside the API for single-origin ECS demos.
FROM eclipse-temurin:21-jdk AS assembly
WORKDIR /build
COPY backend/target/doserelay-0.1.0-SNAPSHOT.jar app.jar
COPY frontend/dist BOOT-INF/classes/static
RUN jar --update --file app.jar BOOT-INF/classes/static
FROM gcr.io/distroless/java21-debian13:nonroot@sha256:249e69f52732caa6fe4d316fbad209a624ca9652f9c3f61a0dfc91105bdee0e3 AS base_runtime
WORKDIR /app
COPY --chmod=0444 --from=assembly /build/app.jar service.jar
USER 10001:10001
ENTRYPOINT ["/usr/bin/java","-XX:MaxRAMPercentage=65","-jar","/app/service.jar"]

FROM base_runtime AS aws
COPY --chmod=0444 rds.pem rds.pem

FROM base_runtime AS bundled
