/**
 * decoyLegalDocs.ts
 *
 * User-readable clinical decision-support Terms of Service and Privacy Policy documents.
 * Aligns with Clinic Admin Dashboard (CAD) patient linking and local-first device storage.
 */

export interface LegalDoc {
  title: string;
  version: string;
  lastUpdated: string;
  isDraft: boolean;
  sections: Array<{
    heading: string;
    content: string;
  }>;
}

export const DECOY_TERMS_OF_SERVICE: LegalDoc = {
  title: "NutriScore Terms of Service",
  version: "v2.0-clinical",
  lastUpdated: "November 2026",
  isDraft: true,
  sections: [
    {
      heading: "1. Notice & Replacement Status",
      content:
        "This document is a user-readable draft summary outlining the operational terms of the NutriScore browser extension under participating clinic workspaces. It will be superseded by the final signed legal instrument upon regulatory sign-off.",
    },
    {
      heading: "2. Nutritional Analysis & Medical Disclaimer",
      content:
        "NutriScore is an informational decision-support tool that highlights front-of-pack Nutri-Score grades and dimensionless dietary nutrient bounds (such as sodium, sugar, and saturated fat per 100g). NutriScore does NOT diagnose or replace medical supervision. Always follow your licensed clinician or dietitian regarding dietary adjustments.",
    },
    {
      heading: "3. Clinic-Sponsored Access & Dietary Profile Tokens",
      content:
        "NutriScore extension access is provisioned by participating clinics through the Clinic Admin Dashboard (CAD). Patient devices receive signed Dietary Profile Tokens containing numerical nutrient ceilings only—no medical diagnosis strings leave the clinical workspace.",
    },
    {
      heading: "4. Retailer Compatibility & Third-Party Sites",
      content:
        "NutriScore operates by analyzing publicly accessible product information on supported retailer websites (such as Carrefour, Naivas, and Quickmart). We are not affiliated with or endorsed by these retailers.",
    },
    {
      heading: "5. Acceptable Use",
      content:
        "You agree to use NutriScore solely for personal grocery analysis and care-plan adherence in compliance with applicable Kenyan laws.",
    },
  ],
};

export const DECOY_PRIVACY_POLICY: LegalDoc = {
  title: "NutriScore Privacy Policy",
  version: "v2.0-clinical",
  lastUpdated: "November 2026",
  isDraft: true,
  sections: [
    {
      heading: "1. Notice & Replacement Status",
      content:
        "This document summarizes NutriScore privacy protections under Kenya Data Protection Act (DPA 2019) and Health Information Management regulations.",
    },
    {
      heading: "2. Local-First Privacy Commitment",
      content:
        "Dietary evaluations execute locally in your browser. Your shopping ledger is stored locally in IndexedDB with an enforced 3-calendar-month retention ceiling and daily automated cleanup.",
    },
    {
      heading: "3. Account & Clinical Linking Data",
      content:
        "When linking with a care clinic, NutriScore stores your OIDC authentication session and consent acknowledgement metadata to deliver your clinician-prescribed nutrient targets.",
    },
    {
      heading: "4. Information We Do NOT Collect",
      content:
        "We do NOT track general web browsing history, sell shopping logs, or transmit diagnostic labels inside extension runtime messages.",
    },
    {
      heading: "5. Audit Integrity & Cryptographic Erasure",
      content:
        "Administrative actions in the Clinic Admin Dashboard are recorded in an immutable SHA-256 hash-chained audit ledger for clinical accountability.",
    },
    {
      heading: "6. Your Data Rights & Deletion",
      content:
        "You may inspect your care plan, adjust display preferences, or permanently erase all local IndexedDB shopping records at any time from the Privacy tab inside the dashboard.",
    },
  ],
};
