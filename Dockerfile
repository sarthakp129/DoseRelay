# Package the CI-tested Vite bundle alongside the API for single-origin ECS demos.
FROM eclipse-temurin:21-jdk AS assembly
WORKDIR /build
COPY backend/target/doserelay-0.1.0-SNAPSHOT.jar app.jar
COPY frontend/dist BOOT-INF/classes/static
RUN jar --update --file app.jar BOOT-INF/classes/static
FROM eclipse-temurin:21-jre AS bundled
WORKDIR /app
COPY --chmod=0444 --from=assembly /build/app.jar service.jar
USER 10001:10001
ENTRYPOINT ["java","-XX:MaxRAMPercentage=65","-jar","/app/service.jar"]

FROM bundled AS aws
COPY --chmod=0444 rds.pem rds.pem
