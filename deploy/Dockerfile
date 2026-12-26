# The show on a server. Build from the project folder:  docker build -f deploy/Dockerfile -t blindrouter .
FROM rust:1-bookworm AS zktls
WORKDIR /w/zktls
RUN git clone -q https://github.com/tlsnotary/tlsn.git tlsn-src && git -C tlsn-src checkout -q dfd4944427809a046c3f0a0d0faaf45427f42ae7
COPY zktls/trip-zktls trip-zktls
RUN cd trip-zktls && CARGO_TARGET_DIR=../tlsn-src/target cargo build --release --locked

FROM node:22-bookworm-slim
RUN apt-get update -q && apt-get install -qy --no-install-recommends openssl curl ca-certificates jq tini && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://github.com/foundry-rs/foundry/releases/download/v1.5.1/foundry_v1.5.1_linux_amd64.tar.gz | tar xz -C /usr/local/bin anvil cast
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . .
COPY --from=zktls /w/zktls/tlsn-src/target/release/trip-zktls zktls/tlsn-src/target/release/trip-zktls
RUN chown -R node:node /app
USER node
ENV HOME=/home/node
ENTRYPOINT ["tini", "-g", "--"]
CMD ["bash", "deploy/run.sh"]
