// src/ui/src/cad/views/CommercialInsightsView.tsx
import { useState } from 'preact/hooks'
import { defaultBffClient } from '../api/bff-client'

export function CommercialInsightsView({ tier }: { tier: 'T4' | 'T5' }) {
  const [period, setPeriod] = useState('')
  const [result, setResult] = useState<{ id: string; rows: [string, number][] } | null>(null)
  const [message, setMessage] = useState('')
  const payer = tier === 'T4'
  async function load(e: Event) {
    e.preventDefault()
    setResult(null)
    setMessage('Checking approval…')
    try {
      const res = await fetch('/api/bff/enclave/' + (payer ? 't4/outcomes' : 't5/retail-insights'), {
        method: 'POST', credentials: 'include', headers: { 'X-NS-CSRF': defaultBffClient.getCsrfToken() ?? '', 'Content-Type': 'application/json' },
        body: JSON.stringify(payer ? { period_quarter: period } : { window: period }),
      })
      if (!res.ok) throw new Error()
      const data = await res.json()
      if (data.tier !== tier || data.period !== period || !data.release_id) throw new Error()
      const rows = payer ? Object.entries(data.metrics) : data.categories.map((c: any) => [c.category, c.noised_bhi_mean])
      setResult({ id: data.release_id, rows })
      setMessage('Approved aggregate · ' + period)
    } catch {
      setMessage('No approved release is available for this quarter.')
    }
  }
  return <section className="ui-card p-5 space-y-4">
    <h1>{payer ? 'Cohort outcomes' : 'Basket health by category'}</h1>
    <p>Each published group requires at least 20 people and 10 orders. Values include privacy noise.</p>
    <p>These reports cannot be used for pricing, eligibility or claims decisions.</p>
    <form onSubmit={load}>
      <label>Quarter <input required pattern="20[0-9]{2}-Q[1-4]" placeholder="YYYY-Q1"
        value={period} onInput={e => { setPeriod(e.currentTarget.value); setResult(null) }} /></label>
      <button className="ui-button ui-button-primary" type="submit">Open report</button>
    </form>
    <p role="status">{message}</p>
    {result && <table><caption>Release {result.id}</caption><tbody>
      {result.rows.map(([label, value]) => <tr key={label}><th scope="row">{label.replaceAll('_', ' ')}</th><td>{value}</td></tr>)}
    </tbody></table>}
  </section>
}
