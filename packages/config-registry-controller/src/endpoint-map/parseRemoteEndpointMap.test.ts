import { describe, expect, it } from 'vitest';

import {
  extractRemoteEndpointMapData,
  isHostInAllowedDomains,
  isValidHostname,
  parseRemoteEndpointMap,
} from './parseRemoteEndpointMap.js';

const VALID_PAYLOAD = {
  schemaVersion: '1.0.0',
  version: 'abc123',
  timestamp: 1_700_000_000_000,
  region: 'china',
  enabled: true,
  probeUrl: 'https://client-config.api.cx.metamask.io/v1/flags',
  hosts: {
    'portfolio.api.cx.metamask.io': {
      host: 'portfolio-api.din.dev',
      enabled: true,
    },
    'mainnet.infura.io': {
      host: 'mainnet-rpc.din.dev',
      enabled: true,
    },
    'linea-mainnet.infura.io': {
      host: 'linea-mainnet-rpc.din.dev',
      enabled: false,
    },
  },
  suffixRules: [
    {
      matchSuffix: '.api.cx.metamask.io',
      targetSuffix: '.cx.din.dev',
      enabled: true,
    },
  ],
};

describe('parseRemoteEndpointMap', () => {
  describe('isValidHostname', () => {
    it('accepts lowercase RFC 1123 hostnames', () => {
      expect(isValidHostname('portfolio-api.din.dev')).toBe(true);
      expect(isValidHostname('mainnet.infura.io')).toBe(true);
    });

    it.each([
      'https://portfolio-api.din.dev',
      'Portfolio-Api.din.dev',
      'localhost',
      'host:443',
      'host/path',
      '',
      123,
    ])('rejects %p', (value) => {
      expect(isValidHostname(value)).toBe(false);
    });
  });

  describe('isHostInAllowedDomains', () => {
    it('accepts exact domain and subdomains', () => {
      expect(isHostInAllowedDomains('din.dev', ['din.dev'])).toBe(true);
      expect(isHostInAllowedDomains('portfolio-api.din.dev', ['din.dev'])).toBe(
        true,
      );
      expect(isHostInAllowedDomains('.cx.din.dev', ['.din.dev'])).toBe(true);
    });

    it('rejects look-alike domains and empty allowlists', () => {
      expect(isHostInAllowedDomains('evil-din.dev', ['din.dev'])).toBe(false);
      expect(isHostInAllowedDomains('din.dev.attacker.com', ['din.dev'])).toBe(
        false,
      );
      expect(isHostInAllowedDomains('portfolio-api.din.dev', [])).toBe(false);
    });
  });

  describe('extractRemoteEndpointMapData', () => {
    it('accepts both unwrapped payloads and { data } API envelopes', () => {
      expect(extractRemoteEndpointMapData(VALID_PAYLOAD)?.region).toBe('china');
      expect(
        extractRemoteEndpointMapData({ data: VALID_PAYLOAD })?.region,
      ).toBe('china');
    });

    it('rejects malformed payloads and non-https probeUrl', () => {
      expect(extractRemoteEndpointMapData(null)).toBeUndefined();
      expect(extractRemoteEndpointMapData({})).toBeUndefined();
      expect(
        extractRemoteEndpointMapData({
          ...VALID_PAYLOAD,
          probeUrl: 'http://insecure.example.com/probe',
        }),
      ).toBeUndefined();
    });
  });

  describe('parseRemoteEndpointMap', () => {
    it('compiles enabled exact rules before suffix rules and skips disabled hosts', () => {
      const parsed = parseRemoteEndpointMap(
        { data: VALID_PAYLOAD },
        {
          allowedTargetDomains: ['din.dev'],
          expectedRegion: 'china',
        },
      );

      expect(parsed).toBeDefined();
      expect(parsed?.enabled).toBe(true);
      expect(parsed?.rejectedHosts).toStrictEqual([]);
      expect(parsed?.rejectedSuffixRules).toStrictEqual([]);
      expect(parsed?.map.rules).toStrictEqual([
        {
          match: { exact: 'portfolio.api.cx.metamask.io' },
          to: { host: 'portfolio-api.din.dev' },
        },
        {
          match: { exact: 'mainnet.infura.io' },
          to: { host: 'mainnet-rpc.din.dev' },
        },
        {
          match: { suffix: '.api.cx.metamask.io' },
          to: { suffix: '.cx.din.dev' },
        },
      ]);
    });

    it('rejects hosts and suffix rules targeting domains outside allowedTargetDomains', () => {
      const parsed = parseRemoteEndpointMap(
        {
          ...VALID_PAYLOAD,
          hosts: {
            'portfolio.api.cx.metamask.io': {
              host: 'portfolio-api.din.dev',
              enabled: true,
            },
            'price.api.cx.metamask.io': {
              host: 'price.attacker.com',
              enabled: true,
            },
          },
          suffixRules: [
            {
              matchSuffix: '.api.cx.metamask.io',
              targetSuffix: '.attacker.com',
            },
          ],
        },
        {
          allowedTargetDomains: ['din.dev'],
          expectedRegion: 'china',
        },
      );

      expect(parsed?.map.rules).toHaveLength(1);
      expect(parsed?.rejectedHosts).toStrictEqual(['price.api.cx.metamask.io']);
      expect(parsed?.rejectedSuffixRules).toStrictEqual([
        '.api.cx.metamask.io',
      ]);
    });

    it('rejects self-mapping hosts and invalid pathPrefix values', () => {
      const parsed = parseRemoteEndpointMap(
        {
          ...VALID_PAYLOAD,
          hosts: {
            'portfolio.api.cx.metamask.io': {
              host: 'portfolio.api.cx.metamask.io',
              enabled: true,
            },
            'price.api.cx.metamask.io': {
              host: 'gateway.din.dev',
              pathPrefix: '/price/',
              enabled: true,
            },
            'gas.api.cx.metamask.io': {
              host: 'gateway.din.dev',
              pathPrefix: '/gas',
              enabled: true,
            },
          },
          suffixRules: [],
        },
        {
          allowedTargetDomains: ['din.dev', 'metamask.io'],
        },
      );

      expect(parsed?.map.rules).toStrictEqual([
        {
          match: { exact: 'gas.api.cx.metamask.io' },
          to: { host: 'gateway.din.dev' },
          pathPrefix: '/gas',
        },
      ]);
      expect(parsed?.rejectedHosts).toStrictEqual([
        'portfolio.api.cx.metamask.io',
        'price.api.cx.metamask.io',
      ]);
    });

    it('returns undefined when expectedRegion does not match', () => {
      expect(
        parseRemoteEndpointMap(VALID_PAYLOAD, { expectedRegion: 'eu' }),
      ).toBeUndefined();
    });
  });
});
