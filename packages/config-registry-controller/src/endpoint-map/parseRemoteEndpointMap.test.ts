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
      expect(isHostInAllowedDomains('not a hostname', ['din.dev'])).toBe(false);
      expect(
        isHostInAllowedDomains('portfolio-api.din.dev', [
          'not valid!',
          'din.dev',
        ]),
      ).toBe(true);
    });
  });

  describe('extractRemoteEndpointMapData', () => {
    it('accepts both unwrapped payloads and { data } API envelopes', () => {
      expect(extractRemoteEndpointMapData(VALID_PAYLOAD)?.region).toBe('china');
      expect(
        extractRemoteEndpointMapData({ data: VALID_PAYLOAD })?.region,
      ).toBe('china');
    });

    it('accepts minimal payloads without optional fields and filters malformed entries', () => {
      const extracted = extractRemoteEndpointMapData({
        schemaVersion: '1.0.0',
        region: 'china',
        enabled: true,
        hosts: {
          'valid.api.cx.metamask.io': {
            host: 'valid.din.dev',
            pathPrefix: '/v1',
          },
          'not-an-object.api.cx.metamask.io': 'bad',
          'bad-enabled.api.cx.metamask.io': {
            host: 'bad.din.dev',
            enabled: 'yes',
          },
          'bad-prefix.api.cx.metamask.io': {
            host: 'bad.din.dev',
            pathPrefix: 123,
          },
        },
        suffixRules: [
          {
            matchSuffix: '.api.cx.metamask.io',
            targetSuffix: '.cx.din.dev',
            pathPrefix: '/cx',
            enabled: true,
          },
          'not-a-record',
          {
            matchSuffix: '.bad1.cx.metamask.io',
            targetSuffix: '.cx.din.dev',
            enabled: 'true',
          },
          {
            matchSuffix: '.bad2.cx.metamask.io',
            targetSuffix: '.cx.din.dev',
            pathPrefix: 42,
          },
        ],
      });

      expect(extracted).toStrictEqual({
        schemaVersion: '1.0.0',
        region: 'china',
        enabled: true,
        hosts: {
          'valid.api.cx.metamask.io': {
            host: 'valid.din.dev',
            pathPrefix: '/v1',
          },
        },
        suffixRules: [
          {
            matchSuffix: '.api.cx.metamask.io',
            targetSuffix: '.cx.din.dev',
            pathPrefix: '/cx',
            enabled: true,
          },
        ],
      });

      const withoutSuffixRules = extractRemoteEndpointMapData({
        schemaVersion: '1.0.0',
        region: 'china',
        enabled: true,
        hosts: {},
      });
      expect(withoutSuffixRules).toStrictEqual({
        schemaVersion: '1.0.0',
        region: 'china',
        enabled: true,
        hosts: {},
      });
    });

    it('rejects malformed payloads and invalid optional field types', () => {
      expect(extractRemoteEndpointMapData(null)).toBeUndefined();
      expect(extractRemoteEndpointMapData({})).toBeUndefined();
      expect(
        extractRemoteEndpointMapData({
          ...VALID_PAYLOAD,
          version: 123,
        }),
      ).toBeUndefined();
      expect(
        extractRemoteEndpointMapData({
          ...VALID_PAYLOAD,
          timestamp: 'not-a-number',
        }),
      ).toBeUndefined();
      expect(
        extractRemoteEndpointMapData({
          ...VALID_PAYLOAD,
          probeUrl: 'http://insecure.example.com/probe',
        }),
      ).toBeUndefined();
      expect(
        extractRemoteEndpointMapData({
          ...VALID_PAYLOAD,
          suffixRules: 'not-an-array',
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

    it('returns undefined for invalid payloads and compiles without allowlist when options are omitted', () => {
      expect(parseRemoteEndpointMap(null)).toBeUndefined();
      const parsed = parseRemoteEndpointMap({
        schemaVersion: '1.0.0',
        region: 'china',
        enabled: true,
        hosts: {
          'portfolio.api.cx.metamask.io': {
            host: 'portfolio-api.din.dev',
          },
        },
        suffixRules: [
          {
            matchSuffix: '.disabled.cx.metamask.io',
            targetSuffix: '.disabled.din.dev',
            enabled: false,
          },
          {
            matchSuffix: 'missing-leading-dot.metamask.io',
            targetSuffix: '.cx.din.dev',
          },
          {
            matchSuffix: '.bad-prefix.cx.metamask.io',
            targetSuffix: '.cx.din.dev',
            pathPrefix: '/trailing/',
          },
          {
            matchSuffix: '.good.cx.metamask.io',
            targetSuffix: '.good.din.dev',
            pathPrefix: '/good',
          },
        ],
      });

      expect(parsed?.map.rules).toStrictEqual([
        {
          match: { exact: 'portfolio.api.cx.metamask.io' },
          to: { host: 'portfolio-api.din.dev' },
        },
        {
          match: { suffix: '.good.cx.metamask.io' },
          to: { suffix: '.good.din.dev' },
          pathPrefix: '/good',
        },
      ]);
      expect(parsed?.rejectedSuffixRules).toStrictEqual([
        'missing-leading-dot.metamask.io',
        '.bad-prefix.cx.metamask.io',
      ]);
    });
  });
});
