package nutriscore.authz_test

import data.nutriscore.authz
import data.nutriscore.sod
import rego.v1

# Independent examples, one grant per principal. Registry additions require an explicit case.
examples := {
	"role:patient": ["clinical_profile", "read", 1],
	"role:writing_clinician": ["clinical_profile", "sign", 1],
	"role:clinical_staff_dietitian": ["clinical_profile", "propose", 1],
	"role:hospital_compliance_admin": ["org_admin", "propose", 0],
	"role:hospital_billing_admin": ["billing_account", "update", 0],
	"role:insurer_enclave_consumer": ["payer_report", "read", 4],
	"role:retailer_enclave_consumer": ["retail_report", "read", 4],
	"role:cpg_brand_sponsor": ["sponsorship_slot", "create", 4],
	"role:independent_evaluator": ["payer_report", "read", 4],
	"role:safety_ethics_board_member": ["safety_event", "approve", 1],
	"role:cto": ["hsm_key", "read", 2],
	"role:lead_data_scientist": ["stage1_policy", "propose", 1],
	"role:clinical_lead": ["sponsorship_slot", "veto", 4],
	"role:catalogue_reviewer": ["nutrition_catalogue", "approve", 3],
	"role:security_privacy_lead": ["audit_log", "read", 2],
	"role:platform_operator": ["audit_log", "read", 2],
	"role:key_custodian": ["hsm_key", "approve", 2],
	"role:general_counsel": ["consent_registry", "read", 2],
	"svc:token_exchange": ["dietary_profile_token", "issue", 2],
	"svc:profile_signer": ["clinical_profile", "sign", 1],
	"svc:telemetry_gateway": ["telemetry_event", "create", 3],
	"svc:scoring": ["clinical_profile", "propose", 1],
	"svc:enclave_hospital": ["hospital_digest", "create", 4],
	"svc:enclave_payer": ["payer_report", "create", 4],
	"svc:enclave_retail": ["retail_report", "create", 4],
	"svc:audit_writer": ["audit_log", "create", 2],
	"svc:audit_anchor": ["audit_log", "read", 2],
	"svc:consent_pdp": ["consent_registry", "read", 2],
	"svc:catalogue_signer": ["nutrition_catalogue", "sign", 3],
}

example_request(role) := req if {
	[resource, action, zone] := examples[role]
	actor := object.union(mfa, {"app_role": role, "user_id": role, "tenant_id": "t1", "org_id": "evaluation", "org_kind": data.nutriscore.org_kind_by_role[role], "lic_ok": role == "role:writing_clinician"})
	req := object.union(ev("2027-03-01T00:00:00Z"), {
		"resource": resource, "action": action, "zone": zone, "actor": actor,
		"subject_is_actor": role == "role:patient", "patient_ref": "p-1",
		"resource_scope": {"tenant_id": "t1", "org_id": "evaluation"}, "relationship": rel,
		"decision": {"role": "role:writing_clinician", "lic_ok": true},
		"consent": {"records": [c1.records[0], {"purpose": "C2", "active": true, "patient_ref": "p-1"}]},
	})
}

test_all_principals_have_scoped_grants if {
	object.keys(examples) == object.keys(data.nutriscore.permissions)
	every role, _ in examples {
		req := example_request(role)
		authz.allow with input as req
		"AUDIT_DECISION" in authz.obligations with input as req
	}
}

test_all_principals_reject_unregistered_actions if {
	every role, _ in examples {
		req := example_request(role)
		"NO_PERMISSION" in rules(object.union(req, {"action": "unregistered"}))
	}
}

test_all_principals_check_zone if {
	every role, _ in examples {
		req := example_request(role)
		"P15_RESIDENCY" in rules(object.remove(req, {"zone"}))
		"P15_RESIDENCY" in rules(object.union(req, {"zone": (req.zone + 1) % 5}))
	}
}

test_all_protected_zones_require_kenya if {
	every role in {r | examples[r][2] > 0} {
		"P15_RESIDENCY" in rules(object.union(example_request(role), {"network": {"region": "outside"}}))
	}
}

