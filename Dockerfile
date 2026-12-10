FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    curl \
    ca-certificates \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json server.js remote-stream.js abr.js ./
COPY public ./public

ENV NODE_ENV=production
ENV PUBLIC_SERVER=1
ENV PORT=8010

EXPOSE 8010
CMD ["node", "server.js", "--no-open"]
