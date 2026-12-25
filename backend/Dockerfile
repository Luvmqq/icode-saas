FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
ARG MAVEN_REPO=https://repo.maven.apache.org/maven2
COPY pom.xml settings.xml ./
RUN --mount=type=cache,target=/root/.m2/repository-build,sharing=locked \
    mvn -B -ntp -s settings.xml -Dmaven.repo.local=/root/.m2/repository-build test-compile -DskipTests
COPY src ./src
RUN --mount=type=cache,target=/root/.m2/repository-build,sharing=locked \
    mvn -B -ntp -s settings.xml -Dmaven.repo.local=/root/.m2/repository-build package
FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/target/icode.jar /app/icode.jar
USER 10001
ENTRYPOINT ["java","-jar","icode.jar"]
