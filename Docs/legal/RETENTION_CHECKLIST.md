# Retention Checklist

> This document is a **human gate**. It must be signed before production deployment.
> See ADR 0005 and binding decision 4.

## Legal references

| Instrument | Relevant provision | Status |
|---|---|---|
| Kenya Data Protection Act 2019 | Section 39, data minimization and retention | Counsel to confirm each purpose |
| LN 76, regulation 15 | System archiving, notice and cessation | Counsel to confirm covered records and trigger dates |
| Kenyan Ministry of Health guidelines | Electronic health record retention | ⬜ Identify applicable guidance |

## Engineering defaults pending legal classification

See the [strategy report on retention and rights](../NUTRISCORE_TRANSFORMATION_STRATEGY_REPORT.md). Record the last update, subject status, notice, archive date, legal hold and disposition authority for each covered class.

| Data category | Retention | Enforced by |
|---|---|---|
| Shopping ledger on device | At most 90 elapsed days | Read cutoff plus scheduled deletion and startup cleanup |
| Clinical targets and consents on server | Class-specific schedule pending counsel | Review existing 20-year configuration against the applicable trigger date |
| Order and event evidence on server | Unresolved | Approve a separate minimization, deletion and correction schedule before live ingestion |
| Audit log | Append-only, indefinite | `BEFORE DELETE` policy revocation |
| Crypto-shredded (erased) records | Key deleted; ciphertext retained | Existing shredding function (R7) |

## Questions for counsel

1. Which System records use the 20-year period from last update for a presumed-living subject? Confirm the post-death period, notice and cessation process.
2. What minimum server evidence is necessary once the device ledger expires?
3. How must key destruction, retained ciphertext and restored backups be handled for an erasure request?
4. Who approves and tests each schedule before processing starts?

## Sign-off

| Role | Name | Date | Signature |
|---|---|---|---|
| Legal counsel | — | — | — |
| Data Protection Officer | — | — | — |
| Engineering lead | — | — | — |

> [!CAUTION]
> Do not deploy to production until all three signatories have completed this checklist.

