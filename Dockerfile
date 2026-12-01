# Native web client + WS→UDP gateway (one small image). Build: docker build -t xpilot-webapp .
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm rebuild esbuild
COPY client ./client
RUN npx tsc --noEmit -p client && npm run build

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && rm -rf /root/.npm
COPY gateway ./gateway
COPY --from=build /src/client/public ./client/public
USER node
ENV PORT=8095
EXPOSE 8095
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8095/healthz >/dev/null || exit 1
CMD ["node", "gateway/server.mjs"]
