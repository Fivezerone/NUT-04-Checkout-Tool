# NutriScore Platform — Kenya SaaS Business & Financial Model

*Version 2.0 · Prepared 9 December 2026 · Audience: CEO, CTO, Lead Data Scientist, VP Business Development · Status: planning baseline, not yet validated by a pilot · Replaces: Multi-Stakeholder Business Model & Value Exchange Blueprint v1.0*

## 0. How to read this model

| Label | Meaning |
| --- | --- |
| **[R]** | Published rule or rate, checked on 9 December 2026 or marked as carried from v1.0. Many checks used secondary sources: confirm against the primary text before contracting |
| **[M]** | Published model or estimate. Directional only |
| **[A]** | Planning assumption, or a figure calculated from assumptions. The pilot must replace it with measured data |

- **Currency.** All prices and ledgers are in KES. Where USD appears, the planning rate is KES 130 per USD [A]; the Central Bank of Kenya indicative rate was 130.20 on 4 December 2026 [R] (K12).
- **Tax.** Prices exclude 16% VAT [R].
- **Scope.** Kenya only. This is a planning document, not legal, tax or investment advice.
- **Section numbers have changed.** Appendix B maps v1.0 sections to this version.

### 0.1 Read this first

| # | Finding | Consequence |
| --- | --- | --- |
| 1 | At carried-over prices, active-patient billing (70% floor) after Day 90 lowers hospital revenue to KES 156 per enrolled patient-month, against KES 130 cost to serve [A] | On SaaS revenue alone, a 300-patient clinic takes 100 months to repay its acquisition cost |
| 2 | The base case does not break even within 24 months [A] | Cumulative cash need is about KES 60 million before contingency and working capital |
| 3 | A digital health solution used in care must be certified by the Digital Health Agency (DHA) [R] (K4) | A hard gate. The application itself needs a company, data protection registration, an impact assessment and a cybersecurity assessment |
| 4 | A data protection impact assessment (DPIA) is to be submitted 60 days before processing [R] (K7) | The v1.0 pilot date of early February 2027 is no longer workable. Day 0 is **1 April 2027 at the earliest** [A] |
| 5 | Substitution suggestions were absent from the shipped build at the September 2026 review | Retail and CPG revenue is zero until the feature is built and verified |

## 1. Executive summary and SaaS thesis

### 1.1 Thesis

A Kenyan clinician's dietary prescription becomes a machine-readable constraint set that follows the patient into the online grocery aisle. The patient pays nothing. Hospitals buy the workflow as SaaS; insurers and employers, grocers and consumer packaged goods (CPG) brands add revenue without ever influencing clinical eligibility.

**Why Kenya**

- Raised blood pressure affects 23.8% of adults, and 27.9% are overweight or obese (Kenya STEPS 2015) [M].
- Naivas (over 31%), Quickmart (15%) and Carrefour (14%) lead modern grocery retail [M] (K15).
- The reviewed catalogue is still thin: about 46% of Carrefour records and 42% of Naivas records could display a grade, and 54% of all records were unverified [A] (internal, September 2026).

### 1.2 Monetization summary

| Payer | Buys | Price basis | Planning price | USD equivalent | Revenue class |
| --- | --- | --- | --- | --- | --- |
| Hospital / clinic / group | Dashboard, profile engine, consent, adherence, audit logs | Platform fee + per billable patient | KES 169–195 per enrolled patient-month at full billing [A] | 1.30–1.50 | Recurring (core) |
| Insurer / employer | Cohort analytics, outcomes-linked programme | PMPM base + performance fee | KES 62.40 base + up to KES 93.60 [A] | 0.48 + 0.72 | Recurring base; contingent performance |
| Retail grocer | Healthy-basket conversion, white-label | 15% of incremental gross profit | About KES 26 per retail-active patient-month [A] | 0.20 | Usage |
| CPG brand | Verification, sponsorship, insights | Per SKU, per accepted swap, per quarter | About KES 13 sponsorship per retail-active patient-month [A] | 0.10 | Usage and one-off |
| Patient | Grades, warnings, swaps | **Free** | KES 0 | 0 | None |

*PMPM = per member per month, here per enrolled insured member.*

### 1.3 Core invariants (contract terms and code assertions)

| ID | Invariant | Test that proves it |
| --- | --- | --- |
| **I1** | Clinical eligibility is decided before commercial ranking | No ineligible SKU can appear, whatever its bid |
| **I2** | No diagnosis or biomarker leaves the clinical zone; only semantic limits (for example, sodium ≤ 1,500 mg/day) travel in the token | Token, retail, billing and analytics payloads pass a schema deny-list |
| **I3** | Money never alters a clinical grade | Grading service has no input from billing or campaign tables |
| **I4** | No adverse underwriting, individual pricing, claims denial or credit use | Contract covenant, access control, audit right, termination |
| **I5** | Each consent can be revoked independently without losing clinical care; patient access stays free | Revocation test per consent; no patient paywall |

## 2. Ecosystem and value exchange

### 2.1 Value-flow map

```
PATIENT (pays KES 0)
  ├─ consents + purchase behaviour ───────────► PLATFORM
  ◄─ grades, warnings, safer swaps ──────────── (token applied on-device)
HOSPITAL / CLINIC
  ├─ prescription, review, SaaS fee ──────────► PLATFORM
  ◄─ adherence, variance, safety events, logs
INSURER / EMPLOYER
  ├─ PMPM base + verified performance fee ────► PLATFORM
  ◄─ anonymised cohort results (T4)
RETAIL GROCER + CPG
  ├─ catalogue, price, stock; usage fees ─────► PLATFORM
  ◄─ aggregates only (T5, k ≥ 20)
```

### 2.2 What each stakeholder buys

| Stakeholder | Pain today | Delivered | KPI they pay for |
| --- | --- | --- | --- |
| Patient | Dietary advice stops at the shop door | Grades, warnings, affordable swaps | Healthier basket, less effort |
| Hospital | Follow-up between visits is invisible | Prescription-to-basket loop, contact logs | Enrolment, retention, review minutes |
| Insurer / employer | Chronic cost with no signal between visits | Risk cohorts, independent evaluation | Claims per member-month, admissions |
| Retailer | Thin margins, little differentiation | Conversion, loyalty, white-label | Incremental gross profit, retention |
| CPG | Hard to reach health-motivated shoppers credibly | Labelled placement among eligible items | Cost per accepted substitution |

### 2.3 Privacy tiers and access

Tiers are restated in Kenyan terms: **T0** identified clinical data; **T1** pseudonymous operational data (still personal data); **T3** anonymised record-level data with re-identification testing; **T4** anonymised data with a documented independent re-identification risk assessment; **T5** aggregates with cells under 20 suppressed.

Legend: ● full · ◐ conditional on consent, contract or aggregation · ○ none.

| Data element | Patient | Hospital | Insurer | Retailer | CPG | Platform ops |
| --- | --- | --- | --- | --- | --- | --- |
| Identity and contact | ● | ● | ◐ own members | ◐ own customers, never linked to clinical | ○ | ○ vault under dual control |
| Diagnoses, labs, vitals | ● | ● | ◐ claims already held | ○ | ○ | ○ enclave only |
| Dietary token limits | ● | ● | ○ | ○ used on-device | ○ | ◐ token service |
| Item-level basket | ● | ◐ own patients, telemetry consent | ○ | ● own orders | ○ | ◐ T1 |
| Adherence scores | ● | ● | ◐ T4 | ○ | ○ | ◐ |
| Segment membership | ◐ | ● | ◐ T4 | ◐ k ≥ 20 | ○ | ● |
| Category demand | ○ | ○ | ○ | ● | ◐ via retailer, k ≥ 20 | ● |

