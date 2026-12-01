#!/bin/sh
# Runs once, when the Postgres data volume is first created. Imports /dump/dump.sql into $POSTGRES_DB.
# Ownership statements are dropped so every object belongs to $POSTGRES_USER (the dump's original owner role does not exist here).
set -e
if [ ! -s /dump/dump.sql ]; then
  echo "[db-init] /dump/dump.sql not found or empty — starting with an empty database."
  exit 0
fi
echo "[db-init] importing /dump/dump.sql ..."
sed -e '/ OWNER TO /d' /dump/dump.sql \
  | psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB"
echo "[db-init] import finished."
