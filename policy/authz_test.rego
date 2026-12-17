package nutriscore.authz_test

import rego.v1

import data.nutriscore.authz
import data.nutriscore.sod

mfa := {"acr": 2, "amr": ["pwd", "otp"]}

wc := object.union({"user_id": "u-wc", "app_role": "role:writing_clinician", "tenant_id": "t1", "org_kind": "hospital", "lic_ok": true}, mfa)

wc_nolic := object.union({"user_id": "u-wc", "app_role": "role:writing_clinician", "tenant_id": "t1", "org_kind": "hospital", "lic_ok": false}, mfa)

cs := object.union({"user_id": "u-cs", "app_role": "role:clinical_staff_dietitian", "tenant_id": "t1", "org_kind": "hospital"}, mfa)

pt := {"user_id": "p-1", "app_role": "role:patient", "tenant_id": "t1", "org_kind": "hospital"}

c1 := {"records": [{"purpose": "C1", "active": true, "patient_ref": "p-1", "recipients": ["platform"]}]}

rel := {"active": true, "can_write": true}

sign_in(actor) := {
	"actor": actor, "resource": "clinical_profile", "action": "sign", "zone": 1,
	"resource_scope": {"tenant_id": "t1"}, "patient_ref": "p-1", "relationship": rel, "consent": c1,
	"network": {"region": "KE"},
}

# RB-04: licensed clinician with relationship + C1 + MFA may sign
test_clinician_can_sign if authz.allow with input as sign_in(wc)

# RB-04: dietitian cannot sign (not in role permissions, and P03 clinical authority)
test_dietitian_cannot_sign if not authz.allow with input as sign_in(cs)

test_dietitian_sign_rule if "P03_CLINICAL_AUTHORITY" in {d.rule | some d in authz.deny} with input as sign_in(cs)

# licence flag false blocks the clinician
test_unlicensed_clinician_blocked if not authz.allow with input as sign_in(wc_nolic)

# relationship absent blocks a clinician
test_no_relationship_blocked if not authz.allow with input as object.union(sign_in(wc), {"relationship": {"active": false, "can_write": false}})

# consent not bound to the subject blocks token issuance (RB-01)
test_consent_not_bound_blocked if {
	not authz.allow with input as {
		"actor": {"user_id": "svc", "app_role": "svc:token_exchange", "org_kind": "platform"},
		"resource": "dietary_profile_token", "action": "issue", "zone": 2, "patient_ref": "p-1",
		"consent": {"records": [{"purpose": "C1", "active": true, "patient_ref": "someone-else", "recipients": []}]},
		"network": {"region": "KE"},
	}
}

test_token_issue_with_bound_consent if {
	authz.allow with input as {
		"actor": {"user_id": "svc", "app_role": "svc:token_exchange", "org_kind": "platform"},
		"resource": "dietary_profile_token", "action": "issue", "zone": 2, "patient_ref": "p-1", "consent": c1,
		"network": {"region": "KE"},
	}
}

# RB-06: patient cannot read another patient's profile
test_patient_cross_record_blocked if not authz.allow with input as {
	"actor": pt, "resource": "clinical_profile", "action": "read", "zone": 1, "patient_ref": "p-2",
	"subject_is_actor": false, "resource_scope": {"tenant_id": "t1"}, "network": {"region": "KE"},
}

test_patient_own_read if authz.allow with input as {
	"actor": pt, "resource": "clinical_profile", "action": "read", "zone": 1, "patient_ref": "p-1",
	"subject_is_actor": true, "resource_scope": {"tenant_id": "t1"}, "network": {"region": "KE"},
}

# legacy role slug has no permissions
test_legacy_super_admin_denied if not authz.allow with input as {
	"actor": object.union({"user_id": "u", "app_role": "retired_legacy_role", "tenant_id": "t1"}, mfa),
	"resource": "clinical_profile", "action": "read", "zone": 1, "network": {"region": "KE"},
}

