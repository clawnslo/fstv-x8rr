# Pinned fork of x8rr/movies @ 831246f986946146509a1c92c1a19ddb079a1747.
# Upstream notes: scrapers execute third-party JS/wasm with node:vm, which is
# NOT a security boundary. Run isolated, non-root, no extra secrets.
FROM oven/bun:1.3.13-alpine
WORKDIR /app
COPY package.json bun.lock* ./
COPY patches/ patches/
RUN bun install --frozen-lockfile 2>/dev/null || bun install
COPY src/ src/
COPY public/ public/
EXPOSE 3000
USER bun
ENV HOST=0.0.0.0 PORT=3000
CMD ["bun", "src/index.js"]
