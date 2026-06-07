# syntax=docker/dockerfile:1
# Dockerfile para Glama — construye el servidor MCP DESDE EL CÓDIGO de este repo
# (no via npx) para que Glama pueda hacer sus security scans y calcular el score.

# ── Build: compila el TypeScript a dist/ ──────────────────────────────────────
FROM node:20-alpine AS build
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install
COPY src ./src
RUN npm run build

# ── Runtime: solo dependencias de producción + dist ──────────────────────────
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
# El servidor exige que NEXUS_FINANCE_API_KEY empiece por "nf_" para arrancar.
# Glama solo introspecciona las definiciones de tools (ListTools) — no hace
# llamadas reales a la API — así que un valor de marcador basta para el build
# y el scoring. El usuario final configura su clave real al instalar.
ENV NEXUS_FINANCE_API_KEY=nf_glama_inspect
COPY package.json ./
RUN npm install --omit=dev
COPY --from=build /app/dist ./dist
# Transporte stdio (MCP). Glama se conecta por stdio para listar las tools.
ENTRYPOINT ["node", "dist/server.js"]
