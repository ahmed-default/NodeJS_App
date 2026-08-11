# ---- Build stage: install deps with dev tools available if ever needed ----
FROM node:18-alpine3.17 AS build

WORKDIR /app

# Copy only manifest files first so this layer is cached
# as long as dependencies don't change.
COPY package*.json ./

RUN npm ci --omit=dev

COPY . .

# ---- Runtime stage: minimal image, no build tools, no dev deps ----
FROM node:18-alpine3.17

WORKDIR /app

# Create a dedicated non-root user/group to run the app.
RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY --from=build --chown=appuser:appgroup /app .

USER appuser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:3000/live || exit 1

CMD ["node", "app.js"]