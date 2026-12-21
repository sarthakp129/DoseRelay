FROM eclipse-temurin:21-jdk AS build
WORKDIR /app
COPY .mvn .mvn
COPY mvnw pom.xml ./
COPY src src
RUN ./mvnw -B package -DskipTests

FROM scratch AS prebuilt
COPY target/doserelay-0.1.0-SNAPSHOT.jar /app/target/doserelay-0.1.0-SNAPSHOT.jar

FROM eclipse-temurin:21-jre AS runtime
WORKDIR /app
USER 10001:10001
ENTRYPOINT ["java","-XX:MaxRAMPercentage=65","-jar","/app/service.jar"]

FROM runtime AS local
COPY --chmod=0444 --from=prebuilt /app/target/*.jar service.jar

FROM runtime AS release
COPY --chmod=0444 --from=build /app/target/*.jar service.jar
