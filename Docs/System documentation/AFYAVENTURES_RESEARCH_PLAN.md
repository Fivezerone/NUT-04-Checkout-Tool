# NutriScore Kenya (NUT-04) — Research Plan & Validation Protocol
**AfyaVentures Health Innovation Residency — Research Synthesis Module**  
**Document Type:** Formal Fieldwork Research Plan, Secondary Desk Research Protocol & Data Collection Instruments  
**Author:** Alex Kibet (NutriScore Kenya Venture Team)  
**Date:** 21 November 2026  
**Status:** Ready for Facilitator Review (Gate A Clearance)

---

## 1. Research Plan & Objectives

### 1.1 Context & Strategic Pivot
Based on feedback from the Idea Vetting Panel, NutriScore Kenya has executed a critical architectural and product pivot:
* **Primary Shopper Interface:** Shifted from a desktop-only browser extension to a **Standalone Native Android App** (featuring on-device CameraX/ML Kit barcode scanning, offline-first Room database, and multi-retailer omni-search). The Chrome Extension is retained exclusively as a secondary companion for desktop e-commerce.
* **Retailer Independence:** Eliminated reliance on proprietary supermarket APIs by utilizing on-device barcode scanning, crowdsourced/open catalog ingestion, and local algorithmic scoring.
* **Refined Framing:** Positioned around resolving the everyday *translation gap* between complex clinical dietary limits (e.g., daily sodium or added sugar thresholds) and difficult-to-interpret packaged food labels on Kenyan supermarket shelves.
* **Target Audience:** Broadly accessible to urban Kenyan grocery shoppers (parents, fitness enthusiasts), but strictly optimized for individuals managing nutrition-related Non-Communicable Diseases (NCDs)—specifically Hypertension, Type 2 Diabetes, and Chronic Kidney Disease (CKD)—and their family caregivers.

### 1.2 Core Research Objectives & Research Questions

| Objective | Focus Area | Specific Research Questions to Answer |
| :--- | :--- | :--- |
| **Objective 1 (Adoption & Form Factor)** | Validate user willingness and physical workflow feasibility of using an in-store Android barcode scanner versus a desktop browser extension. | **RQ 1.1:** What physical, social, or technical friction points do Kenyan shoppers encounter when scanning barcodes using a smartphone camera in physical supermarket aisles (e.g., QuickMart, Carrefour, Naivas)?<br>**RQ 1.2:** In what grocery purchasing contexts (in-store physical aisle vs. online e-commerce website) do shoppers experience the greatest cognitive burden when evaluating nutritional content? |
| **Objective 2 (Clinical Translation & DPT Comprehension)** | Evaluate whether color-coded Nutri-Score grades (A–E) combined with clinician-issued Dietary Profile Tokens (DPT) enable accurate, low-effort food selection for NCD patients. | **RQ 2.1:** How accurately and quickly can patients/caregivers identify non-compliant products using 5-color Nutri-Score grades and clinical warning chips compared to reading standard mandatory nutrition tables?<br>**RQ 2.2:** How do clinical dietitians perceive the safety, utility, and workflow integration of issuing dimensionless numerical nutritional guardrails (DPT) without entering medical diagnoses? |
| **Objective 3 (Value Differentiation & Willingness to Adopt)** | Determine the divergence in perceived utility, engagement frequency, and adoption drivers between clinical NCD cohorts and general health-conscious shoppers. | **RQ 3.1:** Does the clinical urgency of an NCD diagnosis significantly increase daily app retention and willingness to scan compared to general wellness or fitness motivations?<br>**RQ 3.2:** What minimum local product catalog coverage ($\%$) is required before users abandon scanning due to "Product Not Found" errors? |
| **Objective 4 (Retailer Independence & Catalog Viability)** | Assess the viability of crowdsourced and open-access Kenyan packaged food data in delivering accurate product identification without official retailer API partnerships. | **RQ 4.1:** What proportion of top-selling packaged pantry staples in Nairobi metropolitan supermarkets possess standard GS1 EAN-13 barcodes that scan reliably under ambient store lighting?<br>**RQ 4.2:** What incentives or UI mechanisms motivate Kenyan shoppers to contribute photos of missing product nutrition panels? |

---

