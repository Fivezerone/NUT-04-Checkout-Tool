# Developer Environment & Operational Runbook

Use the full stack only for gateway, identity, policy and database integration. The [Chrome build](../chrome-extension/DEVELOPMENT.md), [Android catalogue](../android-app/DEVELOPMENT.md), CI and browser fixtures work without local accounts. Run the following in PowerShell at a clean checkout root with Docker Compose v2.

## Starting the Full Stack & Pre-Flight Checks

1. Reserve loopback ports 8080, 8443 and 8025. Check `docker compose ls` and `docker compose --profile dev ps -a`. Use an isolated checkout and project name if another stack exists. Never reuse its database or secrets.
2. Review [Compose](../../compose.yaml) and [.env.example](../../.env.example). The default database credentials in Compose and [migration 0001](../../db/migrations/0001_baseline.sql) are disposable development values. For a new local stack, create missing files only. The following extracts the matching app password from Compose and generates a random local Keycloak bootstrap password without printing either.

```powershell
docker run --rm -v "${PWD}:/app" -w /app node:22-bookworm-slim node -e 'const fs=require("node:fs"), crypto=require("node:crypto"); fs.mkdirSync(".secrets",{recursive:true}); const pg=fs.readFileSync("compose.yaml","utf8").match(/postgres:\/\/nutriscore_app:([^@]+)@postgres/)[1]; for(const [name,value] of Object.entries({pg_password:pg,kc_admin_password:crypto.randomBytes(32).toString("hex")})){const f=".secrets/"+name; if(!fs.existsSync(f))fs.writeFileSync(f,value,{flag:"wx",mode:384})}'
docker compose --profile dev config --quiet
docker compose --profile dev build toolchain api
docker compose --profile dev run --rm --no-deps -e VITE_API_URL=https://localhost:8443/api -e VITE_OIDC_ISSUER=https://localhost:8443/auth/realms/nutriscore -e VITE_OIDC_CLIENT_ID=nutriscore-extension toolchain npm run build:ui
docker compose --profile dev up -d
docker compose --profile dev ps -a
docker compose --profile dev logs --tail 80 migrate keycloak-init api gateway
```

3. Expect PostgreSQL and Keycloak to become healthy. `migrate` and `keycloak-init` are one-shot services. Inspect their exit codes. [Bootstrap](../../scripts/bootstrap-keycloak-dev.mjs) reads `.secrets/kc_admin_password` and can generate `.secrets/dev_user_password` and `.secrets/svc_client_secrets.json`. Keep those local. Use only synthetic accounts.
4. Check `http://localhost:8080/healthz` and `https://localhost:8443/healthz`. Inspect the locally generated Caddy certificate before trusting the development CA in an isolated test profile. To export the public certificate only, run `docker compose --profile dev cp gateway:/data/caddy/pki/authorities/local/root.crt .secrets/caddy-dev-root.crt`. Never disable certificate validation globally.
5. Open `https://localhost:8443/cad/`, check the `/auth/realms/nutriscore` issuer and verify the sign-in return path. Inspect synthetic mail at `http://localhost:8025`. Check the API internally with `docker compose --profile dev exec -T api curl -fsS http://localhost:4000/health`. A gateway health response alone does not exercise authentication.

## Configuration and recovery

| Symptom                       | Check                                                                                                                                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password or migration failure | Align `.secrets/pg_password` with `DATABASE_URL` and the initialized volume. `PGRST_DB_URI` uses the separate `authenticator` role. Changing a file alone does not rotate an existing database password.                                        |
| Login loop or 401             | Compare `KC_HOSTNAME`, `OIDC_EXPECTED_ISS`, `PUBLIC_OIDC_ISSUER`, `OIDC_EXPECTED_AUD`, `PUBLIC_API_URL`, client redirect and browser origin. Rebuild UI after changing compile-time values.                                                     |
| Authorization denial          | Inspect `docker compose --profile dev logs --tail 80 api opa`. Compose defaults the seven `OPA_ENFORCE_*` groups to `enforce` and `OPA_URL` to `http://opa:8181`. Check the actor, policy and tenant. Never bypass denials to make a test pass. |
| Blank CAD page                | Check that `dist-ui/cad/index.html` exists before starting nginx. Rebuild with the local variables above.                                                                                                                                       |
| Missing local credentials     | Check the short filename `kc_admin_password` used in Compose and the exit status of `keycloak-init`. Keep generated credentials out of issues, snapshots and commits.                                                                           |

Leave `NUT_TELEMETRY_MODE=shadow` and `NUT_RELEASES=disabled`. Local `ALLOW_STAGE_A_CRYPTO` is a development setting. Keep the `jobs` profile off unless explicit database and signed input configuration is available.

Stop only the project you started with `docker compose --profile dev stop`. Restart it with `docker compose --profile dev start`. Preserve named volumes. Use [rollback procedures](rollback-procedures.md) for failed changes.
