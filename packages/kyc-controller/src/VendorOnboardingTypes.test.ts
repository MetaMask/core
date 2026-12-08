import { describe, expect, it } from 'vitest';

import {
  KYC_STEP_STATUSES,
  KYC_STEPS,
  KYC_VENDOR_SIGN_OPERATIONS,
  KYC_VENDOR_SIGN_PATHS,
  toKycStep,
  toKycStepStatus,
} from './VendorOnboardingTypes.js';

describe('toKycStep', () => {
  it.each(KYC_STEPS)('keeps the known step %s', (step) => {
    expect(toKycStep(step)).toBe(step);
  });

  it('turns a step this version does not know into error', () => {
    expect(toKycStep('brand_new_step')).toBe('error');
  });

  it.each([
    'vendor_terms',
    'confirm_identity',
    'account_link',
    'phone_link',
    'identity_provider',
    'identity_email_code',
    'identity_phone',
    'done',
    'verify_email',
  ])('does not accept the old step name %s', (step) => {
    expect(toKycStep(step)).toBe('error');
  });
});

describe('KYC_VENDOR_SIGN_PATHS', () => {
  it('signs every Kalshi operation on its isv route', () => {
    expect(
      Object.fromEntries(
        KYC_VENDOR_SIGN_OPERATIONS.map((operation) => [
          operation,
          KYC_VENDOR_SIGN_PATHS[operation],
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "enrollment/intents": "/trade-api/v2/isv/enrollment/intents",
        "users/link": "/trade-api/v2/isv/users/link",
        "users/link/challenge": "/trade-api/v2/isv/users/link/challenge",
        "users/link/verify": "/trade-api/v2/isv/users/link/verify",
      }
    `);
  });
});

describe('toKycStepStatus', () => {
  it.each(KYC_STEP_STATUSES)('keeps the known status %s', (knownStatus) => {
    expect(toKycStepStatus(knownStatus)).toBe(knownStatus);
  });

  it('turns a status this version does not know into none', () => {
    expect(toKycStepStatus('brand_new_status')).toBe('none');
  });
});