## 2. Desk Research Search-and-Review Protocol

### 2.1 Secondary Research Strategy
Secondary desk research grounds the venture in Kenyan epidemiological reality, statutory food labeling regulations, and empirical benchmarking of existing global and regional nutritional apps.

### 2.2 Search Protocol Matrix

| Search Focus | Authoritative Sources & Databases | Specific Search Terms / Scope | What to Verify (Extraction Criteria) |
| :--- | :--- | :--- | :--- |
| **Kenyan NCD Prevalence & Dietary Risk Factors** | • Ministry of Health (MOH) Kenya<br>• Kenya National Bureau of Statistics (KNBS)<br>• WHO STEPwise Approach to NCD Surveillance (STEPS Kenya Report) | `"hypertension prevalence Kenya"`, `"type 2 diabetes urban Nairobi"`, `"dietary sodium intake Kenyan adults"`, `"salt consumption patterns urban Kenya"` | • Adult prevalence rates in Nairobi and Kiambu metropolitan areas.<br>• Mean daily sodium and sugar consumption vs. WHO recommendations.<br>• Percentage of NCD patients reporting dietary non-adherence due to labeling confusion. |
| **Statutory Food Labeling Standards in Kenya** | • Kenya Bureau of Standards (KEBS)<br>• East African Community Gazette<br>• Food, Drugs and Chemical Substances Act (Cap 254) | `KS EAS 38:2014` (Labelling of prepackaged foods), `KS EAS 803:2014` (Nutrition labelling), `"front of pack nutrition labeling Kenya"` | • Mandatory vs. voluntary nutritional disclosure items on Kenyan packaged foods.<br>• Formatting requirements (per 100g vs. per serving).<br>• Legal constraints around front-of-pack health and nutritional claims. |
| **Nutri-Score FSA-NPS 2023 Validation** | • PubMed / Europe PMC<br>• French Public Health Agency (Santé Publique France)<br>• WHO Europe Nutrition Reports | `"FSA-NPS 2023 algorithm update"`, `"Nutri-Score validity non-communicable disease"`, `"front-of-pack nutrition label consumer choice meta-analysis"` | • Mathematical scoring thresholds for solid foods and beverages under 2023 revision.<br>• Evidence of consumer purchase shifting toward A/B grades in low-to-middle income settings. |
| **Benchmarking Existing Solution: Open Food Facts** | • Open Food Facts Kenya Database<br>• Open Food Facts GitHub / API Documentation | `"Open Food Facts Kenya count"`, `"barcode database coverage East Africa"`, `"Kenyan food products taxonomy"` | • Exact number of Kenyan-origin products currently indexed.<br>• Data completeness of local brands (Brookside, Bidco, Kapa, Unga Ltd, Promasidor).<br>• Latency and offline caching architecture limitations. |
| **Benchmarking Existing Solution: Yuka** | • Yuka Mobile Application<br>• Published Yuka Independent Impact Reports | `"Yuka app international product coverage"`, `"Yuka database African markets"`, `"Yuka algorithmic scoring methodology"` | • Database availability within the Kenyan Google Play Store.<br>• Treatment of additives vs. macro-nutrients.<br>• Absence of personalized clinical condition guardrails (one-size-fits-all model). |
| **Benchmarking Existing Solution: MyFitnessPal** | • Under Armour / MyFitnessPal App<br>• Clinical Nutrition App Usability Literature | `"MyFitnessPal dietary tracking adherence"`, `"barcode scanner Kenyan supermarket"`, `"calorie tracking cognitive load"` | • User attrition rates over 30 days due to manual logging friction.<br>• Accuracy of user-submitted Kenyan dishes and packaged brands.<br>• Inability to provide instant in-store grocery swap recommendations at shelf edge. |

### 2.3 Synthesis of Existing Alternatives Benchmark

