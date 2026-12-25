FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG EXPO_PUBLIC_ACCOUNT_SYNC_PREVIEW=0
RUN node --test deploy/hostinger/prepare.test.mjs \
    && node deploy/hostinger/prepare.mjs /app \
    && node --test scripts/offline.test.mjs \
    && npm run build:web

FROM nginx:stable-alpine
ARG REVISION=manual
LABEL org.opencontainers.image.revision=$REVISION
COPY deploy/hostinger/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/
RUN printf '%s\n' "$REVISION" > /usr/share/nginx/html/deployment.txt
