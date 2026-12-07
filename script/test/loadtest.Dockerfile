# Same PostgreSQL/PostGIS major versions as the CI test suite.
FROM node:22-bullseye AS node
FROM postgis/postgis:16-3.4
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && \
    apt-get update && apt-get install -y --no-install-recommends \
      chromium sudo openssh-server gnupg procps python3 make g++ ca-certificates fonts-liberation && \
    rm -rf /var/lib/apt/lists/* && \
    useradd -m -s /bin/bash einfo-load && \
    printf 'einfo-load ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/einfo-load && \
    chmod 0440 /etc/sudoers.d/einfo-load
WORKDIR /opt/einfo
COPY . .
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN npm ci --no-audit --no-fund && npm ci --prefix e2e --no-audit --no-fund && \
    chown -R einfo-load:einfo-load /opt/einfo
ENTRYPOINT ["/bin/bash", "/opt/einfo/script/test/loadtest-container.sh"]