| Dimension | Open Food Facts | Yuka | MyFitnessPal | NutriScore Kenya (NUT-04) |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Interaction** | Barcode scan / Search | Barcode scan | Search / Food log | On-device CameraX barcode scan + Desktop Extension |
| **Kenyan Catalog Density** | Low (< 5,000 SKUs) | Negligible / Blocked | Moderate (User crowdsourced) | Local crowdsourced + retail web scrape fallback |
| **Scoring Algorithm** | Nutri-Score / NOVA | Proprietary (60% NutriScore, 30% Additives, 10% Bio) | Calorie / Macronutrient targets | Official FSA-NPS 2023 Scorer |
| **Clinical Personalization** | None (Static) | None (Static) | Manual nutrient limits | Dynamic DPT (Clinician-issued cryptographic token) |
| **Retailer Integration** | None | None | None | Omni-search across Naivas, Carrefour, QuickMart |
| **Privacy / Identity** | Public account | Cloud profile | Cloud account | Zero-PII, fail-closed offline Room DB |

---

## 3. Semi-Structured Interview Guide (Target: 5+ Participants)

* **Target Participants:** Adult grocery shoppers in Nairobi/Kiambu managing an NCD (Hypertension, T2D, CKD), family caregivers buying groceries for an NCD patient, and general health-conscious shoppers.
* **Duration:** 35–45 minutes.
* **Interviewer Stance:** Neutral, curious, non-evaluative. Never defend the product or lead the participant.

### Part 1: Welcome, Context & Informed Consent (5 mins)
> *"Hello [Participant Name], thank you for taking the time to speak with me today. My name is Alex Kibet, and I am part of a student health innovation team working on a project focused on grocery shopping and dietary management in Kenya.*  
> *Today, I want to learn about how you shop for groceries, how you make decisions about packaged foods, and how you navigate nutrition information. There are no right or wrong answers; we are not testing your nutrition knowledge. We are trying to understand what real shopping looks like.*  
> *Your participation is entirely voluntary. You can skip any question or stop at any time. We will not record your name or personal identifiers, and any notes taken will remain completely confidential. With your permission, I would like to record the audio of this session purely for note-taking purposes. Do I have your consent to proceed and start the recording?"*

### Part 2: Warm-Up & Current Grocery Routines (8 mins)
1. **Shopping Environment:** Walk me through your typical grocery shopping routine over the past two weeks. Where do you usually buy packaged groceries (e.g., supermarket, local duka, open-air market, or online)?
   * *Probe:* Which specific supermarket chains do you visit most frequently (e.g., Naivas, Carrefour, QuickMart)?
   * *Probe:* Do you ever purchase groceries through supermarket websites or mobile delivery apps? If so, how does that experience compare to walking down the aisles?
2. **Household Dietary Context:** When you shop for packaged items like cooking oil, flour, milk, snacks, or seasonings, who are you shopping for?
   * *Probe:* Does anyone in your household follow specific dietary guidelines, medical advice, or personal health restrictions? If comfortable sharing, what are those guidelines?

### Part 3: Label Reading Reality & Cognitive Friction (10 mins)
3. **Current Shelf Behavior:** When you pick up a packaged food product you haven’t bought before, what parts of the package do you look at before putting it in your basket?
   * *Probe:* How often do you turn the product around to look at the nutrition facts table on the back?
   * *Probe:* What specific information, if any, are you searching for on that panel?
4. **Comprehension & Translation Friction:** Think back to a recent time you tried to evaluate if a product was safe or healthy for your household. What happened?
   * *Probe:* How easy or difficult was it to understand whether the sodium, sugar, or fat content met your needs?
   * *Probe:* How long did you spend inspecting that package while standing in the aisle?
   * *Probe:* If you couldn’t tell whether it was healthy, what did you do (e.g., bought it anyway, put it back, searched online, asked someone)?

### Part 4: Solution Testing — Mobile Barcode Scanning & Visual Scoring (12 mins)
*(Hand participant a demo smartphone showing the NutriScore Android prototype or show visual concept cards illustrating: 1) Scanning a packaged maize flour/seasoning barcode; 2) A screen displaying Nutri-Score Grade "B" in light green; 3) A screen displaying Nutri-Score Grade "D" in orange with a "High Sodium" warning chip and a suggested alternative product).*

5. **Scan & First Impression:** Look at this screen showing a scanned product. Walk me through what you see here.
   * *Probe:* What does the colored letter grade mean to you in your own words?
   * *Probe:* What parts of this screen stand out first? What parts, if any, are confusing or unclear?
