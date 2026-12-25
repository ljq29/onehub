import fs from 'fs';
import path from 'path';
import { shippedLocales } from '../utils/shippedLocales';
import type { ServerFormData } from '../../frontend/src/types';
import {
  getAvailableServerFormTabs,
  getServerFormConfiguredTabs,
  sandboxModeToSelectValue,
  sandboxSelectValueToConfig,
  validateServerForm,
} from '../../frontend/src/utils/serverFormUi';

const createBaseForm = (overrides: Partial<ServerFormData> = {}): ServerFormData => ({
  name: 'demo-server',
  description: '',
  tags: [],
  url: '',
  command: 'npx',
  arguments: '',
  args: [],
  type: 'stdio',
  env: [],
  headers: [],
  passthroughHeaders: '',
  visibility: 'private',
  sharedWithUsers: [],
  sharedWithUserGroups: [],
  options: {
    timeout: 60000,
    resetTimeoutOnProgress: true,
  },
  oauth: {
    identityMode: 'shared',
    clientId: '',
    clientSecret: '',
  },
  keepAlive: {
    enabled: false,
    interval: 60000,
  },
  perSessionClient: false,
  credentialTemplate: [],
  startOnDemand: false,
  idleTimeoutMs: 300000,
  openapi: {
    inputMode: 'url',
    url: '',
    schema: '',
    version: '3.1.0',
    securityType: 'none',
    specSecurityType: 'none',
    specHttpScheme: 'basic',
    passthroughHeaders: '',
    cookieSession: false,
  },
  ...overrides,
});

