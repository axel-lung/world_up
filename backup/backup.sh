#!/bin/sh
# One dump of the database a day, 14 days kept in /backups.
#   BACKUP_AGE_RECIPIENT  age public key: the dumps are encrypted, and only the
#                         private key, kept off the server, opens them
#   BACKUP_S3_*           an S3 bucket each encrypted dump is copied to. It
#                         deletes the copies itself after 14 days (a lifecycle
#                         rule), so that the server's key needs no such right
# The day's success is dated in /status/last-success: the worker tells the
# administrator when it gets old (src/worker/check-backup.ts).
# `backup.sh once` makes one backup and stops.
set -eu
set -o pipefail
umask 077

dump() {
  pg_dump -h "$DB_HOST" -U "$DB_USER" -Fc "$DB_NAME"
}

backup() {
  if [ -n "${BACKUP_S3_BUCKET:-}" ] && [ -z "${BACKUP_AGE_RECIPIENT:-}" ]; then
    echo "BACKUP_S3_BUCKET needs BACKUP_AGE_RECIPIENT: an unencrypted dump never leaves the server" >&2
    return 1
  fi
  name="$DB_NAME-$(date +%F).dump"
  # Under another name until complete: a dump cut short never looks like one
  rm -f /backups/*.tmp
  if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
    name="$name.age"
    dump | age -r "$BACKUP_AGE_RECIPIENT" > "/backups/$name.tmp"
  else
    dump > "/backups/$name.tmp"
  fi
  mv "/backups/$name.tmp" "/backups/$name"
  find /backups \( -name '*.dump' -o -name '*.dump.age' \) -mtime +14 -delete

  if [ -n "${BACKUP_S3_BUCKET:-}" ]; then
    RCLONE_CONFIG_OFFSITE_TYPE=s3 \
    RCLONE_CONFIG_OFFSITE_PROVIDER=Other \
    RCLONE_CONFIG_OFFSITE_ENDPOINT="$BACKUP_S3_ENDPOINT" \
    RCLONE_CONFIG_OFFSITE_REGION="${BACKUP_S3_REGION:-}" \
    RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY" \
    RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_KEY" \
      rclone copyto --config /dev/null --s3-no-check-bucket "/backups/$name" "offsite:$BACKUP_S3_BUCKET/$name"
  fi

  # Read by the worker, which is not root
  date +%s > /status/last-success
  chmod 644 /status/last-success
  echo "Backup done: $name"
}

if [ "${1:-}" = once ]; then
  backup
  exit 0
fi

# Stops at once on `docker stop`, instead of waiting for the sleep to end
trap 'exit 0' TERM INT
while true; do
  # In a shell of its own, where `set -e` still stops at the first failure
  if sh /usr/local/bin/backup.sh once; then wait=86400; else
    echo "Backup failed: tried again in an hour" >&2
    wait=3600
  fi
  sleep "$wait" &
  wait $!
done
