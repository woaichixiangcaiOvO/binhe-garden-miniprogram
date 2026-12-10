FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY database/001_formal.sql database/002_cloudbase_rpc.sql database/008_account_administration.sql ./database/
COPY miniprogram/assets/binbin-welcome.jpg ./miniprogram/assets/
COPY web/ ./web/
ENV HOST=0.0.0.0 PORT=7860 BINHE_WEB_DATA=/var/lib/binhe
RUN mkdir -p /var/lib/binhe && chown node:node /var/lib/binhe
USER node
EXPOSE 7860
CMD ["node", "web/server.cjs"]
