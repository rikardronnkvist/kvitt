FROM node:24-alpine3.24 AS builder
ARG VITE_TAGLINE
ENV VITE_TAGLINE=${VITE_TAGLINE}
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM nginx:alpine3.24
RUN apk upgrade --no-cache
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY docker-entrypoint.sh /docker-entrypoint.d/40-tripp-config.sh
RUN chmod +x /docker-entrypoint.d/40-tripp-config.sh
EXPOSE 80
