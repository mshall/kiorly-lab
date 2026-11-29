# Kiorly Lab Gateway. Build context: kiorly-lab/apps/gateway (docker build -f deploy/Dockerfile .)
# Zero runtime npm dependencies: the agent runs TypeScript directly on Node's built-in type stripping.
FROM node:24-alpine AS run
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY src ./src
# Non-root, read-only root filesystem friendly: the only writable path is /data.
RUN addgroup -S kx && adduser -S -G kx -h /data kx && mkdir -p /data && chown kx:kx /data
USER kx
VOLUME ["/data"]
# Status page: loopback only inside the container. Publish with `-p 127.0.0.1:8787:8787` and set status.host to 127.0.0.1 in a network namespace shared with the host (see LAB_GATEWAY.md).
# Device listeners are configured in the mounted config; publish only the analyzer-network ports you need.
ENV KIORLY_GATEWAY_CONFIG=/config/gateway.config.json
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "src/main.ts"]
CMD ["run"]
