import { Banner, type AlertTier } from '../../app/components/ui/Banner'
import { useCadAuth } from '../context/AuthContext'

export function SystemHealthBanner() {
  const { claims, activeTenant, mfaRequired } = useCadAuth()

  // Tier 3 (blocking modal-like alert): MFA step-up incomplete for staff role
  if (mfaRequired) {
    return (
      <Banner
        tier={3}
        title="Multi-Factor Authentication Required"
        message="Two-factor verification (TOTP / WebAuthn) is mandatory for clinical and administrative access. Complete MFA verification to access records."
        className="mb-4"
      />
    )
  }

  // Tier 2 (warning action banner): clinician credential verification pending
  if (
    (claims.role === 'role:writing_clinician' || claims.role === 'role:clinical_staff_dietitian') &&
    !claims.licenceVerified
  ) {
    return (
      <Banner
        tier={2}
        title="Clinician Licence Pending Verification"
        message="Your clinical prescribing capabilities remain restricted until the Clinical Lead attests your KMPDC practising licence."
        className="mb-4"
      />
    )
  }

  const getContextualAlert = (): { tier: AlertTier; title?: string; message: string } | null => {
    switch (claims.role) {
      case 'role:hospital_compliance_admin':
      case 'role:security_privacy_lead':
      case 'role:general_counsel':
        return {
          tier: 0,
          title: 'Audit Ledger',
          message: 'WORM audit hash verification active. Ledger records remain strictly append-only.',
        }
      case 'role:retailer_enclave_consumer':
      case 'role:insurer_enclave_consumer':
        return {
          tier: 0,
          title: 'Differential Privacy Enforced',
          message: `Cohorts smaller than k=${Math.max(20, activeTenant?.config?.small_cell_k || 20)} remain suppressed before leaving the server.`,
        }
      default:
        return null
    }
  }

  const alert = getContextualAlert()
  if (!alert) return null

  return (
    <Banner
      tier={alert.tier}
      title={alert.title}
      message={alert.message}
      className="mb-4"
    />
  )
}
