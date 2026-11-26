# Glacier Watch — Iceland glacier change explorer
FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787

WORKDIR /app

# Install exact dependency versions from the lockfile first (better layer caching)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# App code + committed offline data snapshot
COPY server.js ./
COPY scripts ./scripts
COPY public ./public
COPY data ./data

# Run as the unprivileged node user; it must own data/ so /api/refresh can rewrite the snapshot
RUN chown -R node:node /app/data
USER node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