## 3. Kenyan operating context

| Area | Fact | Model rule |
| --- | --- | --- |
| SHA structure | Primary Health Care, Social Health Insurance, and Emergency, Chronic and Critical Illness funds; 32.3 million registered by August 2026 [R] (K2) | Registration is reach, not a revenue source |
| SHA primary care | Outpatient capitation of KES 900 per person per year [R] (K1) | Too small to carry a per-patient software fee on its own [A] |
| SHA chronic ceiling | Annual limit raised from KES 150,000 to KES 400,000 (Legal Notice 78 of 2026) [R] (K2) | Longer-term policy route, not in the model |
| SHA payment risk | A private hospital association reported about KES 10 billion unsettled in September 2026; SHA later announced a KES 8.7 billion release [R] (K3) | No fee is ever contingent on SHA remittance |
| Remote nutrition tariffs | No tariff paying for remote nutrition monitoring was identified [A] | Revenue is subscription and programme fees, not claim codes |
| Private payers | Private insurers and employer wellness schemes | Lead payer route |
| Facility systems | SHA contracting requires a DHA-certified health information system; the deadline was extended to 30 September 2026 [R] (K5) | Integrate with the hospital's system; do not try to replace it |
| Rails | M-Pesa, Paystack, bank transfer | Section 5.5 |
| Food labelling | The Kenya Nutrient Profile Model (2025) is intended to drive front-of-pack warning labels, still in the policy process [R] (K13) | Show Kenyan nutrient-of-concern flags beside any A–E grade |

### 3.1 Legal and regulatory requirements

| Requirement | What it demands | Cost or exposure | Owner, due |
| --- | --- | --- | --- |
| DHA certification (Health Information Management Procedures Regulations 2025, reg. 36–45) [R] (K4) | Certify before a facility uses the solution. Self-attest, then apply with certificate of incorporation, tax compliance certificate, ODPC registration as controller and processor, DPIA report, cybersecurity assessment, security and backup policies, system manual. Valid 2 years; material changes can trigger a fresh audit | Application KES 20,000. Testing KES 50,000 (mHealth), 100,000 (outpatient-only system), 250,000 (telemedicine), 500,000 (hospital-wide). Student and innovator testing is capped at KES 10,000; ask DHA whether it applies | CTO; prerequisites now |
| DHA breach notice, same regulations, reg. 11 and 44 [R] (K4) | Notify the DHA within **48 hours**; report corrective action within a further 72 hours | Failure to notify is an offence and a ground for revoking certification | DPO; before Day 0 |
| DHA security controls, reg. 12 [R] (K4) | Multi-factor sign-in, role-based access, encryption, tamper-proof audit logs kept at least 20 years, encrypted backups | Storage and engineering cost | CTO; before application |
| Market-research disclosure ban, reg. 24 [R] (K4) | Disclosing personal health data for market research is an offence | Retail and CPG reporting must contain no personal health data; counsel to confirm | Counsel; before any CPG or retail report |
| Data Exchange Component Regulations 2025 [R] (K4) | Rules for exchanging health data through certified solutions | Enforcement can halt operations: the High Court suspended a health-tech firm until it complied (K6) | CTO, counsel |
| ODPC registration [R] (K8) | Mandatory for health processing regardless of size; separate controller and processor roles | KES 4,000 per role for a micro or small entity; renew every 24 months | DPO; before any data |
| DPIA, Data Protection Act s.31 [R] (K7) | Submit 60 days before processing | Pilot date slips if late | DPO; **by 29 January 2027** |
| Breach notice, s.43 [R] (K7) | Controller notifies the Commissioner within 72 hours; processor notifies controller within 48 hours | Administrative fine up to KES 5 million or 1% of turnover, whichever is lower | DPO; runbook before Day 0 |
| Health data location (Digital Health Act 2023) [R] (K9) | Health data stored in Kenya; transfers only on prescribed conditions | Clinical zone, backups and logs in Kenya | CTO; before DPIA |
| ODPC cross-border guidance, 8 September 2026 [R, carried from v1.0] (K10) | Safeguards and limits on onward use | Review every foreign sub-processor | DPO |
| Tax [R] (K11) | eTIMS invoices; 16% VAT (registration mandatory from KES 5 million turnover); resident management or professional fees carry 5% withholding | Customers may withhold; tax adviser to classify SaaS fees | CFO; before first invoice |
| Decision-support classification [A] | Counsel to confirm whether the Pharmacy and Poisons Board or another body treats it as a regulated device | Possible added approval | Counsel; before Day 0 |
| "Nutri-Score" name and logo [R] (K14) | Registered collective trademark of Santé publique France, used under its conditions | Rename or secure a written right of use before commercial sale | CEO; before price book release |

## 4. Customer segments, packaging and pricing

### 4.1 Hospital, clinic and group SaaS

| | Clinic | Hospital | Group / enterprise |
| --- | --- | --- | --- |
| Target | One private or faith-based clinic site | Multi-department hospital | Hospital group or multi-site network |
| Platform fee per month [A] | KES 19,500 | KES 97,500 | KES 325,000 |
| Per billable patient — **Price Book A** (carried from v1.0) [A] | KES 130 | KES 130 | KES 104 |
| Per billable patient — **Price Book B** (test candidate) [A] | KES 280 | KES 280 | KES 260 |
| Design size | Up to 300 billable | Up to 1,500 | 1,500 to 5,000+ |
| Includes | Dashboard, token, consent, adherence | Plus role-based access, programme reports, contact logs, system export | Plus single sign-on, custom audit export, multi-site analytics |

**Effective price per enrolled patient-month at design size [A]**

| Tier (enrolled) | Book A, full billing | Book A, at 70% floor | Book B, at 70% floor |
| --- | --- | --- | --- |
| Clinic (300) | KES 195 | KES 156 | KES 261 |
| Hospital (1,500) | KES 195 | KES 156 | KES 261 |
| Group (5,000) | KES 169 | KES 138 | KES 247 |

**Overflow rule (removes the price cliff at patient 301) [A].** A single-site clinic pays KES 260 (Book A) or KES 410 (Book B) per billable patient above 300. It moves to the Hospital tier at 900 billable patients, where both invoices are equal. Without this rule, a Book A invoice at full billing would jump from KES 58,500 to KES 136,630 on one extra patient.

**Watch item.** A Hospital-tier account with only 250 enrolled pays about KES 481 per enrolled patient at the floor [A]. Test a ramp discount in sales conversations.

### 4.2 Active-patient billing rules

| Term | Definition [A] |
| --- | --- |
| Enrolled, $E_t$ | Consented, token issued, not withdrawn, discharged or deceased |
| Active, $A_t$ | At least one grade view or clinician review in the calendar month |
| Floor, $\phi$ | 70% |
| First 90 days of the paid account | Bill on enrolled |
| After Day 90 | Bill the greater of active and floor |

$$B_t=\begin{cases}E_t & \text{days } 1\text{–}90\\ \max\left(A_t,\ \lceil \phi E_t\rceil\right) & \text{after day } 90\end{cases}$$

$$\text{Invoice value}_t = F + p \times B_t$$

**Advance billing with true-up** (after Day 90), where $E^{s}_t$ is enrolment at the invoice snapshot:

