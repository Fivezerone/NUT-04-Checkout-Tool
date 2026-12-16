# Data protection impact assessment · Draft

**Pending counsel review.** The [launch registry](../../../compliance/launch.json) references this document as version `1.0.0-draft`. The registry has no submission date, filing reference or counsel sign-off. A file existence check supplies none of these. This draft describes proposed processing and open decisions for review.

## Scope and necessity

| Purpose                       | Minimum working data and flow                                                                                                                          | Decision still required                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Public shopping               | Packaged catalogue, store and product ID. Chrome matches page elements locally. Android consumes a search, shared text or a scan result.               | Confirm permitted retailer use, camera disclosures and exclusion of sensitive routes.                                                |
| Personal advice               | Active care receipt, device-bound temporary token and numeric nutrient bounds. Keep diagnosis and raw clinical history outside the shopper projection. | Establish the responsible organization, legal basis, approved guidance, revocation and emergency handling.                           |
| Clinical record               | Authorized staff, treatment relationship, encounters, targets, decisions, consent and revision evidence in the clinical service.                       | Document hospital and processor responsibilities, access review, correction and retention by class.                                  |
| Optional event intake         | Shopping event, proof, receipt, product and price versions. C2 is separate from care. Local Android completion is a declaration.                       | Justify each field, validate offline withdrawal, establish processor terms and verify removal across backups.                        |
| Payer and aggregate reporting | Separate payer-specific C3 and aggregate C4 checks, approved recipient, quarter and restricted derived measures.                                       | Review origin controls, contribution limits, suppression, noise, linkage and cumulative disclosure with an independent statistician. |

Affected groups include shoppers, linked patients, clinical staff, administrators and authorized recipients. Inventory every processor, host, backup site and support path. Verify actual deployment and egress against the proposed Kenyan hosting boundary. Separate configuration claims from observed routing evidence.

## Risks, controls and residual evidence

| Risk                                     | Control to verify before covered use                                                                                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong patient, tenant or device          | Independent link and session tests, device proof, short lease, replay denial, licence checks, treatment relationship, row isolation and audited emergency access |
| Health inference from shopping           | Minimize event content, exclude protected pages, separate consent purposes and test that withdrawal stops late uploads without interrupting care                 |
| Device loss or stale backups             | Check Android Keystore recovery, disabled backups, local expiry, Chrome retention, erasure propagation and restore reconciliation                                |
| Incorrect advice or inequitable coverage | Suppress uncertain grades, require reviewed inputs, demonstrate client parity, report missing data by store and subgroup, preserve human review                  |
| Recipient reidentification or onward use | Review thresholds and query reuse under concurrency, independent risk determination, contractual restrictions and withdrawal-driven download revocation          |
| Insider misuse or key compromise         | Review conflicting roles, quorum and partition custody, step-up, audit alarms and [incident procedures](../../operations/rollback-procedures.md)                 |

## Rights, retention and approval record

1. Document a verified request channel, responsible controller, identity checks, case tracking and review of access, correction, objection, withdrawal and erasure. Test with synthetic cases across devices, service stores and restored copies. Preserve a minimal audit of the decision.
2. Keep the device shopping ceiling at 90 days. For each server class record purpose, trigger, last update, notice, archive, legal hold, deletion authority and backup expiry. Counsel must evaluate the 20-year configuration by record class and establish separate order and event schedules. Preserve audit integrity. Test key destruction and retained ciphertext handling before approving erasure procedures.
3. Rehearse incident escalation from first awareness. Record which regulator, controller, processor and individual notifications apply, the applicable deadlines, decision maker and receipt for each. Counsel and the DPO own this determination.
4. Obtain evidence for registration, contracts, hosting, provider classification, key custody, restoration, retention, clinical review and partner permissions. Record residual risks and the accountable decision for each. Require counsel, DPO and engineering review of retention.
5. Store approved evidence with its custodian. Update the registry only from actual signed decisions. The [launch verifier](../../../scripts/launch-checks.mjs) enforces the project's 60-day submission interval and distinct privacy, clinical, counsel and security signatures. A passing calculation alone cannot grant permission to process data.

See [system boundaries](../../ARCHITECTURE.md) and [open acceptance tests](../../ROADMAP.md).
