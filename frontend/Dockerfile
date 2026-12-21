FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.28-alpine AS runtime
COPY --chmod=0444 default.conf /etc/nginx/conf.d/default.conf
USER 101

FROM runtime AS local
COPY --chown=101:101 dist /usr/share/nginx/html

FROM runtime AS release
COPY --from=build /app/dist /usr/share/nginx/html
