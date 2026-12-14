# worldup-backup (docker-compose.yml): pg_dump of the database's own version,
# age to encrypt the dumps, rclone to copy them off the server.
FROM postgres:16-alpine
RUN apk add --no-cache age rclone
COPY backup.sh /usr/local/bin/backup.sh
ENTRYPOINT ["/bin/sh", "/usr/local/bin/backup.sh"]
