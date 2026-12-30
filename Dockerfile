FROM oven/bun:1
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY server.ts game.ts black.json white.json index.html app.js style.css ./
USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "const res = await fetch('http://127.0.0.1:' + (Bun.env.PORT ?? 3000) + '/'); process.exit(res.ok ? 0 : 1)"]
CMD ["bun", "server.ts"]