6. **In-Store Usability Feasibility:** Imagine you are doing your weekly shopping at a busy supermarket on a Saturday afternoon.
   * *Probe:* In what situations would you take your phone out of your pocket or bag to scan a product barcode at the shelf?
   * *Probe:* What would make you decide *not* to scan a product while shopping in the store?
   * *Probe:* How would you feel if you scanned an item and the app displayed "Product Not in Database"? What would you do next?
7. **Alternative Product Swap Concept:** On this screen, the product has an orange grade 'D' with a warning chip for sodium, and shows a different brand below with a green grade 'B'.
   * *Probe:* How would you react to seeing this suggestion while shopping?
   * *Probe:* What factors would influence whether you actually put the first item back and picked up the suggested alternative?

### Part 5: Clinical Dietary Guardrails (DPT) Concept (5 mins)
*(For participants managing an NCD or caregivers; skip to Part 6 for general wellness shoppers).*
8. **Clinician Instruction Alignment:** Suppose your doctor or clinical dietitian could provide a digital card or QR code that sets customized limits (like a strict sodium ceiling) inside this app, without putting your medical illness name on the screen.
   * *Probe:* How does that compare to the way you currently receive and remember dietary advice from your healthcare provider?
   * *Probe:* What concerns, if any, would you have about connecting a clinical recommendation to a mobile grocery app?

### Part 6: Wrap-Up & Neutral Debrief (5 mins)
9. **Form Factor Comparison:** If you had access to both a smartphone app you can use in physical supermarket aisles and a computer browser tool that works while shopping on supermarket websites, which one would fit your life better, and why?
10. **Closing Thoughts:** We have covered a lot of ground today. Is there anything about how you choose packaged foods or manage your diet that we haven't talked about?
> *"Thank you very much for your time and honest insights. Your feedback will directly shape how this tool is developed."*

---

## 4. Quantitative & Qualitative Survey Instrument (Target: 20–30 Responses)

### 4.1 Survey Purpose & Distribution Plan
* **Administration:** Self-administered digital survey (Google Forms / KoboToolbox) optimized for mobile completion.
* **Target Sample:** 20–30 urban Kenyan adults (Nairobi, Kiambu, Machakos) who are primary or secondary household grocery shoppers.
* **Filter Quota:** Minimum 12 respondents living with or caring for someone with an NCD; minimum 8 general health/wellness shoppers.

### 4.2 Questionnaire Structure

#### Section 1: Demographics & Household Profile
**Q1. Where do you do the majority of your household packaged grocery shopping? (Select up to 2)**
- [ ] Physical supermarket chain (e.g., Naivas, QuickMart, Carrefour, Chandarana)
- [ ] Local neighborhood mini-mart / Duka
- [ ] Supermarket e-commerce website / mobile delivery app (e.g., Carrefour App, Glovo, Jumia Food)
- [ ] Wholesale market / open-air market
- [ ] Other: [Text box]

**Q2. Are you, or someone you regularly purchase groceries for, currently managing any health condition that requires dietary restrictions?**
- ( ) Yes, I am managing a condition myself
- ( ) Yes, I am a family caregiver shopping for someone managing a condition
- ( ) No, but I actively monitor nutrition for general wellness / fitness / family health *(Skip to Q4)*
- ( ) No, I do not actively track nutritional content *(Skip to Q4)*

**Q3. [Conditional: If Yes to Q2] Which dietary restrictions do you or your household member actively manage? (Select all that apply)**
- [ ] Sodium / salt restriction (e.g., for Hypertension / Blood Pressure)
- [ ] Sugar / carbohydrate limits (e.g., for Diabetes / Blood Sugar control)
- [ ] Potassium or Phosphorus limits (e.g., for Chronic Kidney Disease)
- [ ] Low cholesterol / saturated fat limits (e.g., for Heart Disease)
- [ ] Specific food allergies / gluten intolerance
- [ ] Other: [Text box]

---

#### Section 2: Current Label Reading Behavior & Friction
**Q4. When purchasing a packaged food product for the first time, how often do you read the Nutrition Facts table on the back/side of the package?**
- ( ) Always (100% of the time)
- ( ) Often (About 75% of the time)
- ( ) Sometimes (About 50% of the time)
- ( ) Rarely (About 25% of the time)
- ( ) Never (0% of the time)

