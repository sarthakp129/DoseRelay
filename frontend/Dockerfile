FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:mainline-trixie@sha256:09b0d3eda2aa592d2487f284519419015cab010d7df16cd0fe224b585fc60eb6 AS runtime
USER 0
RUN apt-get update -o APT::Update::Error-Mode=any \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-remove \
    && apt-get clean
COPY --chmod=0444 default.conf /etc/nginx/conf.d/default.conf
USER 101

FROM runtime AS local
COPY --chown=101:101 dist /usr/share/nginx/html

FROM runtime AS release
COPY --from=build /app/dist /usr/share/nginx/html