$$I^{adv}_t = F + p\,\lceil \phi E^{s}_t\rceil$$

$$T_t = p\left(B_t - \lceil \phi E^{s}_t\rceil\right)$$

- A positive $T_t$ is billed in arrears; a negative one becomes a credit note.
- Invoices show counts only, never patient identifiers or conditions (I2).
- Terms: 12 months, price fixed for the term, invoiced in advance, never contingent on SHA or insurer payment.

### 4.3 Kenyan hospital value case

There is no per-code reimbursement, so the case rests on a nutrition-care programme, patient retention and stronger insurer negotiations.

$$\text{Net}_{month} = E\,s\,f + \frac{E\,\ell\,m}{3} - K\,w - \text{Invoice}$$

$$s^{*} = \frac{K\,w + \text{Invoice} - E\,\ell\,m/3}{E\,f}$$

Inputs [A]: $E$ = 1,200 enrolled; $s$ = share paying for the programme; $f$ = monthly programme fee; $\ell$ = 10% retained who would otherwise lapse; $m$ = KES 4,000 contribution per quarterly visit; $K$ = extra nutrition staff; $w$ = KES 120,000 loaded monthly cost; Book A invoice KES 206,700.

| Programme fee | Break-even paying share, 5 extra staff | Break-even paying share, 2 extra staff |
| --- | --- | --- |
| KES 1,000 | 54% | 24% |
| KES 1,500 | 36% | 16% |

- v1.0 proposed keeping the platform fee under 20% of programme revenue. At this size that needs 86% paying at KES 1,000, or 57% at KES 1,500 [A].
- The programme fee pays for clinical services. The tool is never a paid line item: a patient who declines the programme keeps free grades and warnings (I5).
- Staff contact logs are entered by authenticated staff. Patient app activity is never recorded as clinician time.

### 4.4 Insurers and employer schemes

$$S = \frac{\lambda \times C \times \rho}{12} \qquad P = \theta \times S$$

$S$ = gross savings per member-month; $\lambda$ = acute events per member-year; $C$ = cost per event; $\rho$ = relative reduction caused by the programme; $\theta$ = 35% platform capture [A]; $P$ = target price.

| Component | Mechanic | Planning value [A] |
| --- | --- | --- |
| Base PMPM | 40% of target, monthly per enrolled insured member | KES 62.40 |
| Performance fee | 60% of target, only on savings verified against a matched or delayed-start control | Up to KES 93.60 PMPM |
| Risk corridor | Verified savings below 50% of target: no performance fee and 20% of base credited back | Reserve 20% of base until tested |
| Evaluation | Independent actuary or academic team | Cost split 50/50 |
| Employer wellness variant | Base PMPM per enrolled employee, no performance fee | KES 62.40 |
| Covenant | I4; breach ends the contract and triggers data destruction | — |

**Does the KES 156 target hold?** The reduction needed is:

$$\rho^{*} = \frac{12P}{\theta\,\lambda\,C}$$

| $\lambda$ (events per member-year) | $C$ = KES 150,000 | $C$ = KES 300,000 | $C$ = KES 600,000 |
| --- | --- | --- | --- |
| 0.08 | 44.6% | 22.3% | 11.1% |
| 0.12 | 29.7% | 14.9% | 7.4% |
| 0.16 | 22.3% | 11.1% | 5.6% |

*All cells [A].* A food-choice tool is unlikely to justify the target in a low-cost population. Obtain 24 months of anonymised claims and estimate $\lambda$ and $C$ before quoting. Start with one private insurer or employer.

**Insurer-funded vouchers** are not in the model. Two KES 200 redemptions a month cost KES 400, over 2.5 times the KES 156 platform price [A]. If offered, settle them through a neutral code so the retailer learns neither the insurer nor the condition.

### 4.5 Retail grocers

**Healthy-basket revenue share**

$$\Delta GP = \sum_i (m^{new}_i - m^{old}_i)\,q_i + \Delta basket \times \bar{m} - \text{incentives}$$

$$R_{retail} = 0.15 \times \max(\Delta GP,\ 0)$$

- Measured against a holdout group who see no prompts.
- Planning case [A]: 3 orders × KES 3,900 × 1.5% incremental gross profit = KES 175.50; platform share **KES 26.33** per retail-active patient-month.
- Only 40% of enrolled patients are assumed to be retail-active [A]. v1.0 assumed all of them.

**White-label licence:** the greater of a minimum annual guarantee ($G$) and revenue share, as an extension or embedded SDK:

$$R_{wl,month} = \max\left(\frac{G}{12},\ R_{retail}\right)$$

Set $G$ to at least recover that retailer's annual integration and support cost. $G$ is zero in the model.

**Ledger states:** pilot = shadow (computed, not invoiced, not recognised); from Day 91 = payable prospectively only.

### 4.6 CPG manufacturers

| Tier | Mechanic | Planning price [A] | Guardrail | In model? |
| --- | --- | --- | --- | --- |
| Verification | Independent review of a SKU's nutrition data | KES 3,500 per SKU (new, untested) | Same fee whatever the result; reviewers walled off from sales | No |
| Sponsorship | Labelled boost among eligible alternatives | KES 6.50–19.50 per accepted swap; plan KES 10 | One sponsored item in three at most; clinical veto; capped prepaid budget | Yes |
| Insights | Category conversion and elasticity | KES 50,000 per category per quarter (new, untested) | k ≥ 20; no person-level data; counsel opinion on reg. 24 first | No |

Retail and CPG revenue starts only when substitution suggestions are live and tested.

### 4.7 Not sold

- Patient subscriptions or devices.
- Anonymised data licences to pharmaceutical companies (deferred; conflicts with I2, I4 and patient trust).
- Government grants are non-dilutive funding, never unit-economics revenue.

## 5. Bottom-up financial model

### 5.1 Drivers (base case)

Month 1 is April 2027; Month 24 is March 2029. All values [A].

| Driver | Value |
| --- | --- |
| Pilot account | 2 clinic sites; 90 then 175 enrolled; +30 a month from Month 4 to 600 |
| Clinic accounts | 10, one every second month from Month 5; start 80, +34 a month to 250 |
| Hospital accounts | 4, in Months 6, 10, 15, 20; start 250, +95 a month to 1,200 |
| Group accounts | 2, in Months 10 and 18; start 800, +300 a month to 4,000 |
| Logo churn | One clinic lost in Month 17 |
| Active share | 60% of enrolled, so the 70% floor binds |
| Insurer-covered share | 0% Months 1–6; 15% Months 7–12; 30% from Month 13 |
| Performance fee | Excluded |
| Retail-active share | 40%, from Month 4 |
| Accepted sponsored swaps | 1.3 per retail-active patient-month at KES 10 |
| Price book | A |

### 5.2 Formulas

$$MRR_t = \sum_{accounts}(F + pB_t) + N^{covered}_t \times 62.40$$

$$MRR_t^{end} = MRR_t^{beg} + New_t + Expansion_t - Contraction_t - Churn_t \qquad ARR_t = 12 \times MRR_t^{end}$$

$$Revenue_t = SaaS_t + 0.8\,Ins_t + Usage_t + Perf^{verified}_t + Pilot_t - Credit_t$$

$$COGS_t = 60\,E_t + Fixed^{COGS}_t + Evaluation_t + 0.005\,Revenue_t$$

