FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json ./
COPY apps/api/package.json ./apps/api/package.json
RUN npm install --workspace=apps/api --include-workspace-root=false
COPY apps/api ./apps/api
COPY docs/api/openapi.yaml ./docs/api/openapi.yaml
RUN npm --workspace=apps/api run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S nodejs && adduser -S medicore -G nodejs
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/src/db/migrations ./apps/api/dist/db/migrations
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/docs/api/openapi.yaml ./docs/api/openapi.yaml
RUN mkdir -p /app/data && chown -R medicore:nodejs /app
USER medicore
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://localhost:4000/health || exit 1
CMD ["node", "apps/api/dist/server.js"]