**Q5. To what extent do you agree or disagree with the following statements?**  
*(Scale: 1 = Strongly Disagree, 2 = Disagree, 3 = Neutral, 4 = Agree, 5 = Strongly Agree)*
* *Statement 5.1:* "Nutrition labels on Kenyan supermarket packages are easy to understand quickly while shopping."
* *Statement 5.2:* "I know the exact daily limit of sodium (salt) or sugar recommended for my health."
* *Statement 5.3:* "I have bought a packaged food item that I later realized was unhealthy or unsuitable for my dietary needs."
* *Statement 5.4:* "I find it stressful or time-consuming to calculate serving sizes on nutrition labels."

---

#### Section 3: Concept Testing — Mobile App vs. Desktop Tool
**Q6. Imagine a free smartphone app that allows you to scan the barcode of any packaged food item in a supermarket aisle and instantly shows a color-coded grade (from Green A to Red E) based on its nutritional quality.**  
**How likely would you be to use this in a supermarket aisle?**
- ( ) Extremely likely
- ( ) Somewhat likely
- ( ) Neither likely nor unlikely
- ( ) Somewhat unlikely
- ( ) Extremely unlikely

**Q7. What is the single biggest challenge that might stop you from using a barcode scanning app while shopping inside a supermarket?**
- ( ) Slow internet / poor cellular network inside supermarket buildings
- ( ) It takes too much time / slows down my shopping trip
- ( ) Feeling uncomfortable or self-conscious holding my phone up in store aisles
- ( ) Battery drain / storage space on my phone
- ( ) Concern that the app will not recognize local Kenyan brands
- ( ) Other: [Text box]

**Q8. If an app alerted you that a product you scanned was high in salt or sugar and showed an alternative brand on the same shelf with a healthier grade, what would you most likely do?**
- ( ) Put the item back and look for the recommended alternative
- ( ) Compare both items myself before deciding
- ( ) Ignore the suggestion and buy my original item anyway
- ( ) It depends entirely on the price difference between the two items
- ( ) Other: [Text box]

---

#### Section 4: Clinical Dietary Tokens & Desktop Extension
**Q9. If your healthcare provider (doctor or clinical dietitian) could give you a private digital profile that personalizes the app's alerts to your clinical limits without storing your medical records, how comfortable would you be using it?**
- ( ) Completely comfortable
- ( ) Somewhat comfortable
- ( ) Neutral
- ( ) Somewhat uncomfortable
- ( ) Completely uncomfortable / Not applicable to me

**Q10. How often do you buy groceries on a computer or laptop (using a web browser) compared to in physical stores?**
- ( ) Exclusively in physical stores (never online)
- ( ) Mostly in physical stores, rarely online
- ( ) About equal mix of physical stores and online
- ( ) Mostly online, rarely in physical stores
- ( ) Exclusively online

**Q11. [Open-Ended] What is one packaged food product in Kenya that you find most difficult to evaluate for healthiness? Why?**
*[Long answer text box]*

**Q12. [Open-Ended] What feature would make a nutritional shopping tool most valuable to you and your family?**
*[Long answer text box]*

---

## 5. Recruitment, Sampling, Consent & Ethics Plan

### 5.1 Sampling Framework & Targets

```mermaid
flowchart TD
    subgraph TargetPopulation["Target Sample Size: Total N = 25 - 38"]
        direction TB
        subgraph Qual["Qualitative In-Depth Interviews (N = 5 - 8)"]
            Q1["Cohort A: NCD Patients (N = 2 - 3)"]
            Q2["Cohort B: Family Caregivers (N = 2 - 3)"]
            Q3["Cohort C: General Shoppers / Fitness (N = 1 - 2)"]
            Q4["Key Informant: Clinical Dietitian (N = 1)"]
        end
        subgraph Quant["Quantitative Survey Responses (N = 20 - 30)"]
            S1["NCD Patients & Caregivers (N = 12 - 18)"]
            S2["General Health-Conscious Shoppers (N = 8 - 12)"]
        end
    end
```

