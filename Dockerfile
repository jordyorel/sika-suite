# Sika Suite, production image. The app has no npm dependency: nothing to install.
FROM node:22-slim
WORKDIR /app
COPY package.json server.js ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
# The help pages are built with a local address: put the real one (search engines, shared links).
ARG PUBLIC_URL=
RUN if [ -n "$PUBLIC_URL" ] && [ -d public/docs ]; then \
  grep -rlF 'http://localhost:3000' public/docs | xargs -r sed -i "s|http://localhost:3000|$PUBLIC_URL|g"; fi
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production PORT=3000 SIKA_DB=/data/sika-suite.db TZ=Africa/Brazzaville
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