# RB-07 / I1: retailer cannot read T1 telemetry
test_retailer_no_telemetry if not authz.allow with input as {
	"actor": object.union({"user_id": "r", "app_role": "role:retailer_enclave_consumer", "org_id": "o1", "org_kind": "retailer"}, mfa),
	"resource": "telemetry_event", "action": "read", "zone": 4, "network": {"region": "KE"},
}

retail_actor := object.union({"user_id": "r", "app_role": "role:retailer_enclave_consumer", "org_id": "o1", "org_kind": "retailer"}, mfa)

retail_in(min_shoppers) := {
	"actor": retail_actor, "resource": "retail_report", "action": "read", "zone": 4,
	"resource_scope": {"org_id": "o1"}, "network": {"region": "KE"},
	"level": "cohort",
	"release": {"template_fixed": true, "min_cell_shoppers": min_shoppers, "min_cell_orders": 12, "consent_verified": true, "org_id": "o1"},
	"consent": {"records": []}, "patient_ref": "",
}

test_t5_k20_allowed if authz.allow with input as retail_in(20)

test_t5_k19_blocked if not authz.allow with input as retail_in(19)

test_nine_orders_denied if {
	base := retail_in(20)
	not authz.allow with input as object.union(base, {"release": object.union(base.release, {"min_cell_orders": 9})})
}

test_missing_region_denied if not authz.allow with input as object.remove(retail_in(20), {"network"})

test_other_org_evidence_denied if {
	base := retail_in(20)
	not authz.allow with input as object.union(base, {"release": object.union(base.release, {"org_id": "other"})})
}

test_unverified_cohort_denied_even_with_self_flag if {
	base := retail_in(20)
	not authz.allow with input as object.union(base, {"subject_is_actor": true, "release": object.union(base.release, {"consent_verified": false})})
}

# I4: no ad hoc querying
test_insurer_query_blocked if not authz.allow with input as {
	"actor": object.union({"user_id": "i", "app_role": "role:insurer_enclave_consumer", "org_id": "o2", "org_kind": "insurer"}, mfa),
	"resource": "payer_report", "action": "query", "zone": 4, "resource_scope": {"org_id": "o2"}, "network": {"region": "KE"},
}

# W3: rotation quorum
rot(approvals) := {
	"actor": object.union({"user_id": "op1", "app_role": "role:platform_operator", "org_kind": "platform"}, mfa),
	"resource": "hsm_key", "action": "rotate", "zone": 2, "approvals": approvals, "network": {"region": "KE"},
}

test_rotation_one_custodian_blocked if not authz.allow with input as rot([{"user_id": "k1", "role": "role:key_custodian", "seat": "hospital_dpo"}])

test_rotation_same_seat_blocked if not authz.allow with input as rot([
	{"user_id": "k1", "role": "role:key_custodian", "seat": "hospital_dpo"},
	{"user_id": "k2", "role": "role:key_custodian", "seat": "hospital_dpo"},
])

test_rotation_quorum_allowed if authz.allow with input as rot([
	{"user_id": "k1", "role": "role:key_custodian", "seat": "hospital_dpo"},
	{"user_id": "k2", "role": "role:key_custodian", "seat": "platform_security"},
])

# P-05: automation may not touch limits
scoring(scope) := {
	"actor": {"user_id": "svc", "app_role": "svc:scoring", "org_kind": "platform"},
	"resource": "clinical_profile", "action": "update", "zone": 1, "patient_ref": "p-1", "consent": c1,
	"change_scope": scope, "auto_weights": {"enabled": true, "bounds": {"max_step": 0.15}}, "network": {"region": "KE"},
}

test_scoring_limits_blocked if not authz.allow with input as scoring("limits")

test_scoring_weights_allowed if authz.allow with input as scoring("weights")