- MRR excludes usage revenue, pilot fees, performance fees and one-off work.
- The pilot fee credit is spread over Months 4–15.

### 5.3 Monthly MRR / ARR waterfall (base case)

MRR in KES thousands; ARR in KES millions. Rounding may cause 0.1 differences. All [A].

| Month | Accounts | Enrolled | Billable | Beginning | New | Expansion | Contraction | Churned | Ending MRR | ARR |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 · Apr 27 | 1 | 90 | 90 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.00 |
| 2 · May 27 | 1 | 175 | 175 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.00 |
| 3 · Jun 27 | 1 | 175 | 175 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 | 0.00 |
| 4 · Jul 27 | 1 | 205 | 144 | 0.0 | 57.7 | 0.0 | 0.0 | 0.0 | 57.7 | 0.69 |
| 5 · Aug 27 | 2 | 315 | 245 | 57.7 | 29.9 | 2.7 | 0.0 | 0.0 | 90.3 | 1.08 |
| 6 · Sep 27 | 3 | 629 | 550 | 90.3 | 130.0 | 7.2 | 0.0 | 0.0 | 227.5 | 2.73 |
| 7 · Oct 27 | 4 | 868 | 780 | 227.5 | 38.0 | 19.5 | 0.0 | 0.0 | 285.0 | 3.42 |
| 8 · Nov 27 | 4 | 1,061 | 910 | 285.0 | 0.0 | 25.7 | 7.0 | 0.0 | 303.7 | 3.64 |
| 9 · Dec 27 | 5 | 1,334 | 1,004 | 303.7 | 29.9 | 25.2 | 20.8 | 0.0 | 338.0 | 4.06 |
| 10 · Jan 28 | 7 | 2,611 | 2,178 | 338.0 | 538.2 | 35.1 | 7.0 | 0.0 | 904.3 | 10.85 |
| 11 · Feb 28 | 8 | 3,279 | 2,799 | 904.3 | 29.9 | 68.8 | 0.0 | 0.0 | 1,003.0 | 12.04 |
| 12 · Mar 28 | 8 | 3,901 | 3,318 | 1,003.0 | 0.0 | 72.5 | 7.0 | 0.0 | 1,068.5 | 12.82 |
| 13 · Apr 28 | 9 | 4,569 | 3,269 | 1,068.5 | 29.9 | 111.5 | 73.8 | 0.0 | 1,136.1 | 13.63 |
| 14 · May 28 | 9 | 5,191 | 3,669 | 1,136.1 | 0.0 | 65.2 | 7.0 | 0.0 | 1,194.2 | 14.33 |
| 15 · Jun 28 | 11 | 6,109 | 4,422 | 1,194.2 | 159.9 | 66.7 | 0.0 | 0.0 | 1,420.9 | 17.05 |
| 16 · Jul 28 | 11 | 6,826 | 4,917 | 1,420.9 | 0.0 | 79.3 | 7.0 | 0.0 | 1,493.2 | 17.92 |
| 17 · Aug 28 | 11 | 7,244 | 5,273 | 1,493.2 | 29.9 | 61.0 | 0.0 | 42.2 | 1,541.8 | 18.50 |
| 18 · Sep 28 | 12 | 8,641 | 6,324 | 1,541.8 | 408.2 | 81.1 | 27.8 | 0.0 | 2,003.3 | 24.04 |
| 19 · Oct 28 | 13 | 9,579 | 7,105 | 2,003.3 | 29.9 | 95.4 | 0.0 | 0.0 | 2,128.7 | 25.54 |
| 20 · Nov 28 | 14 | 10,721 | 8,035 | 2,128.7 | 130.0 | 103.5 | 7.0 | 0.0 | 2,355.2 | 28.26 |
| 21 · Dec 28 | 15 | 11,559 | 8,264 | 2,355.2 | 29.9 | 89.9 | 53.0 | 0.0 | 2,422.0 | 29.06 |
| 22 · Jan 29 | 15 | 12,151 | 8,673 | 2,422.0 | 0.0 | 65.8 | 7.0 | 0.0 | 2,480.8 | 29.77 |
| 23 · Feb 29 | 16 | 12,789 | 9,022 | 2,480.8 | 29.9 | 62.3 | 20.8 | 0.0 | 2,552.1 | 30.63 |
| 24 · Mar 29 | 16 | 13,381 | 9,402 | 2,552.1 | 0.0 | 62.0 | 7.0 | 0.0 | 2,607.1 | 31.29 |

*Contraction is mainly accounts moving from enrolled to floor billing after Day 90.*

### 5.4 Usage and substitution schedule

| Month | Enrolled | Retail-active (40%) | Accepted sponsored swaps | Retail share (KES) | CPG sponsorship (KES) |
| --- | --- | --- | --- | --- | --- |
| 4 · Jul 27 | 205 | 82 | 107 | 2,159 | 1,066 |
| 6 · Sep 27 | 629 | 252 | 327 | 6,623 | 3,271 |
| 9 · Dec 27 | 1,334 | 534 | 694 | 14,047 | 6,937 |
| 12 · Mar 28 | 3,901 | 1,560 | 2,029 | 41,078 | 20,285 |
| 18 · Sep 28 | 8,641 | 3,456 | 4,493 | 90,990 | 44,933 |
| 24 · Mar 29 | 13,381 | 5,352 | 6,958 | 140,902 | 69,581 |

*All [A]. Usage is billed monthly in arrears from measured events and reconciled to the retailer's holdout report.*

### 5.5 Billing, recognition and collection

| Stream | Contracted | Billed | Recognised (IFRS basis; accountant to confirm) | Collected |
| --- | --- | --- | --- | --- |
| SaaS platform and patient fees | Order form signed | Advance, with true-up | Ratably as service is delivered; advance cash is a contract liability | On receipt; plan 30 days |
| Pilot fee (50% of list) | Pilot agreement | Monthly | As delivered; credit reduces year-one billing | Cash early, credited later |
| Insurer base PMPM | Pilot schedule or contract | Monthly | 80% until corridor test; 20% held as refund liability | Plan 60 days |
| Insurer performance fee | Contract | After evaluator sign-off | Only when a significant reversal is highly unlikely | After invoice |
| Retail share | Retailer schedule | Monthly after holdout report | Shadow: none. Payable: as measured | Plan 45 days |
| CPG sponsorship | Rider | Prepaid budget | As accepted swaps occur | In advance |
| SHA | Not a platform revenue stream | — | — | Affects hospital liquidity only |

**Payment rails**

| Rail | Use | Cost or limit |
| --- | --- | --- |
| Direct M-Pesa (Buy Goods or PayBill) | Clinic invoices | KES 250,000 per transaction [R]. Buy Goods: free to KES 500, then 0.55% capped at KES 200 [R] (K16). PayBill tariff per agreement |
| Paystack | Cards and hosted checkout | M-Pesa 1.5%, local card 2.9%, international card 3.8% [R] (K17); processing fees carry 16% VAT from July 2026 [R] (K11) |
| Bank transfer | Invoices above M-Pesa limits, insurers, groups | Bank tariff [A] |

Worked example [A]: a 300-patient Book A clinic at the floor is invoiced KES 46,800 + VAT = KES 54,288. Paystack M-Pesa would cost about KES 944 including VAT; a Buy Goods till, KES 200. A group invoice of KES 616,200 + VAT must go by bank.

$$Cash = Net \times 1.16 - WHT - Fees \qquad WHT = 0.05 \times Net \text{ (only if withheld)}$$

