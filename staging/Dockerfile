FROM node:24.24.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 CHECKPOINT_DISABLE=1
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/admin/package.json apps/admin/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY server/package.json server/package-lock.json ./server/
RUN git config --global url.https://github.com/.insteadOf ssh://git@github.com/ && npm --prefix server ci --ignore-scripts --omit=dev --no-audit --no-fund
COPY apps ./apps
COPY packages ./packages
COPY shared ./shared
COPY server ./server
COPY www ./www
COPY staging/isolate-web.mjs staging/smoke.mjs ./staging/
RUN node staging/isolate-web.mjs /app/www
ENV NEXT_PUBLIC_API_URL=http://127.0.0.1:43100/api \
    NEXT_PUBLIC_BETTER_AUTH_URL=http://127.0.0.1:43100 \
    NEXT_PUBLIC_GAME_SERVER_URL=http://127.0.0.1:43167
RUN npm run build -w @domino2/api && npm run build -w @domino2/admin
RUN chown -R node:node /app
USER node
