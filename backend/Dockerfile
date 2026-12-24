FROM eclipse-temurin:21-jdk AS probe
WORKDIR /probe
COPY Readiness.java ./
RUN javac Readiness.java

FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY .mvn .mvn
COPY mvnw pom.xml ./
COPY src src
RUN ./mvnw -B package -DskipTests

FROM scratch AS prebuilt
COPY target/doserelay-0.1.0-SNAPSHOT.jar /app/target/doserelay-0.1.0-SNAPSHOT.jar

FROM gcr.io/distroless/java21-debian13:nonroot@sha256:249e69f52732caa6fe4d316fbad209a624ca9652f9c3f61a0dfc91105bdee0e3 AS runtime
WORKDIR /app
COPY --from=probe --chmod=0444 /probe/Readiness.class ./
USER 10001:10001
ENTRYPOINT ["/usr/bin/java","-XX:MaxRAMPercentage=65","-jar","/app/service.jar"]

FROM runtime AS local
COPY --chmod=0444 --from=prebuilt /app/target/*.jar service.jar

FROM runtime AS release
COPY --chmod=0444 --from=build /app/target/*.jar service.jar