describe('serverFormUi helpers', () => {
  describe('getAvailableServerFormTabs', () => {
    it('omits the runtime tab for openapi servers', () => {
      expect(getAvailableServerFormTabs('openapi')).toEqual(['connection', 'auth', 'access']);
    });

    it('returns all four tabs for stdio, sse, and streamable-http servers', () => {
      expect(getAvailableServerFormTabs('stdio')).toEqual([
        'connection',
        'auth',
        'access',
        'runtime',
      ]);
      expect(getAvailableServerFormTabs('sse')).toEqual([
        'connection',
        'auth',
        'access',
        'runtime',
      ]);
      expect(getAvailableServerFormTabs('streamable-http')).toEqual([
        'connection',
        'auth',
        'access',
        'runtime',
      ]);
    });
  });

  describe('getServerFormConfiguredTabs', () => {
    it('marks no optional tabs configured for a clean default stdio server', () => {
      expect(
        getServerFormConfiguredTabs({
          formData: createBaseForm(),
          serverType: 'stdio',
        }),
      ).toEqual({ connection: false, auth: false, access: false, runtime: false });
    });

    it('marks auth, access, and runtime tabs configured when non-default values exist', () => {
      const formData = createBaseForm({
        type: 'streamable-http',
        url: 'https://example.com/mcp',
        visibility: 'group',
        credentialTemplate: [
          { target: 'headers', name: 'X-Api-Key' },
          { target: 'headers', name: 'X-Tenant' },
        ],
        oauth: { identityMode: 'personal' },
        passthroughHeaders: 'Authorization',
        options: { timeout: 15000, resetTimeoutOnProgress: true },
        keepAlive: { enabled: true, interval: 30000 },
        perSessionClient: true,
      });

      expect(
        getServerFormConfiguredTabs({
          formData,
          serverType: 'streamable-http',
        }),
      ).toEqual({
        connection: false,
        auth: true,
        access: true,
        runtime: true,
      });
    });

    it('marks runtime configured for a stdio server with a file staging adapter', () => {
      expect(
        getServerFormConfiguredTabs({
          formData: createBaseForm({
            staging: { adapter: 'ssh' },
          }),
          serverType: 'stdio',
        }),
      ).toEqual({ connection: false, auth: false, access: false, runtime: true });

      expect(
        getServerFormConfiguredTabs({
          formData: createBaseForm({
            type: 'streamable-http',
            staging: { adapter: 'ssh' },
          }),
          serverType: 'streamable-http',
        }),
      ).toEqual({ connection: false, auth: false, access: false, runtime: false });
    });

    it('marks openapi auth configured when security, specSecurity, cookieSession, or passthroughHeaders are set', () => {
      const formData = createBaseForm({
        type: 'openapi',
        openapi: {
          inputMode: 'url',
          url: 'https://api.example.com/openapi.json',
          securityType: 'apiKey',
          specSecurityType: 'http',
          specHttpScheme: 'basic',
          cookieSession: true,
          passthroughHeaders: 'X-Request-Id',
        },
      });

      expect(
        getServerFormConfiguredTabs({
          formData,
          serverType: 'openapi',
        }),
      ).toEqual({
        connection: false,
        auth: true,
        access: false,
        runtime: false,
      });
    });
  });

  describe('validateServerForm', () => {
    it('validates required connection fields and targets the connection tab', () => {
      expect(
        validateServerForm({
          formData: createBaseForm({ name: '   ' }),
          serverType: 'stdio',
        }),
      ).toEqual({
        tab: 'connection',
        messageKey: 'server.validationNameRequired',
        focusId: 'server-name',
      });

      expect(
        validateServerForm({
          formData: createBaseForm({ command: '' }),
          serverType: 'stdio',
        }),
      ).toEqual({
        tab: 'connection',
        messageKey: 'server.validationCommandRequired',
        focusId: 'server-command',
      });

      expect(
        validateServerForm({
          formData: createBaseForm({ url: 'not-a-url' }),
          serverType: 'streamable-http',
        }),
      ).toEqual({
        tab: 'connection',
        messageKey: 'server.validationUrlRequired',
        focusId: 'server-url',
      });
    });

    it('allows editing an existing server with a legacy invalid name without renaming it', () => {
      expect(
        validateServerForm({
          formData: createBaseForm({ name: 'legacy server!' }),
          serverType: 'stdio',
          initialServerName: 'legacy server!',
        }),
      ).toBeNull();

      expect(
        validateServerForm({
          formData: createBaseForm({ name: 'still invalid!' }),
          serverType: 'stdio',
          initialServerName: 'legacy server!',
        }),
      ).toEqual({
        tab: 'connection',
        messageKey: 'server.nameInvalid',
        focusId: 'server-name',
      });
    });

    it('validates openapi schema JSON and personal oauth endpoints on their respective tabs', () => {
      expect(
        validateServerForm({
          formData: createBaseForm({
            openapi: {
              inputMode: 'schema',
              url: '',
              schema: '{invalid',
            },
          }),
          serverType: 'openapi',
        }),
      ).toEqual({
        tab: 'connection',
        messageKey: 'server.validationOpenApiSchemaInvalid',
        focusId: 'openapi-schema',
      });

      expect(
        validateServerForm({
          formData: createBaseForm({
            openapi: {
              inputMode: 'url',
              url: 'https://api.example.com/openapi.json',
            },
            oauth: {
              identityMode: 'personal',
              clientId: '',
            },
          }),
          serverType: 'openapi',
        }),
      ).toEqual({
        tab: 'auth',
        messageKey: 'server.validationPersonalOAuthRequired',
        focusId: 'openapi-personal-oauth-clientId',
      });
    });

    it('rejects a header slot prefix the backend would refuse', () => {
      const form = (prefix: string) =>
        createBaseForm({
          type: 'streamable-http',
          url: 'https://example.com/mcp',
          credentialTemplate: [{ target: 'headers', name: 'Authorization', prefix }],
        });
      expect(
        validateServerForm({ formData: form(' Bearer'), serverType: 'streamable-http' }),
      ).toEqual({
        tab: 'access',
        messageKey: 'server.validationCredentialSlotPrefixInvalid',
        focusId: 'credential-slot-prefix-0',
      });
      expect(
        validateServerForm({ formData: form('Bearer '), serverType: 'streamable-http' }),
      ).toBeNull();
    });

    it('validates credential slots and runtime minimums on access and runtime tabs', () => {
      expect(
        validateServerForm({
          formData: createBaseForm({
            credentialTemplate: [{ target: 'env', name: '  ' }],
          }),
          serverType: 'stdio',
        }),
      ).toEqual({
        tab: 'access',
        messageKey: 'server.validationCredentialSlotNameRequired',
        focusId: 'credential-slot-name-0',
      });

      expect(
        validateServerForm({
          formData: createBaseForm({
            options: { timeout: 500, resetTimeoutOnProgress: true },
          }),
          serverType: 'stdio',
        }),
      ).toEqual({
        tab: 'runtime',
        messageKey: 'server.validationTimeoutRange',
        focusId: 'timeout',
      });
    });

    it('allows timeouts above 5 minutes and preserves unchanged stored values during unrelated edits', () => {
      expect(
        validateServerForm({
          formData: createBaseForm({
            options: { timeout: 600000, resetTimeoutOnProgress: true },
          }),
          serverType: 'stdio',
        }),
      ).toBeNull();

      expect(
        validateServerForm({
          formData: createBaseForm({
            description: 'Updated description',
            options: { timeout: 500, maxTotalTimeout: 500, resetTimeoutOnProgress: true },
            keepAlive: { enabled: true, interval: 1000 },
            startOnDemand: true,
            idleTimeoutMs: 5000,
          }),
          serverType: 'stdio',
          initialServerName: 'demo-server',
          initialConfig: {
            type: 'stdio',
            command: 'npx',
            options: { timeout: 500, maxTotalTimeout: 500 },
            keepAliveInterval: 1000,
            idleTimeoutMs: 5000,
          },
        }),
      ).toBeNull();
    });
  });

  describe('server form section i18n coverage', () => {
    const requiredKeys = [
      'sectionBasicInfo',
      'sectionConnection',
      'sectionAuth',
      'sectionAccess',
      'sectionRuntime',
      'sectionAdvanced',
      'tabConnection',
      'tabAuth',
      'tabAccess',
      'tabRuntime',
      'typeStdioHint',
      'typeStreamableHttpHint',
      'typeSseHint',
      'typeOpenapiHint',
      'addEnvVar',
      'addHeader',
      'optionalPlaceholder',
      'showSecret',
      'hideSecret',
      'sessionLifecycle',
      'saving',
      'adding',
    ];

    it('provides all new server form labels across every supported locale', () => {
      for (const locale of shippedLocales) {
        const localePath = path.join(process.cwd(), 'locales', `${locale}.json`);
        const translations = JSON.parse(fs.readFileSync(localePath, 'utf8'));
        for (const key of requiredKeys) {
          expect(translations.server[key]).toBeTruthy();
        }
      }
    });
  });
});

