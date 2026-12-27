# Sika Suite, production image. One npm dependency: the PostgreSQL driver.
FROM node:22-slim
# ffmpeg prepares the venues' short videos (src/videos.js).
RUN apt-get update -q && apt-get install -yq --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node server.js ./
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node public ./public
# The help pages are built with a local address: put the real one (search engines, shared links).
ARG PUBLIC_URL=
RUN if [ -n "$PUBLIC_URL" ] && [ -d public/docs ]; then \
  grep -rlF 'http://localhost:3000' public/docs | xargs -r sed -i "s|http://localhost:3000|$PUBLIC_URL|g"; fi
ENV NODE_ENV=production PORT=3000 TZ=Africa/Brazzaville
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