# I5
test_c3_revocation_cannot_revoke_token if not authz.allow with input as {
	"actor": {"user_id": "svc", "app_role": "svc:token_exchange", "org_kind": "platform"},
	"resource": "dietary_profile_token", "action": "revoke", "zone": 2, "cause_purpose": "C3", "subject_is_actor": true,
	"network": {"region": "KE"},
}

test_c1_revocation_revokes_token if authz.allow with input as {
	"actor": {"user_id": "svc", "app_role": "svc:token_exchange", "org_kind": "platform"},
	"resource": "dietary_profile_token", "action": "revoke", "zone": 2, "cause_purpose": "C1", "subject_is_actor": true,
	"network": {"region": "KE"},
}

# P-15 residency
test_foreign_region_blocked if not authz.allow with input as object.union(sign_in(wc), {"network": {"region": "US"}})

# I3: sponsor cannot promote a catalogue state
test_sponsor_cannot_verify if not authz.allow with input as {
	"actor": object.union({"user_id": "c", "app_role": "role:cpg_brand_sponsor", "org_id": "o3", "org_kind": "cpg"}, mfa),
	"resource": "nutrition_catalogue", "action": "update", "zone": 3, "new_state": "VERIFIED", "resource_scope": {"org_id": "o3"},
	"network": {"region": "KE"},
}

test_reviewer_can_verify if authz.allow with input as {
	"actor": object.union({"user_id": "cr", "app_role": "role:catalogue_reviewer", "org_kind": "platform"}, mfa),
	"resource": "nutrition_catalogue", "action": "update", "zone": 3, "new_state": "VERIFIED",
	"network": {"region": "KE"},
}

# P-18: DPO reads T0 only with approved break-glass
dpo(extra) := object.union({
	"actor": object.union({"user_id": "dpo", "app_role": "role:security_privacy_lead", "org_kind": "platform"}, mfa),
	"resource": "identity_vault", "action": "read", "zone": 1, "patient_ref": "p-1", "network": {"region": "KE"},
}, extra)

test_dpo_t0_without_bg_blocked if not authz.allow with input as dpo({})

test_dpo_t0_with_bg_allowed if authz.allow with input as dpo({
	"break_glass": {"reason": "DSR identity verification for request 8841", "ttl_s": 3600},
	"approvals": [{"user_id": "op2", "role": "role:platform_operator"}],
	"consent": c1,
})

test_bg_cannot_write if not authz.allow with input as dpo({
	"action": "update",
	"break_glass": {"reason": "DSR identity verification for request 8841", "ttl_s": 3600},
	"approvals": [{"user_id": "op2", "role": "role:platform_operator"}],
})

# P-16 billing integrity
timelog(actor, contact) := {
	"actor": actor, "resource": "care_timelog", "action": "create", "zone": 1, "patient_ref": "p-1",
	"relationship": rel, "consent": c1, "resource_scope": {"tenant_id": "t1"}, "contact": contact, "network": {"region": "KE"},
}

good_contact := {"staff_id": "u-cs", "realtime_ts": "2026-12-09T08:00:00Z", "source": "phone_call", "minutes": 22, "channel": "phone"}

test_timelog_valid_allowed if authz.allow with input as timelog(cs, good_contact)

test_timelog_auto_credit_blocked if not authz.allow with input as timelog(cs, object.union(good_contact, {"source": "patient_app_telemetry"}))

test_timelog_wrong_staff_blocked if not authz.allow with input as timelog(cs, object.union(good_contact, {"staff_id": "someone-else"}))

test_billing_admin_cannot_create_timelog if not authz.allow with input as timelog(object.union({"user_id": "hb", "app_role": "role:hospital_billing_admin", "tenant_id": "t1", "org_kind": "hospital"}, mfa), good_contact)