VAT collected is a liability, not revenue. Withholding is a tax credit to be claimed against certificates.

### 5.6 Quarterly profit and loss, with cash proxy (base case)

KES millions, all [A]. The cash column is cumulative EBITDA. It excludes collection lag, VAT timing, withholding, capital spend and income tax.

| Period | Revenue | COGS | Gross profit | OpEx | EBITDA | Cumulative |
| --- | --- | --- | --- | --- | --- | --- |
| Pre-launch, Dec 2026–Mar 2027 | 0.00 | — | — | 8.08 (incl. one-off) | −8.08 | −8.08 |
| Apr–Jun 2027 (pilot) | 0.09 | 2.13 | −2.04 | 5.25 | −7.29 | −15.37 |
| Jul–Sep 2027 | 0.37 | 1.42 | −1.05 | 5.25 | −6.30 | −21.67 |
| Oct–Dec 2027 | 0.95 | 2.34 | −1.39 | 7.80 | −9.19 | −30.85 |
| Jan–Mar 2028 | 3.09 | 2.74 | 0.35 | 7.80 | −7.45 | −38.31 |
| Apr–Jun 2028 | 3.92 | 3.11 | 0.81 | 7.80 | −6.99 | −45.29 |
| Jul–Sep 2028 | 5.31 | 3.53 | 1.78 | 7.80 | −6.02 | −51.31 |
| Oct–Dec 2028 | 7.29 | 4.09 | 3.20 | 7.80 | −4.60 | −55.91 |
| Jan–Mar 2029 | 8.10 | 4.48 | 3.62 | 7.80 | −4.18 | −60.09 |

### 5.7 Scenarios

| Scenario | Definition [A] |
| --- | --- |
| Conservative | Book A; post-pilot accounts slip 3 months; no insurer, retail or CPG revenue |
| Base | Section 5.1 |
| Reprice | Base volumes with Book B. **Assumes no lost sales from the higher price**, which is untested |
| Upside | Book A; insurer coverage 25% then 50%; retail-active 70%; performance fee earned from Month 16 |

| KES millions [A] | Conservative | Base | Reprice | Upside |
| --- | --- | --- | --- | --- |
| Enrolled, Month 24 | 11,559 | 13,381 | 13,381 | 13,381 |
| ARR run-rate, Month 24 | 26.5 | 31.3 | 48.5 | 33.3 |
| Revenue, year 1 | 1.5 | 4.5 | 6.3 | 4.7 |
| Revenue, year 2 | 17.2 | 24.6 | 36.6 | 31.3 |
| Gross margin, year 2 | 26% | 38% | 58% | 51% |
| EBITDA, year 1 | −32.3 | −30.2 | −28.4 | −30.0 |
| EBITDA, year 2 | −26.7 | −21.8 | −9.9 | −15.1 |
| EBITDA, Month 24 (monthly) | −1.75 | −1.36 | +0.07 | −0.45 |
| Lowest cumulative position | −67.1 | −60.1 | −46.4 | −53.2 |

**Funding requirement [A].** Base: KES 60.1 million + 15% contingency + about one month of revenue for collection lag ≈ **KES 72 million** (about USD 0.55 million) through March 2029, with the business still loss-making. Reprice: about KES 58 million. Raise in tranches tied to the gates in Section 8.

## 6. Cost structure and unit economics

### 6.1 COGS

| COGS line [A] | Months 1–6 | From Month 7 |
| --- | --- | --- |
| Kenyan hosting (production, recovery, staging) | | KES 150,000 |
| Catalogue curation and verification staff | | KES 240,000 |
| Customer and patient support | | KES 120,000 |
| Clinical safety and dietitian review | | KES 80,000 |
| Monitoring and security tooling | | KES 60,000 |
| **Fixed COGS per month** | **KES 450,000 (lean)** | **KES 650,000** |
| Variable cost per enrolled patient-month (compute, messaging, support) | KES 60 | KES 60 |
| Payment processing | 0.5% of revenue | 0.5% of revenue |
| Independent evaluation, platform share | KES 250,000 (Months 1–3) | KES 62,500 |

### 6.2 OpEx and one-off costs

| OpEx per month [A] | Months 1–6 | From Month 7 |
| --- | --- | --- |
| R&D (engineering, data) | | KES 1,350,000 |
| Sales and marketing | | KES 550,000 |
| G&A (leadership, DPO, legal, accounting, office, insurance) | | KES 700,000 |
| **Total** | **KES 1,750,000 (lean)** | **KES 2,600,000** |

- Nairobi fixed base from Month 7: KES 650,000 + KES 2,600,000 = **KES 3.25 million** a month.
- Pre-launch: KES 1.5 million a month for four months.
- Salaries are meant to include statutory employer costs; confirm with a payroll adviser.

| One-off before Day 0 | KES |
| --- | --- |
| DHA application and testing (highest fee band) [R fee, A band] | 520,000 |
| ODPC registration, two roles [R] | 8,000 |
| DPIA, contracts, legal [A] | 600,000 |
| Penetration test [A] | 400,000 |
| Catalogue verification sprint [A] | 450,000 |
| Incorporation and brand legal review [A] | 100,000 |
| **Total** | **2,078,000** |

### 6.3 Metric definitions and targets

$$GM = \frac{Revenue - COGS}{Revenue} \qquad Payback = \frac{CAC}{\text{monthly gross profit}}$$

$$LTV = 12 \times GP_{month} \times \min\left(\frac{1}{\text{annual churn}},\ 5\right) \qquad NRR = \frac{ARR_{open} + Exp - Contr - Churn}{ARR_{open}}$$

| Metric | Target [A] |
| --- | --- |
| Gross margin | ≥ 50% |
| CAC payback | ≤ 18 months |
| LTV:CAC | ≥ 3 |
| Net revenue retention | ≥ 115% |
| Annual logo churn | ≤ 12% |

CAC includes sales, solution engineering, legal and pilot subsidy: clinic KES 780,000, hospital KES 1.5 million, group KES 3.0 million [A]. These total KES 19.8 million for the 16 post-pilot accounts, more than the sales line alone, so part sits in R&D and G&A time. Track it by account.

### 6.4 Account-level unit economics

All [A]. Cost to serve is KES 130 per enrolled patient-month (KES 60 variable plus KES 70 allocated fixed COGS, which assumes about 9,300 enrolled). "Blended" adds KES 30.71 per enrolled patient-month of insurer, retail and CPG revenue. LTV is undiscounted.

| Book / account | View | Monthly revenue (KES) | GM | Payback (months) | LTV:CAC, 5-year | LTV:CAC, 3-year |
| --- | --- | --- | --- | --- | --- | --- |
| A · Clinic, 300 | SaaS only | 46,800 | 17% | 100 | 0.6 | 0.4 |
| A · Clinic, 300 | Blended | 56,012 | 30% | 46 | 1.3 | 0.8 |
| A · Hospital, 1,200 | SaaS only | 206,700 | 25% | 30 | 2.0 | 1.2 |
| A · Hospital, 1,200 | Blended | 243,547 | 36% | 17 | 3.5 | 2.1 |
| A · Group, 4,000 | SaaS only | 616,200 | 16% | 31 | 1.9 | 1.2 |
| A · Group, 4,000 | Blended | 739,024 | 30% | 14 | 4.4 | 2.6 |
| B · Clinic, 300 | SaaS only | 78,300 | 50% | 20 | 3.0 | 1.8 |
| B · Clinic, 300 | Blended | 87,512 | 55% | 16 | 3.7 | 2.2 |
| B · Hospital, 1,200 | SaaS only | 332,700 | 53% | 9 | 7.1 | 4.2 |
| B · Hospital, 1,200 | Blended | 369,547 | 58% | 7 | 8.5 | 5.1 |
| B · Group, 4,000 | SaaS only | 1,053,000 | 51% | 6 | 10.7 | 6.4 |
| B · Group, 4,000 | Blended | 1,175,824 | 56% | 5 | 13.1 | 7.9 |

