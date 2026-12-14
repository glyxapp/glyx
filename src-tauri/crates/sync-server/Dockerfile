# glyx-sync in a container. Build with this crate's folder as the context:
#
#   docker build -t glyx-sync -f src-tauri/crates/sync-server/Dockerfile src-tauri/crates/sync-server
#   docker run -d -p 8080:8080 -v glyx-sync-data:/data glyx-sync
#
# The crate is a member of Glyx's workspace, whose lints it takes (`[lints] workspace = true`).
# Built alone here, it has no workspace: that section is taken out for the build.
FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml ./
COPY src ./src
COPY web ./web
RUN sed -i '/^\[lints\]/,$d' Cargo.toml && cargo build --release

FROM debian:bookworm-slim
# The roots a sign-in with a provider (GLYX_SSO_*) checks the provider's certificate against.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd --system --home /data glyx && mkdir /data && chown glyx /data
COPY --from=build /src/target/release/glyx-sync /usr/local/bin/glyx-sync
USER glyx
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["glyx-sync", "--listen", "0.0.0.0:8080", "--data", "/data"]
