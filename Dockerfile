FROM node:22-alpine AS build
WORKDIR /app
ARG NPM_REGISTRY=https://registry.npmjs.org
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund --registry=$NPM_REGISTRY
COPY frontend/ ./
ARG VITE_DEMO_USERS=true
RUN npm run build
FROM nginx:alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
