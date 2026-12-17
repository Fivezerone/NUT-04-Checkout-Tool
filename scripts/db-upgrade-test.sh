#!/usr/bin/env bash
# Runs an isolated N-1 -> N schema upgrade check on ephemeral PostgreSQL 16.
set -euo pipefail

if [[ "${NUT_DB_SCRATCH:-}" != 'isolated' ]]; then
  echo "[db-upgrade-test] Launching isolated postgres container..."
  docker run --rm --network none -e NUT_DB_SCRATCH=isolated -u postgres \
    -v "${PWD}/db:/app/db:ro" \
    -v "${PWD}/scripts/db-upgrade-test.sh:/app/scripts/db-upgrade-test.sh:ro" \
    -w /app \
    postgres:16-bookworm@sha256:5264710be20f409750ac6dc4e5706dcef929c87e241605463f0f9aefa932a8d9 \
    bash -ec "sed 's/\r$//' scripts/db-upgrade-test.sh | bash"
  exit $?
fi

export LC_ALL=C PGHOST=/tmp PGUSER=postgres PGDATABASE=postgres
PGDATA=$(mktemp -d /tmp/nut-db-upgrade.XXXXXXXX)
initdb -A trust --no-locale -E UTF8 -U postgres -D "$PGDATA" >/dev/null
pg_ctl -D "$PGDATA" -o "-c listen_addresses='' -k /tmp" -w start
trap 'pg_ctl -D "$PGDATA" -m fast -w stop' EXIT

shopt -s nullglob
migrations=(db/migrations/*.sql)
(( ${#migrations[@]} >= 2 )) || { echo "Expected >= 2 migrations"; exit 1; }

apply_up() {
  local file="$1"
  sed '/^-- migrate:down/,$d' "$file" | psql -X -q -v ON_ERROR_STOP=1 -1 -f -
}

# 1. Apply N-1 baseline migrations (all except the latest migration)
last_idx=$(( ${#migrations[@]} - 1 ))
for ((i=0; i<last_idx; i++)); do
  apply_up "${migrations[i]}"
done

# 2. Seed synthetic tenant, consent, and audit records before upgrade
psql -X -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tenants (id, name, slug, status, config, config_version)
VALUES ('11111111-1111-4111-8111-111111111111', 'Synthetic Upgrade Clinic', 'upgrade-clinic-01', 'active', '{"small_cell_k":20}'::jsonb, 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.consent_register (consent_ref, patient_ref, tenant_id, purpose, notice_hash, language, method, state)
VALUES ('upgrade-c1-01', 'patient-upgrade-01', '11111111-1111-4111-8111-111111111111', 'C1', repeat('a', 64), 'en', 'self', 'active')
ON CONFLICT (consent_ref) DO NOTHING;
SQL

pre_tenants=$(psql -X -At -c "SELECT count(*) FROM public.tenants WHERE id = '11111111-1111-4111-8111-111111111111'")
pre_consents=$(psql -X -At -c "SELECT count(*) FROM public.consent_register WHERE consent_ref = 'upgrade-c1-01'")

# 3. Apply pending migration(s) to N
apply_up "${migrations[last_idx]}"

# 4. Verify data preservation and schema readiness post-upgrade
post_tenants=$(psql -X -At -c "SELECT count(*) FROM public.tenants WHERE id = '11111111-1111-4111-8111-111111111111'")
post_consents=$(psql -X -At -c "SELECT count(*) FROM public.consent_register WHERE consent_ref = 'upgrade-c1-01'")

if [[ "$pre_tenants" != "$post_tenants" || "$pre_consents" != "$post_consents" || "$post_tenants" != "1" ]]; then
  echo "UPGRADE_DATA_LOSS: tenants $pre_tenants->$post_tenants consents $pre_consents->$post_consents"
  exit 1
fi

# 5. Re-run tenant boundary tests after upgrade
for file in db/tests/*.sql; do
  psql -X -v ON_ERROR_STOP=1 -f "$file"
done

echo "N-1 -> N database upgrade and data-preservation check passed (${migrations[last_idx]})"
