# NutriScore RBAC bundle (companion to the Role Access Boundary Blueprint)

policy/                         OPA policy, SoD pairs, permission data, 55 tests (opa check + opa test pass on OPA 1.4.2)
services/api/src/bff/           policy-middleware.mjs  (single PEP + OPA client; node --check clean)
db/migrations/                  0010_zero_trust_roles.sql (parsed, NOT executed: run on a restored copy first)

Run the tests:   opa test policy/authz.rego policy/sod.rego policy/authz_test.rego policy/data.json
Serve the policy: opa run --server -b policy/    then set OPA_URL=http://127.0.0.1:8181
