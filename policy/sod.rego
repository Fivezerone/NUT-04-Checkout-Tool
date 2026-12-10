package nutriscore.sod

import rego.v1

# Roles one identity may never hold together (blueprint section 2.4). input.roles is the user's active roles.
conflicts := [
	["role:catalogue_reviewer", "role:cpg_brand_sponsor"],
	["role:catalogue_reviewer", "role:retailer_enclave_consumer"],
	["role:catalogue_reviewer", "role:insurer_enclave_consumer"],
	["role:cpg_brand_sponsor", "role:clinical_lead"],
	["role:cpg_brand_sponsor", "role:safety_ethics_board_member"],
	["role:writing_clinician", "role:hospital_billing_admin"],
	["role:clinical_staff_dietitian", "role:hospital_billing_admin"],
	["role:hospital_compliance_admin", "role:writing_clinician"],
	["role:hospital_compliance_admin", "role:hospital_billing_admin"],
	["role:platform_operator", "role:key_custodian"],
	["role:platform_operator", "role:cto"],
	["role:cto", "role:key_custodian"],
	["role:safety_ethics_board_member", "role:writing_clinician"],
	["role:safety_ethics_board_member", "role:clinical_lead"],
	["role:independent_evaluator", "role:insurer_enclave_consumer"],
	["role:independent_evaluator", "role:cto"],
	["role:independent_evaluator", "role:lead_data_scientist"],
	["role:independent_evaluator", "role:clinical_lead"],
]

violation contains pair if {
	some pair in conflicts
	pair[0] in input.roles
	pair[1] in input.roles
}

default valid := false

valid if count(violation) == 0
