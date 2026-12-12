FROM node:24-bookworm-slim

ARG PI_VERSION=1.9.1
ARG USER_UID=1000
ARG USER_GID=1000

# Bootstrap HTTPS with Node's bundled CA roots before ca-certificates exists.
RUN node -e 'const fs = require("node:fs"); const p = "/etc/apt/sources.list.d/debian.sources"; fs.writeFileSync(p, fs.readFileSync(p, "utf8").replaceAll("http://", "https://")); fs.writeFileSync("/tmp/apt-ca.pem", require("node:tls").rootCertificates.join("\n"))' \
    && apt-get -o Acquire::https::CaInfo=/tmp/apt-ca.pem update \
    && apt-get -o Acquire::https::CaInfo=/tmp/apt-ca.pem install -y --no-install-recommends \
        bash ca-certificates git ripgrep python3 python3-venv make g++ procps \
    && rm -rf /var/lib/apt/lists/* /tmp/apt-ca.pem \
    && npm install -g --ignore-scripts "@earendil-works/pi-coding-agent@${PI_VERSION}"

# Match the host user so generated project files are not owned by root.
RUN groupmod --non-unique --gid "${USER_GID}" node \
    && usermod --non-unique --uid "${USER_UID}" --gid "${USER_GID}" node \
    && chown -R node:node /home/node

# Keep software outside the persistent home so a mounted volume cannot hide it.
COPY package.json package-lock.json /opt/pi-box/
RUN npm ci --prefix /opt/pi-box --omit=dev --ignore-scripts --legacy-peer-deps --no-audit --no-fund \
    && command -v flock >/dev/null
COPY themes/ /opt/pi-box/themes/
COPY extensions/ /opt/pi-box/extensions/
COPY init.mjs entrypoint.sh /opt/pi-box/

ENV HOME=/home/node
USER node
WORKDIR /workspace
ENTRYPOINT ["bash", "/opt/pi-box/entrypoint.sh"]