*"Blended" revenue assumes 30% insurer coverage net of the 20% reserve, plus usage revenue, so it is broader than the MRR definition in Section 5.2.*

**NRR and churn.** Accounts live at Month 12 show 131% NRR to Month 24 under Book A (141% under Book B) [A]. Most of that is enrolment ramp inside new accounts, so report mature-account NRR separately. One lost clinic is within the churn target.

### 6.5 Break-even and sensitivity

$$N^{*} = \frac{\text{Monthly fixed cost}}{r - v}$$

$r$ = revenue per enrolled patient-month at the Month 24 account mix; $v$ = KES 60 plus 0.5% of $r$; fixed cost = KES 3.25 million plus KES 62,500 evaluation where an insurer is present. All [A].

| Case | $r$ (KES) | Contribution (KES) | Break-even enrolled |
| --- | --- | --- | --- |
| **Base, Book A** | 206.8 | 145.8 | **22,700** |
| All prices +20% | 248.2 | 186.9 | 17,700 |
| All prices −20% | 165.5 | 104.6 | 31,700 |
| Costs +20% | 206.8 | 133.8 | 29,700 |
| Prices −20% and costs +20% | 165.5 | 92.6 | 42,900 |
| No third-party revenue | 176.1 | 115.2 | 28,200 |
| Insurer coverage 0% | 191.8 | 130.9 | 25,300 |
| Insurer coverage 50% | 216.8 | 155.7 | 21,300 |
| No retail or CPG | 191.1 | 130.1 | 25,500 |
| Retail-active 100% | 230.4 | 169.3 | 19,600 |
| Active share 90% | 230.0 | 168.9 | 19,600 |
| **Book B** | 314.3 | 252.7 | **13,100** |
| Book B, no third-party revenue | 283.6 | 222.2 | 14,600 |

**What this means**

- Price per billable patient is the strongest single lever tested.
- Third-party revenue helps but does not rescue a thin SaaS price.
- Book B raises hospital cost, which makes the Section 4.3 case harder. The pilot must test willingness to pay before either book is final.
- The patient stays free in every case.

## 7. Product, data and billing architecture

### 7.1 Pricing-to-platform map

| Commercial rule | Platform control | Record kept |
| --- | --- | --- |
| Tiers and overflow | Server-side entitlements and versioned price book | `tenant`, `subscription`, `price_version` |
| Enrolled and active billing | Monthly count-only metering job | `enrolment_snapshot`, `billable_summary` |
| 90-day switch and 70% floor | Billing engine with unit tests at days 90 and 91 | `invoice`, `credit_note` |
| Usage and substitution | Event stream: offered, accepted, sponsored, ranking version | `substitution_event` (T1) |
| Shadow versus payable | Ledger state that cannot be changed retroactively | `retail_ledger` |
| Per-tenant COGS | Tag compute, messaging, support time by tenant | `tenant_cost` |
| Consent | Separate clinical-care, retail-telemetry and payer-sharing consents | Append-only `consent_receipt` |
| Collections | Idempotent webhooks, server-set amount and currency, provider re-query | `payment`, `reconciliation` |

$$TenantGM_t = \frac{Revenue_{tenant} - (60E + AllocatedFixed + SupportTime + Fees)}{Revenue_{tenant}}$$

Here $60E$ is the variable cost; do not also book metered support time inside it.

### 7.2 Two-stage ranking (I1 and I3 in code)

**Stage 1, eligibility.** A candidate passes only if it meets every hard limit in the token and its record is VERIFIED or higher.

**Stage 2, ranking.** Score eligible items:

$$S(a) = w_c\,ClinicalGain(a) + w_p\,PriceParity(a) + w_t\,TasteAffinity(a)$$

A sponsor boost may apply only when the item's **clinical** gain is within 3% of the best eligible item:

$$ClinicalGain(a) \ge 0.97 \times \max_{e \in Eligible} ClinicalGain(e)$$

v1.0 applied the 3% margin to the composite score, which let price and taste decide whether a clinically weaker item could be boosted. Define gain on a non-negative scale, log both stages and label every sponsored item.

**Coverage dependency.** Moving records from UNVERIFIED to ESTIMATED improves grade display but adds **no** swap candidates. The pilot sprint must take priority SKUs to VERIFIED.

### 7.3 Readiness gaps to close before Day 0

Status is from reviews between September and November 2026; re-check against the current build.

| Gap | Required state |
| --- | --- |
| No substitution-ranking code in the shipped build | Built, tested, logged |
| Naivas and Carrefour badge and cart detection failing; Quickmart the working benchmark | Pilot retailer passes end-to-end tests |
| Scoring gaps (fibre cap, sweetener penalty) and no accuracy test suite | Exact match on the 20-product reference set |
| M-Pesa functions pointed at the sandbox; payment amount taken from the client; unauthenticated debug endpoint | Production switch, server-side pricing, endpoint removed |
| Earlier patient Premium paywall | Confirm fully removed (I5) |
| Backend hosting | Clinical zone on a Kenyan provider before any real data |
| DHA security controls and 48-hour breach runbook | Evidenced in the self-attestation report |

## 8. Go-to-market, pilot and governance

### 8.1 Beachhead sequence

| Wave | Window [A] | Goal | Exit criterion [A] |
| --- | --- | --- | --- |
| 0. Readiness | Dec 2026–Mar 2027 | Legal, product and catalogue gates | Gate 0 passed |
| 1. Pilot | Apr–Jun 2027 | One private or faith-based hospital, one payer or employer, one retailer | Gate 3 passed |
| 2. Replicate | Months 4–12 | Private and faith-based clinics, first hospital and group, first paid insurer | 3+ paying accounts and 1,300 enrolled by Month 9; 3,900 by Month 12 |
| 3. Scale | Months 13–24 | Multi-clinic groups, second retailer and insurer, embedded SDK | 5,000 enrolled by Month 15; 13,000 by Month 24 |

v1.0 expected 5,000 enrolled by Month 9. The account ramp above does not support that.

**Beachhead profile:** private or faith-based facility, diabetes and hypertension clinic, 300–1,500 chronic patients who already order groceries online, and a named clinical lead.

### 8.2 90-day pilot

| Party | Commitment | Pilot fee [A] |
| --- | --- | --- |
| Hospital (2 clinics) | Clinical lead, dietitian, about 4 clinician hours a week, 150–200 patients | 50% of list, credited against year one if signed within 30 days of readout |
| Insurer or employer | Anonymised claims baseline; 50% of evaluator | No platform fee |
| Retailer | Integration contact, catalogue feed, holdout | Shadow ledger |
| CPG (0–2, from Day 45) | Labelled, capped sponsorship | Capped, not counted in model |
| Independent evaluator | Protocol and final report | Shared cost |
| Safety and ethics board | Clinician, patient representative, data-protection expert; weekly | Platform-funded |

**Timeline**

