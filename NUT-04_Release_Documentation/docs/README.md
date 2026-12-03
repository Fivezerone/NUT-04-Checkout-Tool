# Release Documentation Index

This directory maintains the master index and historical archive for the NUT-04 release documentation suite.

---

## 1. Primary Release Documentation

| Document | Purpose & Scope |
| :--- | :--- |
| **[README.md](../README.md)** | Production release overview, system topology, component maturity matrix, and Docker quickstart. |
| **[CHANGELOG.md](../CHANGELOG.md)** | Reverse-chronological SemVer release log, completed milestones, and active unreleased work. |
| **[INSTALL.md](../INSTALL.md)** | Containerized deployment guide, database migrations (`dbmate`), Keycloak realm verification, and extension build. |
| **[CONTRIBUTING.md](../CONTRIBUTING.md)** | Binding architectural rules (Rule R4, Rule R5, ADR-001–014), conventional commits, and 15 CI quality gates. |
| **[API_REFERENCE.md](../API_REFERENCE.md)** | Comprehensive technical reference: extension messaging, Node.js API, PostgREST, Keycloak OIDC, and DPT crypto. |
| **[ROLLBACK_RUNBOOK.md](../ROLLBACK_RUNBOOK.md)** | Operational recovery procedures, severity levels, container/database rollback runbooks, and escalation paths. |
| **[LICENSE](../LICENSE)** | Proprietary software license terms. |

---

## 2. System & Living Documentation Cross-References

For living architectural blueprints, living ADRs, and operational runbooks, refer to:
- **[Docs/README.md](../../Docs/README.md):** Master architectural index and "Read This Before You Code" routing table.
- **[Docs/adr/](../../Docs/adr/):** Architecture Decision Records (ADR-001 through ADR-014).
- **[Docs/System documentation/](../../Docs/System%20documentation/):** Diátaxis-aligned system specifications (PRD, Architecture, TDD, Engineering Runbook, Help Center).
- **[android/MOBILE_ARCHITECTURE_PLAN.md](../../android/MOBILE_ARCHITECTURE_PLAN.md):** Authoritative native Android application blueprint.

---

## 3. Historical Archive

- **[archive/README.md](archive/README.md):** Historical archive index documenting superseded prototype files and research decks from early project phases.