test_conflicts_fail_at_decision_even_if_identity_validation_was_missed if {
	count(sod.conflicts) == 18
	every pair in sod.conflicts {
		not sod.valid with input as {"roles": pair}
		every primary in pair {
			req := example_request(primary)
			actor := object.union(req.actor, {"roles": pair})
			"SOD_CONFLICT" in rules(object.union(req, {"actor": actor}))
		}
	}
}

test_services_cannot_supply_a_second_identity if {
	every role, _ in examples {
		req := example_request(role)
		actor := object.union(req.actor, {"roles": ["svc:consent_pdp", "svc:audit_writer"]})
		"SOD_CONFLICT" in rules(object.union(req, {"actor": actor}))
	}
}

test_scope_and_authority_require_typed_evidence if {
	"P01_SCOPE_MISSING" in rules(object.union(sign_in(wc), {"resource_scope": {"tenant_id": "", "org_id": "org"}}))
	"P01_SCOPE" in rules(dpo({"resource_scope": {"tenant_id": "other"}}))
	"P02_NO_RELATIONSHIP" in rules(object.union(sign_in(wc), {"relationship": {"active": "false", "can_write": true}}))
	"P02_READ_ONLY_RELATIONSHIP" in rules(object.union(sign_in(wc), {"relationship": {"active": true, "can_write": "false"}}))
	"P03_CLINICAL_AUTHORITY" in rules(sign_in(object.union(wc, {"lic_ok": "false"})))
	"P04_STEP_UP" in rules(sign_in(object.union(wc, {"acr": "2"})))
	"P16_BILLING_INTEGRITY" in rules(timelog(cs, object.union(good_contact, {"minutes": "0"})))
	not authz.allow with input as {}
}

test_both_release_tiers_require_integer_counts if {
	every role in ["role:insurer_enclave_consumer", "role:retailer_enclave_consumer"] {
		req := example_request(role)
		boundary := object.union(req.release, {"min_cell_orders": 10, "min_cell_shoppers": 20, "linkage_risk": 0.09})
		authz.allow with input as object.union(req, {"release": boundary})
		every change in [{"min_cell_shoppers": 19}, {"min_cell_orders": 9}, {"min_cell_orders": "12"}, {"min_cell_shoppers": 20.1}, {"min_cell_orders": []}, {"min_cell_shoppers": "20"}] {
			not authz.allow with input as object.union(req, {"release": object.union(boundary, change)})
		}
	}
}

test_reject_invalid_emergency_grants if {
	every ttl in [-1, 0, 14401, "300"] {
		not authz.allow with input as dpo({"break_glass": {"reason": "synthetic review", "ttl_s": ttl}, "approvals": [{"user_id": "other"}]})
	}
}

test_tenant_switch_does_not_grant_cross_tenant_content_or_generic_admin if {
	req := object.union(example_request("role:platform_operator"), {
		"purpose": "tenant_switch", "action": "update", "resource": "org_admin", "zone": 0,
		"resource_scope": {"tenant_id": "other"},
		"approvals": [{"user_id": "other-operator", "role": "role:platform_operator"}],
	})
	authz.allow with input as req
	"P10_FOUR_EYES" in rules(object.remove(req, {"approvals"}))
	"P01_SCOPE" in rules(object.union(req, {"purpose": "admin"}))
	"P01_SCOPE" in rules(object.union(req, {"resource": "identity_vault", "action": "read", "zone": 1}))
}

test_reject_unknown_or_repeated_custodian_seats if {
	a := {"user_id": "one", "role": "role:key_custodian", "seat": "independent"}
	b := {"user_id": "two", "role": "role:key_custodian", "seat": "hospital_dpo"}
	not authz.allow with input as rot([a, object.union(b, {"seat": "unknown"})])
	not authz.allow with input as rot([a, b, object.union(a, {"seat": "platform_security"})])
	not authz.allow with input as rot([a, object.union(b, {"user_id": ""})])
}
