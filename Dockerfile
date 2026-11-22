# Pawtillery: one Node process serving the built client and the game server on $PORT (default 3000).
# Unverified: Docker was not available where this was written.

# ---- build: install everything, build the client into client/dist ----
FROM node:22-slim AS build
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
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
# The server runs its TypeScript with tsx (a root devDependency), so node_modules comes over
# whole. The workspace links in node_modules/@paw point at the folders copied next to it.
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/shared ./shared
COPY --from=build /app/server ./server
COPY --from=build /app/client/package.json ./client/
COPY --from=build /app/client/dist ./client/dist
USER node
EXPOSE 3000
CMD ["npm", "start"]
