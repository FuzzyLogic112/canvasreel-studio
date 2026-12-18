FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build:client

FROM oven/bun:1.4.5
WORKDIR /app
ENV HOST=0.0.0.0 NODE_ENV=production PORT=3000 DATA_DIR=/app/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/client/dist ./client/dist
COPY --from=build /app/server ./server
COPY --from=build /app/drizzle ./drizzle
RUN mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["bun", "run", "server/src/index.ts"]
