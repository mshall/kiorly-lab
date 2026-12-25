# Kiorly Lab web (Vite SPA) image: static build served by nginx, which also proxies the API so the browser stays same-origin (no CORS, relative /api/v1).
# Build from the repository root; every VITE_* value is baked in at BUILD time (Vite), so pass them as build args:
#   docker build -f apps/web/Dockerfile -t kiorly-lab-web \
#     --build-arg VITE_KIORLY_HOME_URL=https://home.example.com --build-arg VITE_SESSION_IDLE_MINUTES=30 .
# Run (API_UPSTREAM = where the API is reachable from this container; the Lab machine API lives under /api/v1/integration/v1 and is proxied with the rest of /api/):
#   docker run -p 8080:8080 -e API_UPSTREAM=http://api:3200 kiorly-lab-web
# Without Docker: `VITE_KIORLY_HOME_URL=... npm run build -w web` writes apps/web/dist (serve it behind any proxy that forwards /api/ to the API).
FROM node:26-bookworm-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages ./packages
COPY vendor ./vendor
RUN npm ci
COPY apps/web ./apps/web
ARG VITE_KIORLY_HOME_URL=""
ARG VITE_MY_WEBSITE_URL=""
ARG VITE_SESSION_IDLE_MINUTES=""
ARG VITE_BUILD_ID=""
ARG VITE_DOCUMENT_CAPTURE_SDK=""
ENV VITE_KIORLY_HOME_URL=$VITE_KIORLY_HOME_URL VITE_MY_WEBSITE_URL=$VITE_MY_WEBSITE_URL VITE_SESSION_IDLE_MINUTES=$VITE_SESSION_IDLE_MINUTES VITE_BUILD_ID=$VITE_BUILD_ID VITE_DOCUMENT_CAPTURE_SDK=$VITE_DOCUMENT_CAPTURE_SDK
RUN npm run build -w web

# nginx-unprivileged: same entrypoint/templating, runs as uid 101, already listens on 8080 (no root, no privileged port).
FROM nginxinc/nginx-unprivileged:1.30-alpine AS web
USER root
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --chmod=755 apps/web/nginx-resolver.sh /docker-entrypoint.d/15-resolver.sh
RUN touch /etc/nginx/resolver.conf && chown nginx:nginx /etc/nginx/resolver.conf
ENV API_UPSTREAM=http://api:3200 NGINX_PORT=8080
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
