// @vitest-environment jsdom
import { describe, it, test, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DECOY_TERMS_OF_SERVICE, DECOY_PRIVACY_POLICY } from '../legal/decoyLegalDocs';
import { ConsentDocModal } from '../components/ConsentDocModal';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const REPO_ROOT  = resolve(__dirname, '..', '..', '..', '..', '..');

function read(rel: string) {
  return readFileSync(join(REPO_ROOT, rel), 'utf8');
}

describe('Legal Documents Data Specification', () => {
  it('DECOY_TERMS_OF_SERVICE has required sections and version metadata', () => {
    expect(DECOY_TERMS_OF_SERVICE.title).toBe('NutriScore Terms of Service');
    expect(DECOY_TERMS_OF_SERVICE.isDraft).toBe(true);
    expect(DECOY_TERMS_OF_SERVICE.version).toBe('v2.0-clinical');

    const headings = DECOY_TERMS_OF_SERVICE.sections.map(s => s.heading);
    expect(headings.some(h => h.includes('Notice & Replacement Status'))).toBe(true);
    expect(headings.some(h => h.includes('Medical Disclaimer'))).toBe(true);
    expect(headings.some(h => h.includes('Clinic-Sponsored Access'))).toBe(true);
    expect(headings.some(h => h.includes('Retailer Compatibility'))).toBe(true);
  });

  it('DECOY_PRIVACY_POLICY has required sections and local-first protections', () => {
    expect(DECOY_PRIVACY_POLICY.title).toBe('NutriScore Privacy Policy');
    expect(DECOY_PRIVACY_POLICY.isDraft).toBe(true);
    expect(DECOY_PRIVACY_POLICY.version).toBe('v2.0-clinical');

    const headings = DECOY_PRIVACY_POLICY.sections.map(s => s.heading);
    expect(headings.some(h => h.includes('Notice & Replacement Status'))).toBe(true);
    expect(headings.some(h => h.includes('Local-First Privacy'))).toBe(true);
    expect(headings.some(h => h.includes('Do NOT Collect'))).toBe(true);
    expect(headings.some(h => h.includes('Cryptographic Erasure'))).toBe(true);
  });
});

describe('ConsentDocModal Native <dialog> DOM Behavior', () => {
  beforeEach(() => {
    cleanup();
    // JSDOM does not natively implement HTMLDialogElement.showModal/close
    HTMLDialogElement.prototype.showModal = function () {
      (this as HTMLDialogElement).setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function () {
      (this as HTMLDialogElement).removeAttribute('open');
    };
  });

  it('renders an empty closed <dialog> when isOpen is false', () => {
    const { container } = render(
      <ConsentDocModal
        isOpen={false}
        doc={DECOY_TERMS_OF_SERVICE}
        onClose={() => {}}
      />
    );
    const dialog = container.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.hasAttribute('open')).toBe(false);
    expect(container.querySelector('#consent-modal-title')).toBeNull();
  });

  it('renders closed <dialog> when doc is null', () => {
    const { container } = render(
      <ConsentDocModal
        isOpen={true}
        doc={null}
        onClose={() => {}}
      />
    );
    const dialog = container.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.hasAttribute('open')).toBe(false);
    expect(container.querySelector('#consent-modal-title')).toBeNull();
  });

  it('opens native modal <dialog> and renders structured document sections + close action', () => {
    const onClose = vi.fn();
    const { container, getByLabelText, getByText } = render(
      <ConsentDocModal
        isOpen={true}
        doc={DECOY_TERMS_OF_SERVICE}
        onClose={onClose}
      />
    );
    const dialog = container.querySelector('dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.hasAttribute('open')).toBe(true);
    expect(getByText('NutriScore Terms of Service')).toBeTruthy();
    expect(getByText('Draft Notice')).toBeTruthy();

    fireEvent.click(getByLabelText('Close document dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ConsentGate & Dashboard Consents Integration', () => {
  test('Consent gate contains interactive links for Terms and Privacy legal modals', () => {
    const src = read('src/ui/src/app/components/ConsentGate.tsx');
    expect(src).toContain('DECOY_TERMS_OF_SERVICE');
    expect(src).toContain('DECOY_PRIVACY_POLICY');
    expect(src).toContain('<ConsentDocModal');
  });

  test('Dashboard checks consent in consents table', () => {
    const src = read('src/ui/src/dashboard.tsx');
    expect(src).toContain('from("consents")');
    expect(src).toContain('consent_version');
  });
});
