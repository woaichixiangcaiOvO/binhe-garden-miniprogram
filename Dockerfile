FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY database/ ./database/
COPY miniprogram/ ./miniprogram/
COPY cloudfunctions/community/ ./cloudfunctions/community/
RUN cd cloudfunctions/community && npm ci --omit=dev --no-audit --no-fund
COPY web/ ./web/
ENV HOST=0.0.0.0 PORT=7860 BINHE_WEB_DATA=/var/lib/binhe
RUN mkdir -p /var/lib/binhe && chown node:node /var/lib/binhe
USER node
EXPOSE 7860
CMD ["node", "web/server.cjs"]
