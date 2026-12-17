package nutriscore.authz

import rego.v1

# Result contract read by services/api/src/bff/pdp.mjs: data.result.{allow, rule, reason, policy_ver, obligations}
# Default deny. A request is allowed only when a role grants resource:action AND no predicate denies.

default allow := false

policy_ver := "nutriscore-rbac@2026-12-16"

# ---------------------------------------------------------------- vocabulary
clinical_staff := {"role:writing_clinician", "role:clinical_staff_dietitian"}

commercial := {
	"role:retailer_enclave_consumer",
	"role:insurer_enclave_consumer",
	"role:cpg_brand_sponsor",
}

stage1_resources := {"clinical_profile", "stage1_policy", "dietary_profile_token", "telemetry_event"}

t0_resources := {"identity_vault", "clinical_profile", "outcome_record", "care_timelog", "hospital_digest"}

firewalled := t0_resources | stage1_resources

write_actions := {"create", "update", "delete", "sign", "approve"}

masked_views := {"billing", "aggregate", "pseudonymised", "metadata"}

adverse_purposes := {"underwriting", "pricing", "claims_denial", "credit"}

actor_roles := {input.actor.app_role} | {r | some r in object.get(input.actor, "roles", [])}

human_roles := {r | some r in actor_roles; startswith(r, "role:")}

# Helper rules. NOTE: do not write `not x in y` in Rego; it does not parse as not (x in y). Use a helper.
public_resource if input.resource in {"nutrition_catalogue", "sponsorship_slot"}

view_masked if input.view in masked_views

is_consent_pdp if "svc:consent_pdp" in actor_roles

is_reviewer if "role:catalogue_reviewer" in actor_roles

member_level if input.level == "member"

is_platform if input.actor.org_kind == "platform"

nonempty_id(value) if {
	is_string(value)
	trim_space(value) != ""
}

has_tenant_scope if nonempty_id(input.resource_scope.tenant_id)

has_org_scope if nonempty_id(input.resource_scope.org_id)

tenant_scoped := t0_resources | {"consent_registry", "audit_log", "safety_event", "org_admin", "billing_account"}

perm := sprintf("%s:%s", [input.resource, input.action])

role_allows if {
	some r in actor_roles
	perm in data.nutriscore.permissions[r]
}

# Platform roles may read cross-tenant metadata (audit meta, key metadata) but never T0 content.
platform_meta_read if {
	input.action == "read"
	input.resource in {"audit_log", "hsm_key", "org_admin"}
	input.actor.org_kind == "platform"
}

# Independent oversight and external evaluator roles may inspect audit_log metadata.
oversight_audit_read if {
	input.action == "read"
	input.resource == "audit_log"
	input.actor.org_kind in {"independent", "evaluator"}
}

# ---------------------------------------------------------------- deny rules
deny contains {"rule": "NO_PERMISSION", "reason": "no role grants the requested action"} if not role_allows

valid_principal if {
	nonempty_id(input.actor.user_id)
	data.nutriscore.permissions[input.actor.app_role]
	is_array(object.get(input.actor, "roles", []))
	every role in actor_roles {
		data.nutriscore.permissions[role]
	}
}

deny contains {"rule": "INVALID_PRINCIPAL", "reason": "missing or unknown principal"} if not valid_principal

deny contains {"rule": "SOD_CONFLICT", "reason": "incompatible roles"} if {
	some pair in data.nutriscore.sod.conflicts
	pair[0] in actor_roles
	pair[1] in actor_roles
}

deny contains {"rule": "SOD_CONFLICT", "reason": "service principals must act alone"} if {
	count(actor_roles) > 1
	some role in actor_roles
	startswith(role, "svc:")
}

# P-01 scope
approved_tenant_switch if {
	input.purpose == "tenant_switch"
	input.actor.app_role == "role:platform_operator"
	is_platform
	input.resource == "org_admin"
	input.action == "update"
	has_tenant_scope
	dual_ok
}

deny contains {"rule": "P10_FOUR_EYES", "reason": "tenant switch requires an approved operator"} if {
	input.purpose == "tenant_switch"
	not approved_tenant_switch
}

deny contains {"rule": "P01_SCOPE", "reason": "cross-tenant access"} if {
	has_tenant_scope
	input.resource_scope.tenant_id != object.get(input.actor, "tenant_id", "")
	not platform_meta_read
	not oversight_audit_read
	not approved_tenant_switch
}