### 5.2 Recruitment Channels & Non-Coercive Outreach
1. **Clinical & Community Healthcare Touchpoints:**
   * Partner with outpatient nutrition counseling desks at university-affiliated clinics (AMIU, JKUAT Health Services, KMTC clinic partners).
   * Distribute physical flyers with QR codes and short neutral text: *"Participate in a study on grocery shopping and dietary management in Nairobi. Completely voluntary and anonymous."*
2. **Community & Caregiver Groups:**
   * Reach out via neighborhood resident associations and community wellness groups in Nairobi metropolitan areas (e.g., Kilimani, Westlands, Juja/Thika Corridor, Ruaka).
3. **Supermarket Exit Intercepts (Pilot Testing):**
   * Non-obstructive recruitment outside retail supermarket hubs (e.g., QuickMart Roysambu, Naivas Westlands) targeting shoppers who have just purchased packaged food items.
4. **Non-Coercion Safeguards:**
   * No monetary inducements that could induce undue influence. A modest airtime token (KES 200 / ~$1.50) is provided strictly to compensate interviewees for mobile data/time spent during virtual sessions.

### 5.3 Participant Screening Protocol

```mermaid
flowchart TD
    Start["Potential Participant Identified"] --> Sc1{"Age >= 18?"}
    Sc1 -- No --> Exclude["Exclude (Must be Adult)"]
    Sc1 -- Yes --> Sc2{"Buys Packaged Groceries in Nairobi/Kiambu Metro?"}
    Sc2 -- No --> Exclude
    Sc2 -- Yes --> Sc3{"Select Group"}
    Sc3 -- "Managing NCD / Caregiver" --> CohortA["Enroll in Cohort A (NCD / Caregiver)"]
    Sc3 -- "General Shopper" --> CohortB["Enroll in Cohort B (General Consumer)"]
    CohortA --> Consent["Administer Written / Digital Informed Consent"]
    CohortB --> Consent
```

### 5.4 Informed Consent, Data Protection & KDPA 2019 Compliance
* **Statutory Compliance:** Adheres strictly to the **Kenya Data Protection Act, 2019 (KDPA)** and institutional research integrity guidelines.
* **Zero Medical PII Collection:**
  * Surveys and interview notes will **never** record patient names, clinic numbers (`PAT-XXXX`), national ID numbers, telephone numbers, or hospital facility names.
  * Participants are assigned synthetic, non-traceable research codes (e.g., `INT-01`, `SURV-14`).
  * Medical condition questions are strictly grouped into broad categories (e.g., "hypertension / sodium management") without recording diagnosis dates, medication names, or clinical severity.
* **Voluntary Participation & Right to Withdraw:**
  * Participants are explicitly informed that participation is 100% voluntary. They may decline to answer any question or terminate the session at any moment without penalty or loss of any clinical care benefits.
* **Secure Storage & 90-Day Purge:**
  * All audio recordings and digital transcripts are stored in an encrypted, access-restricted drive container.
  * Audio recordings will be permanently scrubbed and deleted within 30 days of transcript anonymization.
  * All de-identified research datasets will be archived for 90 days following project evaluation and then purged, adhering to the project's data retention mandate.

---

## 6. Workplan & 8-Week Realistic Timeline

### 6.1 Phase Breakdown & Key Milestones

