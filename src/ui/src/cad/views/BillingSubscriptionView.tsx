// src/ui/src/cad/views/BillingSubscriptionView.tsx
// Clinic Subscription Lifecycle, Invoices & Payment Attempts View
// References: F-05, D-11 (zero hardcoded demo status/timers; live API subscription & STK push)

import * as React from 'preact/compat'
import { useEffect, useMemo, useState, useCallback } from 'preact/hooks'
import { useCadAuth } from '../context/AuthContext'
import { DataTable, type DataTableColumn } from '../../app/components/ui/DataTable'
import { cadApi, type BillingInvoice, type BillingSummary } from '../api/cad-api'
import {
  CreditCard,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Ban,
  Receipt,
  Download,
  RefreshCw,
} from 'lucide-react'

export const BillingSubscriptionView: React.FC = () => {
  const { claims, activeTenant } = useCadAuth()
  const isTenantAdmin = claims.role === 'tenant_admin' || claims.role === 'super_admin'

  const [selectedPlan, setSelectedPlan] = useState<'clinic_monthly' | 'clinic_quarterly' | 'clinic_annual'>('clinic_monthly')
  const [phoneNumber, setPhoneNumber] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)
  const [stkSent, setStkSent] = useState(false)
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [summary, setSummary] = useState<BillingSummary | null>(null)

  const loadBilling = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const data = await cadApi.getBillingSummary()
      setSummary(data)
      if (data.subscription?.plan) {
        setSelectedPlan(data.subscription.plan)
      }
    } catch (err: any) {
      setSummary(null)
      setErrorMsg(err?.message || 'Unable to load tenant billing and invoice records.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadBilling()
  }, [loadBilling, claims.tenantId])

  const subStatus = summary?.subscription?.status || 'active'
  const graceDaysLeft = summary?.subscription?.grace_days_left || 0
  const currentPeriod = summary?.subscription?.current_period || 'Not provisioned'
  const invoices = summary?.invoices || []

  const invoiceColumns: DataTableColumn<BillingInvoice>[] = useMemo(
    () => [
      {
        id: 'id',
        header: 'Invoice ID',
        kind: 'id',
        priority: 1,
        accessor: (inv) => inv.id,
        cell: (val) => <span className="font-mono font-bold text-strong">{String(val)}</span>,
      },
      {
        id: 'period',
        header: 'Billing Coverage',
        kind: 'text',
        priority: 2,
        accessor: (inv) => inv.period,
      },
      {
        id: 'amount_kes',
        header: 'Amount',
        kind: 'number',
        priority: 1,
        sortable: true,
        accessor: (inv) => inv.amount_kes,
        cell: (val) => (
          <span className="font-bold text-strong tabular-nums">
            KES {Number(val).toLocaleString()}
          </span>
        ),
      },
      {
        id: 'method',
        header: 'Method',
        kind: 'enum',
        priority: 3,
        accessor: (inv) => inv.method,
        cell: (val) => <span className="capitalize">{String(val).replace('_', ' ')}</span>,
      },
      {
        id: 'receipt',
        header: 'Receipt Ref',
        kind: 'id',
        priority: 3,
        accessor: (inv) => inv.receipt,
        cell: (val) => <span className="font-mono text-status-success font-bold">{String(val)}</span>,
      },
      {
        id: 'status',
        header: 'Status',
        kind: 'status',
        priority: 1,
        accessor: (inv) => inv.status,
        cell: (val) => (
          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-status-success-subtle text-status-success uppercase border border-status-success/30">
            {String(val)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: 'Download',
        kind: 'actions',
        priority: 1,
        accessor: (inv) => inv.id,
        cell: (_val, inv) => (
          <button
            type="button"
            aria-label={`Download receipt for invoice ${inv.id}`}
            className="text-xs text-muted-foreground hover:text-strong p-1.5 rounded hover:bg-surface-raised cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <Download aria-hidden="true" className="w-3.5 h-3.5" />
          </button>
        ),
      },
    ],
    [],
  )

  const handleInitiatePayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!phoneNumber.trim() || isProcessing) return
    setIsProcessing(true)
    setStkSent(false)
    setErrorMsg(null)
    try {
      const res = await cadApi.initiateBillingStk(selectedPlan, phoneNumber.trim())
      setSummary((prev) => ({
        subscription: res.subscription,
        invoices: [res.invoice, ...(prev?.invoices || [])],
      }))
      setStkSent(true)
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to initiate STK payment push.')
    } finally {
      setIsProcessing(false)
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-status-critical/30 bg-status-critical-subtle p-4 flex items-center justify-between gap-3 text-xs text-status-critical font-medium"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            {errorMsg}
          </span>
          <button
            type="button"
            onClick={loadBilling}
            className="px-3 py-1.5 rounded-xl border border-status-critical/40 bg-surface text-strong hover:bg-surface-raised cursor-pointer font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {subStatus === 'past_due' && (
        <div className="bg-status-warning-subtle border-l-4 border-status-warning p-4 rounded-r-2xl shadow-xs flex items-start space-x-3">
          <AlertTriangle className="w-5 h-5 text-status-warning mt-0.5 flex-shrink-0" aria-hidden="true" />
          <div className="text-xs">
            <p className="font-bold text-strong">Subscription Past Due (Grace Period Active)</p>
            <p className="text-muted-foreground mt-0.5">
              Renewal payment is past due ({graceDaysLeft} day(s) remaining in grace period).
            </p>
          </div>
        </div>
      )}

      {subStatus === 'suspended' && (
        <div className="bg-status-error-subtle border-l-4 border-status-error p-4 rounded-r-2xl shadow-xs flex items-start space-x-3">
          <Ban className="w-5 h-5 text-status-error mt-0.5 flex-shrink-0" aria-hidden="true" />
          <div className="text-xs">
            <p className="font-bold text-strong">Facility Account Suspended</p>
            <p className="text-muted-foreground mt-0.5">
              Subscription grace period concluded without payment. Existing patient targets remain
              preserved in read-only mode until valid date expiration.
            </p>
          </div>
        </div>
      )}

      <div className="bg-surface p-6 rounded-2xl border border-border-control shadow-xs">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-border-control/20 pb-5">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Facility Subscription</span>
            <h1 className="text-xl font-bold text-strong mt-0.5">{activeTenant?.name || 'Clinic Tenant'}</h1>
            <p className="text-xs text-muted-foreground mt-1">
              Period: <strong>{currentPeriod}</strong> &middot; Plan:{' '}
              <strong className="capitalize">{(summary?.subscription?.plan || selectedPlan).replace('_', ' ')}</strong>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadBilling}
              className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 rounded-xl border border-border-control bg-surface hover:bg-surface-raised text-strong text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
            <span
              className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold uppercase border ${
                subStatus === 'active'
                  ? 'bg-status-success-subtle text-status-success border-status-success/30'
                  : subStatus === 'past_due'
                    ? 'bg-status-warning-subtle text-status-warning border-status-warning/30'
                    : 'bg-status-error-subtle text-status-error border-status-error/30'
              }`}
            >
              {subStatus === 'active' && <CheckCircle2 className="w-3.5 h-3.5 mr-1" aria-hidden="true" />}
              {subStatus === 'past_due' && <Clock className="w-3.5 h-3.5 mr-1" aria-hidden="true" />}
              {subStatus.replace('_', ' ')}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6" role="group" aria-label="Subscription billing tiers">
          <button
            type="button"
            aria-pressed={selectedPlan === 'clinic_monthly'}
            onClick={() => setSelectedPlan('clinic_monthly')}
            className={`text-left cursor-pointer p-4 rounded-2xl border-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              selectedPlan === 'clinic_monthly'
                ? 'border-brand bg-surface-raised shadow-xs'
                : 'border-border-control/30 hover:border-border-control'
            }`}
          >
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-strong">Monthly Tier</span>
              {selectedPlan === 'clinic_monthly' && (
                <span className="w-2 h-2 rounded-full bg-brand" aria-hidden="true" />
              )}
            </div>
            <div className="mt-2">
              <span className="text-2xl font-black text-strong tabular-nums">KES 5,000</span>
              <span className="text-xs text-muted-foreground"> / month</span>
            </div>
            <p className="text-xs text-muted-foreground mt-2">Billed every 30 days &middot; Full cohort analytics &amp; targets</p>
          </button>

          <button
            type="button"
            aria-pressed={selectedPlan === 'clinic_quarterly'}
            onClick={() => setSelectedPlan('clinic_quarterly')}
            className={`text-left cursor-pointer p-4 rounded-2xl border-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              selectedPlan === 'clinic_quarterly'
                ? 'border-brand bg-surface-raised shadow-xs'
                : 'border-border-control/30 hover:border-border-control'
            }`}
          >
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-strong">Quarterly Tier</span>
              <span className="text-xs bg-status-success-subtle text-status-success font-bold px-1.5 py-0.5 rounded border border-status-success/30">10% OFF</span>
            </div>
            <div className="mt-2">
              <span className="text-2xl font-black text-strong tabular-nums">KES 13,500</span>
              <span className="text-xs text-muted-foreground"> / 90 days</span>
            </div>
            <p className="text-xs text-muted-foreground mt-2">Save KES 1,500 every quarter</p>
          </button>

          <button
            type="button"
            aria-pressed={selectedPlan === 'clinic_annual'}
            onClick={() => setSelectedPlan('clinic_annual')}
            className={`text-left cursor-pointer p-4 rounded-2xl border-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
              selectedPlan === 'clinic_annual'
                ? 'border-brand bg-surface-raised shadow-xs'
                : 'border-border-control/30 hover:border-border-control'
            }`}
          >
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-strong">Annual Tier</span>
              <span className="text-xs bg-status-success-subtle text-status-success font-bold px-1.5 py-0.5 rounded border border-status-success/30">20% OFF</span>
            </div>
            <div className="mt-2">
              <span className="text-2xl font-black text-strong tabular-nums">KES 48,000</span>
              <span className="text-xs text-muted-foreground"> / year</span>
            </div>
            <p className="text-xs text-muted-foreground mt-2">Annual billing cycle for clinics &amp; centres</p>
          </button>
        </div>

        {isTenantAdmin && (
          <form onSubmit={handleInitiatePayment} className="mt-6 pt-5 border-t border-border-control/20">
            <h2 className="text-xs font-bold text-strong uppercase tracking-wider mb-3">
              Renew or Top-Up Subscription via M-Pesa STK Push
            </h2>
            <div className="flex flex-col sm:flex-row items-center gap-3">
              <div className="relative flex-1 w-full">
                <input
                  type="text"
                  required
                  aria-label="M-Pesa payment phone number"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.currentTarget.value)}
                  placeholder="Enter payment MSISDN"
                  className="w-full px-3 py-2 border border-border-control rounded-xl text-xs font-mono bg-surface text-foreground focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>

              <button
                type="submit"
                disabled={isProcessing}
                className="w-full sm:w-auto px-6 py-2.5 bg-brand text-on-brand hover:bg-brand-hover rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
              >
                <CreditCard className="w-4 h-4" aria-hidden="true" />
                <span>{isProcessing ? 'Initiating STK Push...' : 'Send M-Pesa STK Push'}</span>
              </button>
            </div>
            {stkSent && (
              <p className="text-xs text-status-success mt-2 flex items-center">
                <CheckCircle2 className="w-4 h-4 mr-1" aria-hidden="true" />
                STK push queued with payment gateway. Invoice status will update upon settlement.
              </p>
            )}
          </form>
        )}
      </div>

      <div className="bg-surface rounded-2xl border border-border-control shadow-xs">
        <div className="p-5 border-b border-border-control/20 flex justify-between items-center">
          <h2 className="text-xs font-bold text-strong flex items-center space-x-2">
            <Receipt aria-hidden="true" className="w-4 h-4 text-brand" />
            <span>Invoices &amp; Official Payment Receipts</span>
          </h2>
        </div>

        <div className="p-4">
          <DataTable
            isLoading={loading}
            columns={invoiceColumns}
            data={invoices}
            keyExtractor={(inv) => inv.id}
            caption="Invoices and payment receipts"
            emptyTitle="No billing invoices recorded yet."
            emptyDescription="Completed clinic subscription invoices and M-Pesa payment receipts will appear here."
          />
        </div>
      </div>
    </div>
  )
}