deny contains {"rule": "P01_SCOPE", "reason": "cross-organisation access"} if {
	has_org_scope
	input.resource_scope.org_id != object.get(input.actor, "org_id", "")
	not platform_meta_read
	not oversight_audit_read
}

# Fail closed when the PEP forgot to supply the resource's tenant
deny contains {"rule": "P01_SCOPE_MISSING", "reason": "resource tenant scope not supplied"} if {
	input.resource in tenant_scoped
	not is_platform
	not oversight_audit_read
	not has_tenant_scope
	not has_org_scope
}

deny contains {"rule": "P01_SCOPE_MISSING", "reason": "hospital access requires a tenant"} if {
	input.resource in tenant_scoped
	input.actor.org_kind == "hospital"
	not has_tenant_scope
}

deny contains {"rule": "P01_OWN_RECORD", "reason": "patients may only access their own record"} if {
	actor_roles == {"role:patient"}
	not input.subject_is_actor
	not public_resource
}

# P-02 treatment relationship (clinical staff) and read-only break-glass
directory_listing if {
	input.resource == "identity_vault"
	input.action == "read"
	input.patient_ref == ""
	input.level == "directory"
}

deny contains {"rule": "P02_NO_RELATIONSHIP", "reason": "no active treatment relationship"} if {
	count(actor_roles & clinical_staff) > 0
	input.resource in t0_resources
	not directory_listing
	not input.relationship.active == true
	not break_glass_ok
}

deny contains {"rule": "P02_READ_ONLY_RELATIONSHIP", "reason": "relationship does not permit writes"} if {
	count(actor_roles & clinical_staff) > 0
	input.resource in t0_resources
	input.action in write_actions
	not input.relationship.can_write == true
}

# Non-clinical humans reach T0 only through a masked view or break-glass (P-18)
deny contains {"rule": "P18_BREAK_GLASS_REQUIRED", "reason": "T0 access requires masked view or approved break-glass"} if {
	input.resource in t0_resources
	count(human_roles) > 0
	count(actor_roles & clinical_staff) == 0
	not input.subject_is_actor
	not view_masked
	not break_glass_ok
}

deny contains {"rule": "P18_BREAK_GLASS_READ_ONLY", "reason": "break-glass grants are read-only"} if {
	input.break_glass
	input.action in write_actions
}

break_glass_ok if {
	input.action == "read"
	is_string(input.break_glass.reason)
	count(trim_space(input.break_glass.reason)) >= 10
	is_number(input.break_glass.ttl_s)
	input.break_glass.ttl_s > 0
	input.break_glass.ttl_s <= 14400
	approvers := {a.user_id | some a in input.approvals; nonempty_id(a.user_id); a.user_id != input.actor.user_id}
	count(approvers) >= 1
}

# P-03 clinical authority (P2): only a licensed writing_clinician decision can sign limits
clinician_decision if {
	"role:writing_clinician" in actor_roles
	input.actor.lic_ok == true
}

clinician_decision if {
	"svc:profile_signer" in actor_roles
	input.decision.role == "role:writing_clinician"
	input.decision.lic_ok == true
}

deny contains {"rule": "P03_CLINICAL_AUTHORITY", "reason": "signing limits requires a licensed writing_clinician decision"} if {
	input.resource == "clinical_profile"
	input.action == "sign"
	not clinician_decision
}

deny contains {"rule": "P03_LICENCE", "reason": "writing_clinician licence not verified"} if {
	input.resource == "clinical_profile"
	input.action in {"create", "update", "approve"}
	"role:writing_clinician" in actor_roles
	not input.actor.lic_ok == true
}

# P-04 step-up
mfa_ok if {
	is_number(input.actor.acr)
	input.actor.acr >= 2
	is_array(input.actor.amr)
	some m in input.actor.amr
	m in {"otp", "webauthn", "mfa"}
}

deny contains {"rule": "P04_STEP_UP", "reason": "MFA assurance (acr>=2) required"} if {
	some r in human_roles
	r != "role:patient"
	not mfa_ok
}

# P-05 automation bounds
deny contains {"rule": "P05_AUTOMATION_BOUNDS", "reason": "automation may change weights only, inside clinician bounds"} if {
	"svc:scoring" in actor_roles
	input.resource == "clinical_profile"
	input.action in write_actions
	not weights_within_bounds
}

