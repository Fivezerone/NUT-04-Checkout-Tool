-- AUTO-GENERATED from config/rbac/registry.json by scripts/generate-rbac-artifacts.mjs
-- DO NOT EDIT BY HAND — CI drift check (npm run check:rbac) enforces parity.

INSERT INTO iam.roles (role_slug, kind, domain, default_org_kind, mfa_required, licence_required, description)
VALUES
  ('role:patient', 'human', 'A', 'hospital', false, false, 'Patient / Shopper owning personal nutrition guidance and C1-C4 consents'),
  ('role:writing_clinician', 'human', 'A', 'hospital', true, true, 'Licensed prescribing clinician owning clinical limits, signatures, and peer cosign'),
  ('role:clinical_staff_dietitian', 'human', 'A', 'hospital', true, false, 'Clinical dietitian proposing dietary adaptations and logging care contacts without signing ceilings'),
  ('role:hospital_compliance_admin', 'human', 'A', 'hospital', true, false, 'Tenant-scoped hospital compliance & governance admin owning W7 staff proposals, DSRs, and audit review'),
  ('role:hospital_billing_admin', 'human', 'A', 'hospital', true, false, 'Tenant-scoped billing admin managing invoices, MPESA STK renewals, and verified care timelog exports'),
  ('role:insurer_enclave_consumer', 'human', 'A', 'insurer', true, false, 'Insurer external principal receiving non-adverse T4 outcome reports only'),
  ('role:retailer_enclave_consumer', 'human', 'A', 'retailer', true, false, 'Grocery retailer consumer accessing k>=20/orders>=10 fixed T5 insight templates and catalogue feed'),
  ('role:cpg_brand_sponsor', 'human', 'A', 'cpg', true, false, 'CPG brand sponsor submitting unverified products and sponsorship slots (subject to clinical veto)'),
  ('role:independent_evaluator', 'human', 'A', 'evaluator', true, false, 'Time-boxed external evaluator under signed evaluation protocol window'),
  ('role:safety_ethics_board_member', 'human', 'A', 'independent', true, false, 'Independent Clinical Safety & Ethics Board member reviewing safety events and Stage 1 rules'),
  ('role:cto', 'human', 'B', 'platform', true, false, 'Chief Technology Officer overseeing platform architecture, security posture, and governance approvals'),
  ('role:lead_data_scientist', 'human', 'B', 'platform', true, false, 'Platform data scientist proposing scoring policy weights and enclave report templates'),
  ('role:clinical_lead', 'human', 'B', 'platform', true, false, 'Platform Clinical Lead attesting KMPDC licences, approving guideline overrides, and vetoing unsafe sponsorships'),
  ('role:catalogue_reviewer', 'human', 'B', 'platform', true, false, 'Independent nutritional taxonomy reviewer verifying catalogue entries (walled off from commercial roles)'),
  ('role:security_privacy_lead', 'human', 'B', 'platform', true, false, 'Security & Privacy Lead owning DPIA, enclave releases, break-glass alerts, and platform audit oversight'),
  ('role:platform_operator', 'human', 'B', 'platform', true, false, 'Dual-control platform operator executing approved tenant/W7 admin mutations and initiating key ceremonies'),
  ('role:key_custodian', 'human', 'B', 'independent', true, false, 'Quorum key custodian (2-of-3 seats: hospital_dpo, platform_security, independent) approving HSM rotations'),
  ('role:general_counsel', 'human', 'B', 'platform', true, false, 'General Counsel handling statutory regulator requests (ODPC/DHA) and legal compliance reviews'),
  ('svc:token_exchange', 'service', 'service', 'platform', false, false, 'Zone 2 DPT exchange service'),
  ('svc:profile_signer', 'service', 'service', 'platform', false, false, 'Zone 2 profile signer service verifying clinical decision attestation'),
  ('svc:telemetry_gateway', 'service', 'service', 'platform', false, false, 'Zone 3 telemetry ingestion gateway'),
  ('svc:scoring', 'service', 'service', 'platform', false, false, 'Bounded scoring calibration service'),
  ('svc:enclave_hospital', 'service', 'service', 'platform', false, false, 'Zone 4 hospital digest builder service'),
  ('svc:enclave_payer', 'service', 'service', 'platform', false, false, 'Zone 4 payer enclave report builder'),
  ('svc:enclave_retail', 'service', 'service', 'platform', false, false, 'Zone 4 retail T5 enclave report builder'),
  ('svc:audit_writer', 'service', 'service', 'platform', false, false, 'WORM audit ledger writer'),
  ('svc:audit_anchor', 'service', 'service', 'platform', false, false, 'Merkle root anchorer'),
  ('svc:consent_pdp', 'service', 'service', 'platform', false, false, 'Consent register PDP'),
  ('svc:catalogue_signer', 'service', 'service', 'platform', false, false, 'Verified nutritional catalogue signer')
ON CONFLICT (role_slug) DO UPDATE SET
  kind = EXCLUDED.kind,
  domain = EXCLUDED.domain,
  default_org_kind = EXCLUDED.default_org_kind,
  mfa_required = EXCLUDED.mfa_required,
  licence_required = EXCLUDED.licence_required,
  description = EXCLUDED.description;
