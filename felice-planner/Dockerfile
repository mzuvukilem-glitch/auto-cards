# Alur & Felice Planner: one container serves the API and the built web app.
# The folder layout inside the image matches the repository, because the server finds web/dist at ../../web/dist.

FROM node:26-slim AS build
WORKDIR /app
# Dependencies first, so this layer is reused when only source files change.
COPY package.json package-lock.json .npmrc ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app .
RUN npm prune --omit=dev
# A host volume (Railway: /data) holds the database and the safety copies. Set DB_PATH and BACKUP_DIR to folders on it.
WORKDIR /app/server
EXPOSE 4000
# Run node directly (not through npm) so it is PID 1 and receives the stop signal, which closes the database cleanly.
CMD ["node", "src/index.ts"]
