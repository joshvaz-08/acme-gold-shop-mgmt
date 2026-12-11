FROM node:20-alpine
WORKDIR /app
COPY api/package.json .
RUN npm install --omit=dev
COPY api/ .
ENV NODE_OPTIONS=--max-old-space-size=200
USER node
CMD ["node","server.js"]
