import { literal, object, optional, string } from '@metamask/superstruct';
import { describe, expect, it } from 'vitest';

import {
  KYC_STEP_STATUSES,
  KYC_STEPS,
  KYC_VENDOR_SIGN_OPERATIONS,
  KYC_VENDOR_SIGN_PATHS,
  toKycStep,
  toKycStepObject,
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

describe('toKycStepObject', () => {
  const structs = {
    sumsub: object({ method: string(), hint: optional(string()) }),
    decision: literal(undefined),
  };

  it.each(KYC_STEPS)('keeps the known step %s', (id) => {
    expect(toKycStepObject({ id })).toStrictEqual({ id });
  });

  it('ignores metadata for a step that takes none', () => {
    expect(
      toKycStepObject({ id: 'sumsub', metadata: { method: 'sms' } }),
    ).toStrictEqual({ id: 'sumsub' });
  });

  it('keeps the metadata that matches the schema of its step', () => {
    expect(
      toKycStepObject(
        { id: 'sumsub', metadata: { method: 'sms', hint: '0126' } },
        structs,
      ),
    ).toMatchInlineSnapshot(`
      {
        "id": "sumsub",
        "metadata": {
          "hint": "0126",
          "method": "sms",
        },
      }
    `);
  });

  it('leaves metadata off a step whose schema allows none', () => {
    expect(toKycStepObject({ id: 'decision' }, structs)).toStrictEqual({
      id: 'decision',
    });
  });

  it('turns metadata that does not match the schema of its step into error', () => {
    expect(
      toKycStepObject({ id: 'sumsub', metadata: { method: 1 } }, structs),
    ).toStrictEqual({ id: 'error' });
  });

  it('turns missing metadata that the step needs into error', () => {
    expect(toKycStepObject({ id: 'sumsub' }, structs)).toStrictEqual({
      id: 'error',
    });
  });

  it('turns a step this version does not know into error without its metadata', () => {
    expect(
      toKycStepObject({ id: 'brand_new_step', metadata: { method: 'sms' } }),
    ).toStrictEqual({ id: 'error' });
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