# P-19 evaluator window
ev(now) := {
	"actor": object.union({"user_id": "ev", "app_role": "role:independent_evaluator", "org_kind": "evaluator", "org_id": "evaluation"}, mfa),
	"resource": "payer_report", "action": "read", "zone": 4, "subject_is_actor": true, "level": "cohort", "now": now,
	"protocol": {"start": "2027-02-01T00:00:00Z", "end": "2027-05-01T00:00:00Z"},
	"release": {"consent_verified": true, "org_id": "evaluation", "template_fixed": true, "expert_cert_ref": "ED-2027-01", "linkage_risk": 0.05, "min_cell_shoppers": 25, "min_cell_orders": 10},
	"network": {"region": "KE"}, "consent": {"records": [{"purpose": "C4", "active": true, "patient_ref": "", "recipients": []}]},
}

test_evaluator_inside_window if authz.allow with input as ev("2027-03-01T00:00:00Z")

test_evaluator_outside_window if not authz.allow with input as ev("2027-06-01T00:00:00Z")

# Separation of duties
test_sod_reviewer_sponsor_conflict if not sod.valid with input as {"roles": ["role:catalogue_reviewer", "role:cpg_brand_sponsor"]}

test_sod_ok_single_role if sod.valid with input as {"roles": ["role:writing_clinician"]}

test_sod_operator_custodian_conflict if not sod.valid with input as {"roles": ["role:platform_operator", "role:key_custodian"]}

# Rule-specific assertions (guard against rules that silently never fire)
rules(i) := {d.rule | some d in authz.deny with input as i}

test_rule_p18_fires if "P18_BREAK_GLASS_REQUIRED" in rules(dpo({}))

test_rule_p01_own_record_fires if "P01_OWN_RECORD" in rules({
	"actor": pt, "resource": "clinical_profile", "action": "read", "zone": 1, "patient_ref": "p-2",
	"subject_is_actor": false, "resource_scope": {"tenant_id": "t1"}, "network": {"region": "KE"},
})

test_rule_p12_fires if "P12_WALL" in rules({
	"actor": object.union({"user_id": "c", "app_role": "role:cpg_brand_sponsor", "org_id": "o3", "org_kind": "cpg"}, mfa),
	"resource": "nutrition_catalogue", "action": "update", "zone": 3, "new_state": "VERIFIED", "resource_scope": {"org_id": "o3"},
	"network": {"region": "KE"},
})

test_rule_p06_fires if "P06_CONSENT" in rules({
	"actor": {"user_id": "svc", "app_role": "svc:token_exchange", "org_kind": "platform"},
	"resource": "dietary_profile_token", "action": "issue", "zone": 2, "patient_ref": "p-1",
	"consent": {"records": [{"purpose": "C1", "active": true, "patient_ref": "someone-else", "recipients": []}]},
	"network": {"region": "KE"},
})

test_rule_p11_requester_custodian if "P11_QUORUM" in rules({
	"actor": object.union({"user_id": "k1", "app_role": "role:platform_operator", "org_kind": "platform"}, mfa),
	"resource": "hsm_key", "action": "rotate", "zone": 2, "network": {"region": "KE"},
	"approvals": [
		{"user_id": "k1", "role": "role:key_custodian", "seat": "hospital_dpo"},
		{"user_id": "k2", "role": "role:key_custodian", "seat": "platform_security"},
	],
})

test_rule_p09_fires if "P09_EXPERT_DETERMINATION" in rules({
	"actor": object.union({"user_id": "i", "app_role": "role:insurer_enclave_consumer", "org_id": "o2", "org_kind": "insurer"}, mfa),
	"resource": "payer_report", "action": "read", "zone": 4, "level": "cohort", "subject_is_actor": true,
	"resource_scope": {"org_id": "o2"}, "network": {"region": "KE"},
	"release": {"template_fixed": true, "expert_cert_ref": "", "linkage_risk": 0.2, "min_cell_shoppers": 25},
})

test_rule_p07_fires if "P07_FIREWALL" in rules({
	"actor": retail_actor, "resource": "telemetry_event", "action": "read", "zone": 4, "network": {"region": "KE"},
})

