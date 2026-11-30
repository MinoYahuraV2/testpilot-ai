# LibreOffice + Noto Sans Thai, used only to produce PDF fixtures.
FROM debian:trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-writer-nogui fonts-noto-core \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /work
ENTRYPOINT ["soffice", "--headless", "--convert-to", "pdf", "--outdir", "/work"]