weights_within_bounds if {
	input.change_scope == "weights"
	input.auto_weights.enabled == true
	input.auto_weights.bounds
}

# P-06 consent gate, bound to the subject and (for C3) to the named recipient
required_purpose := "C1" if input.resource in {"clinical_profile", "dietary_profile_token", "care_timelog", "outcome_record", "hospital_digest"}

required_purpose := "C2" if input.resource == "telemetry_event"

required_purpose := "C3" if {
	input.resource == "payer_report"
	input.level == "member"
}

required_purpose := "C4" if {
	input.resource == "payer_report"
	not member_level
}

required_purpose := "C4" if input.resource == "retail_report"

recipient_ok(_) if required_purpose != "C3"

recipient_ok(c) if {
	required_purpose == "C3"
	count(input.actor.org_id) > 0
	input.recipient == input.actor.org_id
	count(c.recipients) == 1
	input.recipient in c.recipients
}

consent_ok if {
	required_purpose != "C4"
	count(input.patient_ref) > 0
	some c in input.consent.records
	c.purpose == required_purpose
	c.active == true
	c.patient_ref == input.patient_ref
	recipient_ok(c)
}

consent_ok if {
	input.resource in {"payer_report", "retail_report"}
	input.level == "cohort"
	input.release.consent_verified == true
	input.release.org_id == input.actor.org_id
	count(input.actor.org_id) > 0
}

self_access if {
	actor_roles == {"role:patient"}
	input.subject_is_actor
	input.action == "read"
	input.resource in t0_resources
}

care_token_withdrawal if {
	"svc:token_exchange" in actor_roles
	input.resource == "dietary_profile_token"
	input.action == "revoke"
	input.cause_purpose == "C1"
}

deny contains {"rule": "P06_CONSENT", "reason": sprintf("active %s consent bound to subject required", [required_purpose])} if {
	required_purpose
	not care_token_withdrawal
	not self_access
	not is_consent_pdp
	not consent_ok
}

# P-07 clinical-commercial firewall (I1)
deny contains {"rule": "P07_FIREWALL", "reason": "commercial roles cannot reach Stage 1 or personal tiers"} if {
	count(actor_roles & commercial) > 0
	input.resource in firewalled
}

# P-08 T5 release (retail)
release_t5_ok if {
	input.release.template_fixed == true
	is_number(input.release.min_cell_shoppers)
	is_number(input.release.min_cell_orders)
	input.release.min_cell_shoppers == floor(input.release.min_cell_shoppers)
	input.release.min_cell_orders == floor(input.release.min_cell_orders)
	input.release.min_cell_shoppers >= 20
	input.release.min_cell_orders >= 10
}

deny contains {"rule": "P08_K_ANONYMITY", "reason": "retail release must be a fixed template with k>=20 and >=10 orders per cell"} if {
	input.resource == "retail_report"
	input.action in {"read", "export", "create"}
	not release_t5_ok
}

# P-09 T4 release (payer)
release_t4_ok if {
	release_t5_ok
	nonempty_id(input.release.expert_cert_ref)
	is_number(input.release.linkage_risk)
	input.release.linkage_risk >= 0
	input.release.linkage_risk <= 0.09
}

deny contains {"rule": "P09_EXPERT_DETERMINATION", "reason": "payer release needs Expert Determination and linkage risk <= 0.09"} if {
	input.resource == "payer_report"
	input.action in {"read", "export", "create"}
	not release_t4_ok
}

# P-10 four-eyes
dual_ok if {
	some a in input.approvals
	nonempty_id(a.user_id)
	a.user_id != input.actor.user_id
	a.role in {"role:platform_operator", "role:security_privacy_lead"}
}

deny contains {"rule": "P10_FOUR_EYES", "reason": "second approver (not the requester) required"} if {
	input.resource == "org_admin"
	input.action in write_actions
	"role:platform_operator" in actor_roles
	not dual_ok
}

deny contains {"rule": "P10_COSIGN", "reason": "co-signer must differ from author"} if {
	input.action == "approve"
	input.resource == "clinical_profile"
	input.author_id == input.actor.user_id
}

# P-11 key-rotation quorum (2 distinct custodians from 2 distinct seats)
custodian_users := {a.user_id | some a in input.approvals; a.role == "role:key_custodian"}

custodian_seats := {a.seat | some a in input.approvals; a.role == "role:key_custodian"}

requester_is_custodian if input.actor.user_id in custodian_users

