FROM node:22-bookworm-slim
WORKDIR /app
COPY server.mjs index.html app.js ./
RUN mkdir -p /data && chown node:node /data
ENV BIND_HOST=0.0.0.0 PORT=8787 DATA_DIR=/data DASHBOARD_DROP_ROOT=1
VOLUME ["/data"]
EXPOSE 8787
CMD ["node","server.mjs"]
