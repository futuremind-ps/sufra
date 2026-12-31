FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production PORT=4000 DATABASE_PATH=/app/data/sufra.db
VOLUME ["/app/data"]
EXPOSE 4000
CMD ["node", "dist-server/index.js"]