describe('sandbox runtime mode select mapping', () => {
  it('maps stored sandbox config to select values', () => {
    expect(sandboxModeToSelectValue(undefined)).toBe('');
    expect(sandboxModeToSelectValue(false)).toBe('local');
    expect(sandboxModeToSelectValue(true)).toBe('sandbox');
    expect(sandboxModeToSelectValue({ memoryMb: 1024 })).toBe('sandbox');
    expect(sandboxModeToSelectValue({ profile: 'sandbox' })).toBe('sandbox');
    expect(sandboxModeToSelectValue({ profile: 'general' })).toBe('general');
    expect(sandboxModeToSelectValue({ profile: 'shared' })).toBe('shared');
    expect(sandboxModeToSelectValue({ profile: 'local' })).toBe('local');
    expect(sandboxModeToSelectValue({ profile: 'general', memoryMb: 768 })).toBe('general');
  });

  it('maps select values to config while preserving overrides', () => {
    expect(sandboxSelectValueToConfig('', { profile: 'general' })).toBeUndefined();
    expect(sandboxSelectValueToConfig('local', { profile: 'general' })).toBe(false);
    expect(sandboxSelectValueToConfig('general', true)).toEqual({ profile: 'general' });
    expect(sandboxSelectValueToConfig('shared', true)).toEqual({ profile: 'shared' });
    expect(
      sandboxSelectValueToConfig('general', { image: 'img:1', memoryMb: 1024, profile: 'sandbox' }),
    ).toEqual({ image: 'img:1', memoryMb: 1024, profile: 'general' });
    expect(sandboxSelectValueToConfig('sandbox', { profile: 'general' })).toBe(true);
    expect(sandboxSelectValueToConfig('sandbox', { profile: 'general', cpus: 2 })).toEqual({ cpus: 2 });
  });
});
