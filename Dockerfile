# OpenAdmin — zero runtime npm dependencies.
FROM node:22.5-bookworm-slim AS runtime

RUN groupadd --system --gid 10001 openadmin \
 && useradd --system --uid 10001 --gid openadmin --home-dir /var/lib/openadmin --shell /usr/sbin/nologin openadmin \
 && mkdir -p /var/lib/openadmin /app \
 && chown -R openadmin:openadmin /var/lib/openadmin /app

WORKDIR /app
COPY --chown=openadmin:openadmin package.json ./
COPY --chown=openadmin:openadmin src ./src
COPY --chown=openadmin:openadmin bin ./bin

ENV NODE_ENV=production \
    OA_HOST=0.0.0.0 \
    OA_PORT=2222 \
    OA_DATA_DIR=/var/lib/openadmin

USER openadmin
EXPOSE 2222
VOLUME ["/var/lib/openadmin"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:2222/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

ENTRYPOINT ["node", "src/server.mjs"]