| Date [A] | Action |
| --- | --- |
| Now–31 Dec 2026 | Incorporate; obtain tax compliance certificate; hosting decision; partner letters of intent |
| By 15 Jan 2027 | ODPC registration (controller and processor), then notify DHA within 7 days; commission cybersecurity assessment |
| By 29 Jan 2027 | DPIA submitted to ODPC; term sheets |
| By 12 Feb 2027 | DHA self-attestation and certification application |
| By 31 Mar 2027 | **Gate 0:** certification confirmed, contracts signed, readiness table closed, priority-SKU coverage ≥ 80% |
| 1 Apr (Day 0) | Arm A consent and onboarding |
| 1 May (Day 30) | Gate 1 |
| 16 May (Day 45) | Arm B onboarding; sponsorship if Gate 1 passed |
| 31 May (Day 60) | Interim analysis, Gate 2 |
| 30 Jun (Day 90) | Data lock, readout, Gate 3 |

**1 April is the best case.** The regulations give no guaranteed time from application to certificate. If certification is not confirmed, Day 0 moves; plan 1 July 2027 as the fallback. Each three-month slip adds about KES 4.5 million of pre-launch cost [A]. Do not run a "soft pilot" with real patient data.

**Pilot economics [A]**

| Item (90 days) | KES |
| --- | --- |
| Pilot fees billed | 87,100 |
| Variable patient cost | (26,400) |
| Evaluator, platform share | (750,000) |
| Direct pilot contribution | **(689,300)** |
| Whole-business EBITDA, Months 1–3, including team | (7.29 million) |

The retail shadow ledger would be only about KES 1,840 a month at 175 patients. The pilot buys evidence, not revenue.

**Study design.** Paired completers needed at 5% significance and 80% power:

$$n = \left(\frac{(1.96+0.84)\times SD}{\Delta}\right)^2$$

Systolic pressure (SD 12 mmHg, change 4) needs about 71; HbA1c (SD 1.0, change 0.3) about 88 [A]. With 30% attrition, enrol 102 with hypertension and 126 with diabetes; allowing overlap, 150–200. Arm B starts at Day 45 as a concurrent control. Biometrics are exploratory; publish no clinical-effect claim from this pilot. Obtain institutional ethics review and a NACOSTI research licence where counsel advises.

### 8.3 Shared KPIs

| # | KPI | Target [A] | Type | Owner |
| --- | --- | --- | --- | --- |
| 1 | Invited patients who consent and install | ≥ 40% | Confirmatory | Platform |
| 2 | Enrolled with a graded session each week | ≥ 50% | Confirmatory | Platform |
| 3 | Viewed SKUs with a displayable grade | ≥ 80% | Confirmatory | Platform |
| 4 | Accepted ÷ offered swaps | ≥ 20% | Confirmatory | Platform, retailer |
| 5 | Basket Healthiness Index change | ≥ +8 points | Confirmatory | Platform |
| 6 | Median adherence by week 8; share at 70 or above | ≥ 70; ≥ 50% | Confirmatory | Platform, hospital |
| 7 | Clinician review minutes per patient-month | ≤ 10 | Confirmatory | Hospital |
| 8 | Retail effect versus holdout | Order value within ±5%; margin neutral or better | Confirmatory | Retailer |
| 9 | Unresolved safety events; false-block rate | 0; ≤ 1% | Confirmatory | Safety board |
| 10 | Privacy incidents; data-subject requests on time | 0; 100% | Confirmatory | DPO |
| 11 | Systolic pressure change | ≤ −4 mmHg | Exploratory | Hospital |
| 12 | HbA1c change | ≤ −0.3 points | Exploratory | Hospital |
| 13 | Active at Day 90 | ≥ 60% | Confirmatory | Platform |
| 14 | Hospital accepts a priced year-one quote | Signed or declined with reason | Commercial | VP BD |
| 15 | Measured cost to serve per enrolled patient | Reported monthly | Commercial | CFO |

KPI 13 at 60% is below the 70% billing floor, so explain the floor openly in the order form.

### 8.4 Gates and conversion

| Gate | Pass condition | If missed |
| --- | --- | --- |
| 0. Readiness (31 Mar) | Section 8.2 timeline row | Move Day 0 |
| 1. Data and safety (Day 30) | KPI 3, 9, 10; consent and revocation audit | Pause onboarding; re-test within 14 days; no CPG |
| 2. Engagement (Day 60) | KPI 1, 2, 4 at 80% of target or better | Redesign; extend up to 30 days free |
| 3. Conversion (Day 90) | KPI 3, 7, 8, 9, 10 all met, plus three of 1, 2, 4, 5, 6, 13 | Exit on 14 days' notice; return or destroy data in 30 days |

**On a Gate 3 pass:** hospital moves to list price from Day 91 on a 12-month term; insurer moves to base plus performance once leading indicators are independently confirmed; retail ledger becomes payable prospectively with any agreed guarantee; CPG renews quarterly. No unpaid exclusivity.

### 8.5 Contract stack (signed before data flows)

| # | Document | Key terms |
| --- | --- | --- |
| 1 | Master pilot agreement | Scope, liability cap, change in law, IP, publication, exit, Kenyan governing law |
| 2 | Hospital order form and data processing agreement | Hospital as controller, platform as processor; Kenya hosting; breach clocks; sub-processors; billing floor; SHA independence |
| 3 | Insurer or employer schedule | Anonymised data; evaluation protocol; I4; payer-sharing consent for any member-level use |
| 4 | Retailer schedule | Catalogue feed; holdout; shadow ledger; no loyalty-ID joins; page-change notice |
| 5 | CPG rider | After Gate 1; I1 and I3; labelling; veto; budget cap |
| 6 | Governance and data-sharing charter | Invariants, escalation, evaluator rights, safety board |
| 7 | Exit and data return schedule | 30 days; destruction certificate; audit-log export |
| 8 | Tax and invoicing annex | eTIMS, VAT, withholding certificates, payment rail |

## 9. Risk register

| # | Risk | Mitigation | Owner |
| --- | --- | --- | --- |
| R1 | Sponsorship distorts advice | I1, I3; walled catalogue team; quarterly ranking audit | CEO, clinical lead |
| R2 | DHA certification delayed, refused or revoked | Complete prerequisites early; confirm fee band; change-control for releases; no care use without it | CTO |
| R3 | SHA, ODPC, DHA, tax or labelling rules change | Named rule watcher; quarterly refresh; change-in-law clause. The High Court faulted a 2% charge in the 2025 data-exchange fee schedule in November 2026 (K18) | Counsel |
| R4 | Retailer dependency and page-scraping breakage | Signed agreement; SDK path; adapter canaries; terms review | CTO |
| R5 | Too few VERIFIED products | Verification sprint; coverage gate | Lead data scientist |
| R6 | Health data leaves Kenya | Kenyan hosting; sub-processor review | DPO |
| R7 | Hospital cash stress from SHA delays | Advance billing; credit limits; diversify payers | CFO |
| R8 | Benefits do not appear | Independent evaluation; no unsupported claims | Evaluator |
| R9 | False block or missed constraint | Fail open at low confidence; block only on VERIFIED data; show "not assessed" clearly | Clinical lead |
| R10 | Consent fatigue or distrust | Plain-language receipts; one-tap revocation | Product |
| R11 | Classified as a regulated medical device | Counsel opinion before Day 0 | Counsel |
| R12 | Trademark challenge over "Nutri-Score" | Rename or obtain right of use | CEO |
| R13 | Mandatory warning labels reduce value of an A–E grade | Lead with prescription-aware limits; show Kenyan flags | Product |
| R14 | Substitution feature late | Remove retail and CPG revenue from plan until live | CTO |
| R15 | Price too low to fund the business | Test Book B; track cost to serve | CEO, CFO |
| R16 | Funding runs out before break-even | Tranches by gate; hold hiring if gates slip | CFO |
| R17 | Retail or CPG reporting treated as health data disclosed for market research | Non-personal aggregates only; k ≥ 20; counsel opinion first | DPO, counsel |

