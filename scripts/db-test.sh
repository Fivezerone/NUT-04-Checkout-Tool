#!/usr/bin/env bash
# Runs only in the isolated db-check container. Never use a shared cluster for
# these tests, since baseline migrations include cluster-level role changes.
set -euo pipefail
[[ "${NUT_DB_SCRATCH:-}" == 'isolated' && -z "${PGURL:-}" ]] || exit 64
export LC_ALL=C PGHOST=/tmp PGUSER=postgres PGDATABASE=postgres
export PGDATA
PGDATA=$(mktemp -d /tmp/nut-db.XXXXXXXX)
initdb -A trust --no-locale -E UTF8 -U postgres -D "$PGDATA" >/dev/null
pg_ctl -D "$PGDATA" -o "-c listen_addresses='' -k /tmp" -w start
trap 'pg_ctl -D "$PGDATA" -m fast -w stop' EXIT
shopt -s nullglob
migrations=(db/migrations/*.sql)
cases=(db/tests/*.sql)
(( ${#migrations[@]} && ${#cases[@]} )) || exit 1
apply_up() {
  grep -q '^-- migrate:up' "$1"
  grep -q '^-- migrate:down' "$1"
  echo "Apply $1"
  sed '/^-- migrate:down/,$d' "$1" | psql -X -q -v ON_ERROR_STOP=1 -1 -f -
}
for file in "${migrations[@]}"; do apply_up "$file"; done
for file in "${cases[@]}"; do psql -X -v ON_ERROR_STOP=1 -f "$file"; done
# Check paired release rollbacks in reverse dependency order, then reapply.
for ((i=${#migrations[@]}-1; i>=0; i--)); do
  name=$(basename "${migrations[i]}" .sql)
  if [[ "$name" < 0014_ ]]; then break; fi
  psql -X -v ON_ERROR_STOP=1 -1 -f "db/rollbacks/$name.rollback.sql"
done
for file in "${migrations[@]}"; do
  if [[ $(basename "$file") > 0013_zzzz ]]; then apply_up "$file"; fi
done
for file in "${cases[@]}"; do psql -X -v ON_ERROR_STOP=1 -f "$file"; done
echo "Migration, isolation and rollback checks passed"
