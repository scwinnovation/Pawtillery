# Pawtillery: one Node process serving the built client and the game server on $PORT (default 3000).
# Accounts live in SQLite at $DATA_DIR/pawtillery.db, on the /app/data volume.
# Unverified: Docker was not available where this was written.

# Both stages run the same image: node_modules (with better-sqlite3's native addon) moves from
# the build stage to the runtime stage as it is, so the Node version and libc must match.
ARG NODE_IMAGE=node:22-slim

# ---- build: install everything, build the client into client/dist ----
FROM ${NODE_IMAGE} AS build
# better-sqlite3 ships prebuilt linux-x64/arm64 (glibc) addons, so npm ci normally compiles
# nothing. The toolchain is the fallback for a platform without one, and stays in this stage.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Manifests first so the npm ci layer is cached until dependencies change.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
RUN npm run build

# ---- run ----
FROM ${NODE_IMAGE}
ENV NODE_ENV=production
ENV DATA_DIR=/app/data
WORKDIR /app
# The server runs its TypeScript with tsx (a root devDependency), so node_modules comes over
# whole. The workspace links in node_modules/@paw point at the folders copied next to it.
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/shared ./shared
COPY --from=build /app/server ./server
COPY --from=build /app/client/package.json ./client/
COPY --from=build /app/client/dist ./client/dist
# The database directory belongs to the user the server runs as. It is made before VOLUME, so a
# new named volume starts out with this owner (a bind-mounted host dir keeps its own: make it
# writable by uid 1000).
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
USER node
EXPOSE 3000
CMD ["npm", "start"]