test_rule_p13_adverse_purpose if "P13_NON_ADVERSE" in rules({
	"actor": object.union({"user_id": "i", "app_role": "role:insurer_enclave_consumer", "org_id": "o2", "org_kind": "insurer"}, mfa),
	"resource": "payer_report", "action": "read", "zone": 4, "purpose": "underwriting", "network": {"region": "KE"},
})

test_rule_p04_fires if "P04_STEP_UP" in rules(sign_in({"user_id": "u-wc", "app_role": "role:writing_clinician", "tenant_id": "t1", "org_kind": "hospital", "lic_ok": true, "acr": 1, "amr": ["pwd"]}))

test_rule_p05_fires if "P05_AUTOMATION_BOUNDS" in rules(scoring("limits"))

test_rule_p10_fires if "P10_FOUR_EYES" in rules({
	"actor": object.union({"user_id": "op1", "app_role": "role:platform_operator", "org_kind": "platform"}, mfa),
	"resource": "org_admin", "action": "update", "zone": 0, "approvals": [], "network": {"region": "KE"},
})

test_rule_p16_fires if "P16_BILLING_INTEGRITY" in rules(timelog(cs, object.union(good_contact, {"source": "patient_app_telemetry"})))

test_rule_p14_fires if "P14_INDEPENDENT_REVOCATION" in rules({
	"actor": {"user_id": "svc", "app_role": "svc:token_exchange", "org_kind": "platform"},
	"resource": "dietary_profile_token", "action": "revoke", "zone": 2, "cause_purpose": "C2", "subject_is_actor": true,
	"network": {"region": "KE"},
})

test_rule_p15_fires if "P15_RESIDENCY" in rules(object.union(sign_in(wc), {"network": {"region": "US"}}))

test_rule_p19_fires if "P19_PROTOCOL_WINDOW" in rules(ev("2027-06-01T00:00:00Z"))

test_rule_p02_fires if "P02_NO_RELATIONSHIP" in rules(object.union(sign_in(wc), {"relationship": {"active": false, "can_write": false}}))

test_patient_directory_listing_allowed_for_clinician if authz.allow with input as {
	"actor": wc,
	"resource": "identity_vault",
	"action": "read",
	"zone": 1,
	"level": "directory",
	"patient_ref": "",
	"resource_scope": {"tenant_id": "t1"},
	"network": {"region": "KE"},
}

test_identity_vault_read_without_directory_level_still_requires_relationship if "P02_NO_RELATIONSHIP" in rules({
	"actor": wc,
	"resource": "identity_vault",
	"action": "read",
	"zone": 1,
	"patient_ref": "",
	"resource_scope": {"tenant_id": "t1"},
	"network": {"region": "KE"},
})

# Fail-closed scope tests
test_missing_org_kind_cross_tenant_blocked if "P01_SCOPE" in rules({
	"actor": object.union({"user_id": "u-wc", "app_role": "role:writing_clinician", "tenant_id": "t1", "lic_ok": true}, mfa),
	"resource": "clinical_profile", "action": "read", "zone": 1, "patient_ref": "p-1",
	"resource_scope": {"tenant_id": "t2"}, "relationship": rel, "consent": c1, "network": {"region": "KE"},
})

test_missing_scope_blocked if "P01_SCOPE_MISSING" in rules({
	"actor": wc, "resource": "clinical_profile", "action": "read", "zone": 1, "patient_ref": "p-1",
	"relationship": rel, "consent": c1, "network": {"region": "KE"},
})

test_dpo_audit_meta_cross_tenant_allowed if authz.allow with input as {
	"actor": object.union({"user_id": "dpo", "app_role": "role:security_privacy_lead", "org_kind": "platform"}, mfa),
	"resource": "audit_log", "action": "read", "zone": 2, "resource_scope": {"tenant_id": "t9"}, "view": "metadata",
	"network": {"region": "KE"},
}