| Week | Phase & Operational Activity | Key Milestone & Deliverable | Gate / Approval |
| :---: | :--- | :--- | :---: |
| **Week 1** | **Facilitator Review & Governance:**<br>• Submit Research Plan & Instruments on AfyaVentures portal.<br>• Complete institutional ethics checklist and participant information sheets.<br>• Finalize digital survey instrument on KoboToolbox / Google Forms. | • Research Plan submitted on portal.<br>• Survey link verified active.<br>• Consent documentation ready. | **Gate A Clearance** |
| **Week 2** | **Pilot Testing & Instrument Calibration:**<br>• Conduct 1 pilot interview with an NCD caregiver.<br>• Collect 3–5 pilot survey responses to verify question clarity and skip logic.<br>• Document confusion points and calibrate question wording in Pilot Revision Log. | • Pilot-Test Revision Log completed (min. 3 rows).<br>• Final interview script and survey locked. | **Fieldwork Clearance** |
| **Week 3** | **Primary Fieldwork Kickoff (Interviews & Surveys):**<br>• Launch survey distribution across community and student networks.<br>• Conduct In-Depth Interviews 1 & 2 (NCD patients).<br>• Monitor survey completion rates daily; balance quotas. | • 2 qualitative interviews completed.<br>• 10 survey responses collected. | Progress Check 1 |
| **Week 4** | **Fieldwork Execution & Retail Store Observation:**<br>• Conduct In-Depth Interviews 3 & 4 (Caregiver & General Shopper).<br>• Conduct 1 Key Informant Interview with a practicing clinical dietitian.<br>• Perform physical supermarket aisle walk-through to test barcode scan speeds under ambient retail lighting. | • 5 interviews completed (Meeting minimum quota).<br>• 20 survey responses collected. | Progress Check 2 |
| **Week 5** | **Data Collection Closure & Transcription:**<br>• Close public survey instrument at $N \ge 25$ responses.<br>• Anonymize and clean qualitative interview transcripts.<br>• Code open-ended survey responses and perform outlier cleaning. | • Fieldwork dataset locked.<br>• Clean transcript repository compiled. | Data Lock |
| **Week 6** | **Qualitative Coding & Quantitative Synthesis:**<br>• Perform thematic analysis on interview transcripts (grouping by friction, trust, form factor preference).<br>• Tabulate quantitative survey metrics (Likert means, percentage willingness to scan).<br>• Benchmark findings against initial riskiest assumptions. | • Thematic synthesis matrix completed.<br>• Descriptive statistical summary generated. | Synthesis Review |
| **Week 7** | **Technical Requirements Calibration:**<br>• Update Android MVP product specifications based on verified shopper behavior.<br>• Refine CameraX scanner tolerances and offline catalog caching strategy.<br>• Align Dietary Profile Token (DPT) UI with dietitian feedback. | • Android MVP Spec updated in `MOBILE_ARCHITECTURE_PLAN.md`.<br>• CAD clinical workflow refined. | Architecture Update |
| **Week 8** | **Final Synthesis Report & Stakeholder Presentation:**<br>• Compile comprehensive Research Synthesis Report.<br>• Prepare slide presentation for AfyaVentures residency evaluation panel.<br>• Present findings to faculty, clinical mentors, and peer ventures. | • Final Research Report submitted.<br>• Residency Presentation delivered. | **Gate B Closure** |

---

## 7. AfyaVentures Journal Prompts (Direct Copy-Paste Ready)

### 7.1 Critical Assumptions (For Step 1: Assumptions Journal)

#### Assumption 1 (Adoption & Form Factor)
* **Status:** `Untested`
* **Core Assumption:** Urban Kenyan supermarket shoppers managing NCDs are willing to actively scan product barcodes in physical supermarket aisles using an Android smartphone app if the result provides an immediate color-coded grade and healthier product swap.
* **Falsification Metric (Disconfirming Evidence):** More than 50% of interviewed shoppers state they would feel too self-conscious or rushed to take out their phone in an aisle, OR they prioritize shopping speed over checking nutritional grades at the shelf edge.
* **Decision Rule:** If confirmed false, pivot primary consumer interaction from active scanning to post-checkout receipt OCR scanning or pre-shopping digital shopping list generation.

#### Assumption 2 (Retailer Independence & Catalog Viability)
* **Status:** `Untested`
* **Core Assumption:** An offline-first local database of the top 500 common Kenyan packaged food products (sourced via open databases and crowdsourcing) is sufficient to deliver a $>80\%$ barcode hit rate for staple grocery shoppers without requiring proprietary supermarket API integrations.
* **Falsification Metric (Disconfirming Evidence):** In-store audit reveals that more than 30% of top-selling packaged foods in Nairobi supermarkets (Naivas, QuickMart, Carrefour) lack standard GS1 barcodes or fail to match indexed catalog SKUs.
* **Decision Rule:** If confirmed false, prioritize automated web-scraping pipelines and direct manufacturer data ingestion partnerships before consumer release.

