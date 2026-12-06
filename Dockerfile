# syntax=docker/dockerfile:1

FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /app

COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml web/.npmrc ./web/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    cd web && pnpm install --frozen-lockfile

COPY web/ ./web/
RUN cd web && pnpm build

FROM node:24-alpine
WORKDIR /app

COPY --from=build /app/web/build ./build
COPY --from=build /app/web/node_modules ./node_modules
COPY --from=build /app/web/drizzle ./drizzle

ENV NODE_ENV=production \
    DATABASE_URL=file:/app/data/atbot.db \
    PORT=3000 \
    ORIGIN=http://localhost:3000

VOLUME /app/data
EXPOSE 3000

CMD ["node", "build"]