# DD-1..11 Regression Tests (NUT-04 Approved Decisions)
test_dd11_c1_only_token_issue_allowed if authz.allow with input as {
	"actor": {"user_id": "svc", "app_role": "svc:token_exchange", "org_kind": "platform"},
	"resource": "dietary_profile_token", "action": "issue", "zone": 2, "patient_ref": "p-1",
	"consent": c1, "network": {"region": "KE"},
}

test_dd5_self_cosign_blocked if "P10_COSIGN" in rules({
	"actor": wc, "resource": "clinical_profile", "action": "approve", "zone": 1,
	"resource_scope": {"tenant_id": "t1"}, "patient_ref": "p-1", "author_id": "u-wc",
	"relationship": rel, "consent": c1, "network": {"region": "KE"},
})

test_dd3_clinical_lead_sponsorship_veto_allowed if authz.allow with input as {
	"actor": object.union({"user_id": "cl-1", "app_role": "role:clinical_lead", "org_kind": "platform"}, mfa),
	"resource": "sponsorship_slot", "action": "veto", "zone": 4, "subject_is_actor": true,
	"network": {"region": "KE"},
}

test_dd4_break_glass_over_4h_blocked if "P18_BREAK_GLASS_REQUIRED" in rules(dpo({
	"break_glass": {"reason": "DSR identity verification > 4h attempt", "ttl_s": 14401},
	"approvals": [{"user_id": "op2", "role": "role:platform_operator"}],
}))

test_dd2_hospital_compliance_admin_cannot_write_targets if not authz.allow with input as {
	"actor": object.union({"user_id": "hca-1", "app_role": "role:hospital_compliance_admin", "tenant_id": "t1", "org_kind": "hospital"}, mfa),
	"resource": "clinical_profile", "action": "create", "zone": 1, "patient_ref": "p-1",
	"resource_scope": {"tenant_id": "t1"}, "network": {"region": "KE"},
}

test_oversight_audit_log_read_without_tenant if {
	authz.allow with input as {
		"actor": {"user_id": "ethics-01", "app_role": "role:safety_ethics_board_member", "org_kind": "independent", "acr": 2, "amr": ["pwd", "otp"]},
		"resource": "audit_log",
		"action": "read",
		"zone": 2,
		"subject_is_actor": false,
		"network": {"region": "KE"},
	}
	authz.allow with input as {
		"actor": {"user_id": "cust-01", "app_role": "role:key_custodian", "org_kind": "independent", "acr": 2, "amr": ["pwd", "otp"]},
		"resource": "audit_log",
		"action": "read",
		"zone": 2,
		"subject_is_actor": false,
		"network": {"region": "KE"},
	}
}

test_evaluator_audit_log_read_still_keeps_p19_on_reports if {
	authz.allow with input as {
		"actor": {"user_id": "eval-01", "app_role": "role:independent_evaluator", "org_kind": "evaluator", "acr": 2, "amr": ["pwd", "otp"]},
		"resource": "audit_log",
		"action": "read",
		"zone": 2,
		"subject_is_actor": false,
		"network": {"region": "KE"},
	}
	not authz.allow with input as {
		"actor": {"user_id": "eval-01", "app_role": "role:independent_evaluator", "org_kind": "evaluator", "org_id": "evaluation", "acr": 2, "amr": ["pwd", "otp"]},
		"resource": "payer_report",
		"action": "read",
		"zone": 4,
		"subject_is_actor": true,
		"level": "cohort",
		"now": "2027-03-01T00:00:00Z",
		"network": {"region": "KE"},
		"release": {"consent_verified": true, "org_id": "evaluation", "template_fixed": true, "expert_cert_ref": "ED-2027-01", "linkage_risk": 0.05, "min_cell_shoppers": 25, "min_cell_orders": 10},
	}
}