#### Assumption 3 (Clinical Value & DPT Comprehension)
* **Status:** `Untested`
* **Core Assumption:** Clinical dietitians and NCD patients prefer a dimensionless, numerical threshold profile (Dietary Profile Token) that flags nutrients like sodium and sugar without displaying medical condition diagnoses on the user's phone.
* **Falsification Metric (Disconfirming Evidence):** Dietitians state they do not trust automated mathematical nutrient scoring without seeing full clinical records, OR patients express confusion over numerical nutrient limits and demand explicit disease labels.
* **Decision Rule:** If confirmed false, modify the CAD interface to support clinician-approved explanatory notes alongside numerical thresholds.

#### Assumption 4 (Market Differentiation: NCD Urgency vs. General Wellness)
* **Status:** `Untested`
* **Core Assumption:** Individuals living with or caring for someone with an NCD exhibit significantly higher willingness to adopt an in-store scanning tool and act on product swap suggestions than general fitness or wellness shoppers.
* **Falsification Metric (Disconfirming Evidence):** Survey data shows no statistically meaningful difference in willingness to scan or pay attention to nutritional grades between NCD households and general grocery shoppers ($p > 0.05$).
* **Decision Rule:** If confirmed false, reposition product marketing and feature development around general family wellness and weight management rather than exclusively clinical NCD care.

---

### 7.2 Target Participants & User Profiles (For Step 2: Users Journal)

#### Persona A: The Clinical NCD Household Caregiver
* **Archetype Name:** Mama Brian (Primary Household Food Gatekeeper & Caregiver)
* **Demographics:** Age 42, resident of Kiambu County (commutes to Nairobi CBD for work). Manages household of 4, including her 68-year-old mother living with Hypertension and early-stage Chronic Kidney Disease (CKD).
* **Daily Reality & Context:** Shops for groceries at QuickMart and Naivas on Saturday afternoons. Under severe time pressure. Experiences high anxiety regarding food choices because her mother's doctor gave strict instructions: *"Reduce salt and avoid processed foods."*
* **Core Pain Point:** The supermarket shelves are filled with packaged items labeled *"Healthy"*, *"Natural"*, or *"Low Fat"*, but the actual sodium and potassium levels are printed in micro-font per 30g serving, making it impossible to calculate compliance in a busy store aisle.
* **What Done Looks Like:** Pulls out her Android phone, scans a package of seasoning cubes or flour, instantly sees a red 'E' grade with an alert *"Exceeds Sodium Limit for Caregiver Profile"*, and clicks a button to see a green 'A' certified low-sodium alternative available on the same shelf.

#### Persona B: The Young Urban Professional with Pre-Diabetes
* **Archetype Name:** Kevin (Tech-Savvy Urban Professional)
* **Demographics:** Age 29, resident of Nairobi (Kilimani). Recently diagnosed with pre-diabetes and elevated blood pressure during a corporate wellness checkup.
* **Daily Reality & Context:** Purchases groceries through a mix of Carrefour supermarkets and online delivery apps (Carrefour Online, Glovo). Values convenience, speed, and fitness, but has zero formal nutrition training.
* **Core Pain Point:** Struggles to identify hidden sugars and refined carbohydrates in breakfast cereals, yogurts, packaged snacks, and pre-made sauces. Frustrated by nutrition tracking apps that require manual weight entry and food diary logging.
* **What Done Looks Like:** Uses the NutriScore Android app to scan snacks while waiting in the checkout queue, and uses the Chrome Extension while shopping on the Carrefour Kenya website to automatically sort products by Nutri-Score grade.

#### Persona C: The Outpatient Clinical Dietitian
* **Archetype Name:** Dr. Faith (Consultant Dietitian & Nutritionist)
* **Demographics:** Practicing clinical dietitian in an outpatient hospital clinic in Nairobi. Manages 15–20 hypertensive and diabetic patients per day.
* **Daily Reality & Context:** Spends 10–15 minutes per consultation explaining dietary restrictions. Hands patients printed paper diet sheets that patients frequently lose, forget, or fail to apply when shopping.
* **Core Pain Point:** Has zero visibility into what patients actually purchase at the supermarket between clinic appointments. Worried about patient privacy and unwilling to enter sensitive medical data into third-party commercial apps.
* **What Done Looks Like:** Opens the NutriScore Clinic Admin Dashboard (CAD), configures a customized maximum daily sodium and sugar threshold for a patient, and generates a secure, privacy-preserving QR code that the patient scans into their personal phone.