## 10. Leadership decisions

| # | Decision | Owner | By [A] |
| --- | --- | --- | --- |
| 1 | Which price book the pilot quotes and tests | CEO, CFO | 15 Jan 2027 |
| 2 | Approve I1–I5 as binding on sales, product and engineering | CEO, clinical lead | Before first term sheet |
| 3 | Confirm the 90-day rule, 70% floor and overflow rule | CFO | Before price book release |
| 4 | Start the certification chain: ODPC registration, DPIA, cybersecurity assessment, self-attestation | CTO, DPO | This month |
| 5 | Choose Kenyan hosting | CTO | Early January 2027 |
| 6 | Fund catalogue verification to VERIFIED | CFO | 15 Jan 2027 |
| 7 | Incorporate (required for the DHA application); set up eTIMS | CEO | December 2026 |
| 8 | Resolve product name and trademark | CEO | Before price book release |
| 9 | Appoint evaluator and safety board | Clinical lead | Before Day 0 |
| 10 | Secure the first funding tranche | CEO | Before partner commitments |

## Appendix A. Sources

Accessed 9 December 2026 unless noted.

- **K1** Rio Times, [Healthcare in Kenya: what SHA covers](https://www.riotimesonline.com/healthcare-kenya-expats-2026/); Ministry of Health, [SHA tariffs 2026 impact statement](https://health.go.ke/sites/default/files/2026-04/RIA%20-SHA%20Tariffs%202026%205TH%20FEB%202026%20(1).pdf).
- **K2** Streamline, [SHA in 2026](https://streamlinefeed.co.ke/news/sha-in-2026-what-kenyas-health-reform-claims-show) (cites Legal Notice 78 of 2026).
- **K3** People Daily, [SHA releases KSh 8.7 billion](https://peopledaily.digital/news/sha-releases-ksh8-7b-payments-to-over-8k-healthcare-facilities-amid-complaints-over-delayed-reimbursements).
- **K4** DHA, [Health Information Management Procedures Regulations 2025, Legal Notice 76](https://dha.go.ke/uploads/The_Digital_Health_Health_Information_Management_Procedures_Regulations_2025_d3437d6834.pdf) (full text read); [Data Exchange Component Regulations 2025](https://admin.dha.go.ke/uploads/The_Digital_Health_Data_Exchange_Component_Regulations_2025_9d6f2c2e5f.pdf).
- **K5** allAfrica, [SHA extends digital health deadline](https://allafrica.com/stories/202609010210.html).
- **K6** The Standard, [Court blocks Rology operations](https://www.standardmedia.co.ke/crime-and-justice/article/2001550172/court-blocks-rology-operations-over-health-data-compliance-failures).
- **K7** ODPC, [Data Protection Act 2019](https://www.odpc.go.ke/wp-content/uploads/2024/02/TheDataProtectionAct__No24of2019.pdf); Multilaw, [Kenya guide](https://www.multilaw.com/Multilaw/Multilaw/Data_Protection_Laws_Guide/DataProtection_Guide_Kenya.aspx) (60-day DPIA point); General Regulations 2021.
- **K8** ODPC, [Registration guidance note](https://www.odpc.go.ke/wp-content/uploads/2024/02/ODPC-Guidance-Note-on-Registration-of-Data-Controllers-and-Data-Processors.pdf). Penalty cap from [Senterail summary](https://senterail.com/compliance/kenya/data-protection-for-saccos).
- **K9** Carnegie Endowment, [Kenya health data and localisation](https://carnegieendowment.org/research/2026/03/kenya-data-protection-america-first-global-health-strategy).
- **K10** Covington, insideprivacy.com, 16 September 2026 (carried from v1.0, not re-checked).
- **K11** EY, [Finance Act 2026](https://www.ey.com/en_gl/technical/tax-alerts/kenya-enacts-finance-act-2026); Chambers, [Corporate Tax 2026: Kenya](https://practiceguides.chambers.com/practice-guides/corporate-tax-2026/kenya).
- **K12** [CBK indicative rate, 4 December 2026](https://kenyacalculators.co.ke/exchange-rates/) (secondary listing).
- **K13** Ministry of Health, [Kenya Nutrient Profile Model 2025](https://health.go.ke/sites/default/files/Kenya%20Nutrient%20Profile%20Model%20(KNPM)%202025_0.pdf); People Daily, [proposed warning labels](https://peopledaily.digital/business/black-warning-labels-on-food-what-kenyas-proposed-new-system-means-for-shoppers).
- **K14** Santé publique France, [Nutri-Score](https://www.santepubliquefrance.fr/en/nutri-score) and conditions of use.
- **K15** Ecofin, [Kenyan grocery market shares](https://www.ecofinagency.com/news/1610-59817-kenya-no-2-grocer-quickmart-s-125-store-plan-sharpens-three-way-battle-with-naivas-and-carrefour).
- **K16** tech-ish, [M-PESA tariff changes, August 2026](https://tech-ish.com/2026/08/01/mpesa-pochi-buy-goods-tariff-cuts-2026/); Money.ke, [limits](https://money.ke/new-mpesa-charges/).
- **K17** Paystack, [Kenya pricing](https://paystack.com/ke/pricing).
- **K18** Streamline, [High Court ruling on 2% health data fee](https://streamlinefeed.co.ke/news/kenya-high-court-rules-2-health-data-fee-unconstitutional).
- **Internal** NutriScore Checkout Tool deck, September 2026; NUT-04 code reviews, September–November 2026; Blueprint v1.0.

## Appendix B. What changed from v1.0

| Change | Effect |
| --- | --- |
| Foreign reimbursement, privacy regime and reference calibration removed | One Kenyan price book and ledger |
| Billing floor applied to revenue | Post-Day-90 hospital revenue falls from KES 195 to KES 156 |
| Performance fee removed from base revenue | Only contracted base PMPM counts |
| Retail-active share introduced | Retail revenue no longer assumes every patient shops online |
| Cost base split into variable, fixed COGS and OpEx | With the three changes above, break-even moves from about 17,900 to 22,700 enrolled |
| Ranking margin applied to clinical gain | Closes a gap in I1 |
| DHA certification, DPIA lead time, trademark and labelling added | Pilot moves to April 2027 at the earliest |

| v1.0 section | v2.0 section |
| --- | --- |
| 0–1 Reading guide, summary | 0–1 |
| 2 Value architecture, invariants | 1.3, 2 |
| 3 Market applicability | 3 |
| 4 Monetization | 4 |
| 5 Unit economics | 5–6 |
| 6 Go-to-market and pilot | 8 |
| 7 Risk register | 9 |
| 8 Roadmap and decisions | 8.1, 10 |
| Addendum (sketch reconciliation) | 4.7, Appendix B |

The companion Clinical Data Pipeline, Analytics Engine & Compliance Architecture Strategy still needs the same Kenya-only revision, including its privacy-tier definitions.
