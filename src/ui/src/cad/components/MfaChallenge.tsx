// src/ui/src/cad/components/MfaChallenge.tsx
// MFA verification gate for Clinic Admin Dashboard (CAD)
// Supports Keycloak TOTP primary + CAD Email OTP (Mailpit/SMTP) and TOTP enrollment fallback.

import * as React from 'preact/compat'
import { useState } from 'preact/hooks'
import { useCadAuth } from '../context/AuthContext'
import { ShieldAlert, KeyRound, Mail, QrCode, CheckCircle2 } from 'lucide-react'

export const MfaChallenge: React.FC = () => {
  const { verifyMfa, sendEmailOtp, enrollTotp, beginPkceSignIn, signOut, claims, user } = useCadAuth()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isSendingEmail, setIsSendingEmail] = useState(false)
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUri: string } | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (code.length !== 6) {
      setError('Please enter a valid 6-digit security code')
      return
    }

    setIsSubmitting(true)
    setError('')
    try {
      const ok = await verifyMfa(code)
      if (!ok) {
        setError('Invalid verification code. Check your authenticator app or email OTP.')
      }
    } catch {
      setError('Verification failed. Please retry.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSendEmailCode = async () => {
    setIsSendingEmail(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await sendEmailOtp()
      if (!res.sent) {
        setError(res.error || 'Could not dispatch email verification code.')
      } else {
        setStatusMsg(
          `Sent single-use 6-digit code to ${res.maskedEmail || 'your registered email'} (valid for ${Math.round((res.expiresInS || 300) / 60)} min).`,
        )
      }
    } finally {
      setIsSendingEmail(false)
    }
  }

  const handleEnrollTotp = async () => {
    setError('')
    setStatusMsg('')
    const res = await enrollTotp()
    if (res.secret && res.otpauthUri) {
      setTotpSetup({ secret: res.secret, otpauthUri: res.otpauthUri })
      setStatusMsg('Add this Base32 secret key to Google Authenticator / 1Password, then enter the generated 6-digit code below.')
    } else {
      setError(res.error || 'Unable to generate TOTP enrollment key.')
    }
  }

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex justify-center">
          <div className="w-12 h-12 bg-brand text-on-brand rounded-full flex items-center justify-center font-bold">
            <KeyRound className="w-6 h-6" aria-hidden="true" />
          </div>
        </div>
        <h2 className="mt-4 text-center text-2xl font-extrabold text-strong">
          Multi-Factor Authentication
        </h2>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          MFA is mandatory for role <strong className="text-strong">{claims.role}</strong> under DPA s.46 clinical compliance
          {(user?.email || claims.email) ? ` (${user?.email || claims.email})` : ''}.
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-surface py-8 px-4 shadow-sm sm:rounded-2xl sm:px-10 border border-border-control">
          {error && (
            <div role="alert" className="mb-4 bg-status-critical-subtle border border-status-critical/30 text-status-critical px-4 py-3 rounded-xl text-xs flex items-start space-x-2">
              <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {statusMsg && (
            <div role="status" className="mb-4 bg-status-success-subtle border border-status-success/30 text-status-success px-4 py-3 rounded-xl text-xs flex items-start space-x-2">
              <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
              <span>{statusMsg}</span>
            </div>
          )}

          {totpSetup && (
            <div className="mb-5 p-3 rounded-xl border border-border-control bg-surface-raised space-y-2 text-xs">
              <div className="font-bold text-strong">Authenticator App Setup Key (Base32)</div>
              <div className="font-mono text-sm select-all break-all bg-surface px-2.5 py-2 rounded-lg border border-border-subtle">
                {totpSetup.secret}
              </div>
              <div className="text-[11px] text-muted-foreground break-all">
                URI: {totpSetup.otpauthUri}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="mfa-code" className="block text-xs font-semibold text-strong">
                Security Verification Code
              </label>
              <div className="mt-1">
                <input
                  id="mfa-code"
                  type="text"
                  maxLength={6}
                  autoComplete="one-time-code"
                  placeholder="000000"
                  value={code}
                  onInput={(e) => setCode(e.currentTarget.value.replace(/\D/g, ''))}
                  onChange={(e) => setCode(e.currentTarget.value.replace(/\D/g, ''))}
                  className="appearance-none block w-full px-3 py-3 border border-border-control rounded-xl shadow-xs placeholder:text-muted-foreground text-center text-2xl tracking-widest font-mono bg-surface text-strong focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground text-center">
                Enter the 6-digit code from your Authenticator App (TOTP) or sent to your registered email.
              </p>
            </div>

            <div>
              <button
                type="submit"
                disabled={isSubmitting || code.length < 6}
                className="w-full min-h-[40px] flex justify-center items-center py-2.5 px-4 rounded-xl shadow-xs text-xs font-bold text-on-brand bg-brand hover:bg-brand-hover focus:outline-none focus:ring-2 focus:ring-focus disabled:opacity-50 transition-all cursor-pointer"
              >
                {isSubmitting ? 'Verifying...' : 'Verify & Continue to CAD'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 pt-2 border-t border-border-subtle">
              <button
                type="button"
                disabled={isSendingEmail}
                onClick={handleSendEmailCode}
                className="w-full min-h-[38px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-border-control bg-surface-raised text-xs font-semibold text-strong hover:bg-surface-muted transition-colors cursor-pointer disabled:opacity-50"
              >
                <Mail className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                <span>{isSendingEmail ? 'Sending email code...' : 'Email 6-digit security code'}</span>
              </button>

              <button
                type="button"
                onClick={handleEnrollTotp}
                className="w-full min-h-[38px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-border-control bg-surface-raised text-xs font-semibold text-strong hover:bg-surface-muted transition-colors cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                <span>Set up Authenticator App (TOTP)</span>
              </button>

              <button
                type="button"
                onClick={() => beginPkceSignIn({ acrValues: '2' })}
                className="text-xs text-brand hover:underline font-medium pt-1 cursor-pointer"
              >
                Complete MFA directly via Keycloak SSO
              </button>

              <button
                type="button"
                onClick={() => signOut()}
                className="text-xs text-muted-foreground hover:text-strong underline cursor-pointer"
              >
                Sign out and use another account
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