quorum_ok if {
	every a in input.approvals {
		a.role == "role:key_custodian"
		nonempty_id(a.user_id)
		a.seat in {"hospital_dpo", "platform_security", "independent"}
	}
	count(input.approvals) == count(custodian_users)
	count(input.approvals) == count(custodian_seats)
	count(custodian_users) >= 2
	count(custodian_seats) >= 2
	not requester_is_custodian
}

deny contains {"rule": "P11_QUORUM", "reason": "2-of-3 custodian quorum required and requester must not be a custodian"} if {
	input.resource == "hsm_key"
	input.action == "rotate"
	not quorum_ok
}

# P-12 wall between catalogue review and commercial roles (I3)
deny contains {"rule": "P12_WALL", "reason": "catalogue reviewer may not hold a commercial role"} if {
	"role:catalogue_reviewer" in actor_roles
	count(actor_roles & commercial) > 0
}

deny contains {"rule": "P12_WALL", "reason": "only a catalogue reviewer may set a review state above UNVERIFIED"} if {
	input.resource == "nutrition_catalogue"
	input.action in {"create", "update"}
	input.new_state != "UNVERIFIED"
	not is_reviewer
}

# P-13 non-adverse use (I4): fixed reports only
deny contains {"rule": "P13_NON_ADVERSE", "reason": "ad hoc querying is not permitted"} if {
	count(actor_roles & commercial) > 0
	input.action == "query"
}

deny contains {"rule": "P13_NON_ADVERSE", "reason": "adverse-use purpose denied"} if {
	count(actor_roles & commercial) > 0
	input.purpose in adverse_purposes
}

# P-14 independent revocation (I5)
deny contains {"rule": "P14_INDEPENDENT_REVOCATION", "reason": "revoking C2, C3 or C4 must not revoke C1 care tokens"} if {
	input.resource == "dietary_profile_token"
	input.action == "revoke"
	input.cause_purpose in {"C2", "C3", "C4"}
}

# P-15 residency
valid_zone if input.zone == data.nutriscore.zones[input.resource]

deny contains {"rule": "P15_RESIDENCY", "reason": "missing or mismatched resource zone"} if {
	not valid_zone
}

deny contains {"rule": "P15_RESIDENCY", "reason": "Kenya region required"} if {
	input.zone != 0
	object.get(input, ["network", "region"], "") != "KE"
}

deny contains {"rule": "P15_RESIDENCY", "reason": "remote foreign support requires a transfer assessment"} if {
	input.network.remote_support == true
	not input.network.transfer_assessment_ref
}

# P-16 billing integrity
timelog_ok if {
	input.contact.staff_id == input.actor.user_id
	input.contact.realtime_ts
	input.contact.source != "patient_app_telemetry"
	is_number(input.contact.minutes)
	input.contact.minutes > 0
	nonempty_id(input.contact.channel)
}

deny contains {"rule": "P16_BILLING_INTEGRITY", "reason": "contact log needs staff identity, real-time timestamp, channel and minutes"} if {
	input.resource == "care_timelog"
	input.action == "create"
	not timelog_ok
}

# P-19 evaluator protocol window
within_window if {
	time.parse_rfc3339_ns(input.now) >= time.parse_rfc3339_ns(input.protocol.start)
	time.parse_rfc3339_ns(input.now) <= time.parse_rfc3339_ns(input.protocol.end)
}

deny contains {"rule": "P19_PROTOCOL_WINDOW", "reason": "outside the signed evaluation protocol window"} if {
	"role:independent_evaluator" in actor_roles
	not oversight_audit_read
	not within_window
}

# ---------------------------------------------------------------- result
allow if count(deny) == 0

rule := concat(",", sort([d.rule | some d in deny])) if count(deny) > 0

rule := sprintf("ALLOW_%s", [perm]) if count(deny) == 0

reason := concat("; ", sort([d.reason | some d in deny])) if count(deny) > 0

reason := "permitted" if count(deny) == 0

# P-17 obligations the PEP must discharge (audit entry with the REAL rule and policy_ver)
obligations contains "AUDIT_DECISION" if true

obligations contains "AUDIT_T0_READ_FAIL_CLOSED" if {
	input.resource in t0_resources
	input.action == "read"
}

obligations contains "ALERT_DPO_AND_COMPLIANCE_ADMIN" if {
	input.break_glass
	not input.relationship.active
}
