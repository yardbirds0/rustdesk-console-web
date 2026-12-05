import '@/features/web-client/input/dom-test-encoding';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';

type GatewayProbeResult =
  import('@/features/web-client/core/gateway').GatewayProbeResult;

const mockGetSettings = jest.fn<() => Promise<API.WebClientSettings>>();
const mockUpdateSettings =
  jest.fn<
    (data: API.UpdateWebClientSettingsParams) => Promise<API.WebClientSettings>
  >();
const mockProbeSettings =
  jest.fn<
    (
      data?: API.ProbeWebClientSettingsParams,
    ) => Promise<API.WebClientProbeResult>
  >();
const mockGetDevices =
  jest.fn<() => Promise<API.PaginatedResult<API.DeviceItem>>>();
const mockProbeGateway =
  jest.fn<(...args: unknown[]) => Promise<GatewayProbeResult>>();
const mockHistoryPush = jest.fn();

jest.mock('@umijs/max', () => ({
  useIntl: () => ({
    formatMessage: (
      descriptor: { defaultMessage?: string; id: string },
      values?: Record<string, string | number>,
    ) => {
      let out = descriptor.defaultMessage ?? descriptor.id;
      if (values) {
        for (const [k, v] of Object.entries(values)) {
          out = out.replace(`{${k}}`, String(v));
        }
      }
      return out;
    },
  }),
  useModel: () => ({
    initialState: {
      currentUser: { guid: 'u-1', name: 'admin', is_admin: true },
      permissions: { permissions: ['web_client.connect'], scopes: {} },
    },
  }),
  history: {
    push: (...args: unknown[]) => mockHistoryPush(...args),
  },
}));

jest.mock('@/services/rustdesk-console', () => ({
  getWebClientSettings: () => mockGetSettings(),
  updateWebClientSettings: (data: API.UpdateWebClientSettingsParams) =>
    mockUpdateSettings(data),
  probeWebClientSettings: (data?: API.ProbeWebClientSettingsParams) =>
    mockProbeSettings(data),
  getAdminDeviceList: () => mockGetDevices(),
}));

jest.mock('@/features/web-client/core/gateway', () => ({
  probeGatewaySocket: (...args: unknown[]) => mockProbeGateway(...args),
}));

import WebClientSettingsPage from './index';

const VALID_KEY = Buffer.alloc(32, 7).toString('base64');
const MASKED_KEY = `${VALID_KEY.slice(0, 4)}••••••••${VALID_KEY.slice(-4)}`;

describe('WebClientSettings page', () => {
  beforeEach(() => {
    if (!window.matchMedia) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: (query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: jest.fn(),
          removeListener: jest.fn(),
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
          dispatchEvent: jest.fn(),
        }),
      });
    }
    mockGetSettings.mockReset();
    mockUpdateSettings.mockReset();
    mockProbeSettings.mockReset();
    mockGetDevices.mockReset();
    mockProbeGateway.mockReset();
    mockHistoryPush.mockReset();

    mockGetDevices.mockResolvedValue({
      data: [
        {
          guid: 'dev-1',
          id: '842910331',
          status: 1,
          is_online: true,
          info: { device_name: 'Dev-Win11', version: '1.5.2' },
        } as API.DeviceItem,
      ],
      total: 1,
    });
    mockProbeGateway.mockResolvedValue({
      status: 'ok',
      code: 'ok',
      latencyMs: 6,
    });
  });

  afterEach(() => {
    cleanup();
  });

  test('auto-adopts detected local server, disables inputs, and strictly masks public key (4+dots+4)', async () => {
    mockGetSettings.mockRejectedValueOnce({ response: { status: 404 } });
    mockProbeSettings.mockResolvedValue({
      checkedAt: '2026-12-04T08:00:00.000Z',
      origin: {
        status: 'ok',
        effectiveOrigins: ['https://console.example.com'],
        inherited: true,
        siteFrontendOrigin: 'https://console.example.com',
      },
      publicKey: { status: 'ok' },
      idServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbs:21118',
        latencyMs: 2,
      },
      relayServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbr:21119',
        latencyMs: 3,
      },
      gatewayProbe: {
        gatewayPath: '/api/web-client/socket',
        ticket: 'probe-1',
        expiresAt: '2026-12-04T08:00:15.000Z',
      },
      localServer: {
        available: true,
        source: 'docker',
        idServerUrl: 'ws://hbbs:21118',
        relayServerUrl: 'ws://hbbr:21119',
        idLatencyMs: 2,
        relayLatencyMs: 3,
        publicKeyReadable: true,
        serverPublicKey: VALID_KEY,
      },
      viewer: {
        canConnect: true,
        canFileTransfer: true,
        canManageRoles: true,
      },
      device: {
        found: true,
        uuid: 'dev-1',
        id: '842910331',
        authorized: true,
        deviceStatus: 'ACTIVE',
        consoleOnline: true,
        lastOnline: '2026-12-04T07:59:55.000Z',
        hbbsStatus: 'online',
        version: '1.5.2',
        webrtcCapable: true,
      },
    });

    const view = render(React.createElement(WebClientSettingsPage));

    await waitFor(() => {
      const idInput = view.container.querySelector(
        '#fIdServerUrl',
      ) as HTMLInputElement;
      expect(idInput.value).toBe('ws://hbbs:21118');
      expect(idInput.disabled).toBe(true);
    });

    const relayInput = view.container.querySelector(
      '#fRelayServerUrl',
    ) as HTMLInputElement;
    const keyInput = view.container.querySelector(
      '#fServerPublicKey',
    ) as HTMLInputElement;
    expect(relayInput.value).toBe('ws://hbbr:21119');
    expect(relayInput.disabled).toBe(true);
    expect(keyInput.disabled).toBe(true);
    expect(keyInput.value).toBe(MASKED_KEY);
    expect(keyInput.value).not.toBe(VALID_KEY);

    // Switch to External Server mode -> same 2-row inputs become editable, key stays masked
    fireEvent.click(view.getByText('External Server'));
    await waitFor(() => {
      expect(
        (view.container.querySelector('#fIdServerUrl') as HTMLInputElement)
          .disabled,
      ).toBe(false);
    });
    expect(
      (view.container.querySelector('#fServerPublicKey') as HTMLInputElement)
        .value,
    ).toBe(MASKED_KEY);

    // Switch to WebRTC P2P Acceleration tab
    fireEvent.click(view.getByText('WebRTC P2P Acceleration'));
    expect(view.getByText('WebRTC P2P Strategy')).toBeTruthy();
    expect(view.getByText('STUN / TURN Servers')).toBeTruthy();
  });

  test('gates Role Management link on viewer.canManageRoles when connect permission is missing', async () => {
    mockGetSettings.mockResolvedValueOnce({
      enabled: true,
      allowedOrigin: '',
      idServerUrl: 'ws://hbbs:21118',
      relayServerUrl: 'ws://hbbr:21119',
      serverPublicKey: VALID_KEY,
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: 'https://console.example.com',
    });
    mockProbeSettings.mockResolvedValue({
      checkedAt: '2026-12-04T08:00:00.000Z',
      origin: {
        status: 'ok',
        effectiveOrigins: ['https://console.example.com'],
        inherited: true,
        siteFrontendOrigin: 'https://console.example.com',
      },
      publicKey: { status: 'ok' },
      idServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbs:21118',
        latencyMs: 2,
      },
      relayServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbr:21119',
        latencyMs: 3,
      },
      gatewayProbe: null,
      localServer: {
        available: false,
        source: 'none',
        idServerUrl: '',
        relayServerUrl: '',
        idLatencyMs: null,
        relayLatencyMs: null,
        publicKeyReadable: false,
      },
      viewer: {
        canConnect: false,
        canFileTransfer: false,
        canManageRoles: false,
      },
    });

    const view = render(React.createElement(WebClientSettingsPage));

    await waitFor(() => {
      expect(
        view.getByText(
          'Your account lacks Web Remote Control permission. Please request access from an administrator.',
        ),
      ).toBeTruthy();
    });
    // Must NOT render Role Management jump link when canManageRoles is false
    expect(view.queryByText('Edit in Role Management ›')).toBeNull();
  });

  test('keeps saved co-located setup clean (!isDirty), preserves key on empty blur-cancel, and shows Role Management link when canManageRoles is true', async () => {
    mockGetSettings.mockResolvedValueOnce({
      enabled: true,
      allowedOrigin: 'https://console.example.com',
      idServerUrl: 'ws://hbbs:21118',
      relayServerUrl: 'ws://hbbr:21119',
      serverPublicKey: VALID_KEY,
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: 'https://console.example.com',
    });
    mockProbeSettings.mockResolvedValue({
      checkedAt: '2026-12-04T08:00:00.000Z',
      origin: {
        status: 'ok',
        effectiveOrigins: ['https://console.example.com'],
        inherited: false,
        siteFrontendOrigin: 'https://console.example.com',
      },
      publicKey: { status: 'ok' },
      idServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbs:21118',
        latencyMs: 2,
      },
      relayServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbr:21119',
        latencyMs: 3,
      },
      gatewayProbe: null,
      localServer: {
        available: true,
        source: 'docker',
        idServerUrl: 'ws://hbbs:21118',
        relayServerUrl: 'ws://hbbr:21119',
        idLatencyMs: 2,
        relayLatencyMs: 3,
        publicKeyReadable: true,
        serverPublicKey: VALID_KEY,
      },
      viewer: {
        canConnect: false,
        canFileTransfer: false,
        canManageRoles: true,
      },
    });
    mockUpdateSettings.mockResolvedValueOnce({
      enabled: true,
      allowedOrigin: 'https://console.example.com',
      idServerUrl: 'ws://hbbs:21118',
      relayServerUrl: 'ws://hbbr:21119',
      serverPublicKey: VALID_KEY,
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: 'https://console.example.com',
    });

    const view = render(React.createElement(WebClientSettingsPage));

    await waitFor(() => {
      expect(view.getByText('Edit in Role Management ›')).toBeTruthy();
    });
    // Auto-adopting matching local server must NOT trigger false "Unsaved" indicator.
    expect(view.queryByText(/Unsaved/)).toBeNull();

    // Switching to External, clicking Change Key, clearing, and blurring preserves VALID_KEY.
    fireEvent.click(view.getByText('External Server'));
    fireEvent.click(view.getByText('Change Key'));
    const keyInput = view.container.querySelector(
      '#fServerPublicKey',
    ) as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: '' } });
    fireEvent.blur(keyInput);
    expect(keyInput.value).toBe(MASKED_KEY);

    // Saving must transmit the real VALID_KEY, never the masked dots.
    fireEvent.click(view.getByText('Save'));
    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          serverPublicKey: VALID_KEY,
        }),
      );
    });
  });

  test('keeps invalid legacy origins visible with Remove buttons instead of blanking the list', async () => {
    mockGetSettings.mockResolvedValueOnce({
      enabled: false,
      allowedOrigin: 'http://192.168.1.5:21114\nhttps://console.example.com',
      idServerUrl: '',
      relayServerUrl: '',
      serverPublicKey: '',
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: '',
    });
    mockProbeSettings.mockResolvedValue({
      checkedAt: '2026-12-04T08:00:00.000Z',
      origin: {
        status: 'invalid',
        effectiveOrigins: [],
        inherited: false,
        siteFrontendOrigin: '',
      },
      publicKey: { status: 'unconfigured' },
      idServer: {
        status: 'unconfigured',
        code: 'unconfigured',
        url: '',
        latencyMs: null,
      },
      relayServer: {
        status: 'unconfigured',
        code: 'unconfigured',
        url: '',
        latencyMs: null,
      },
      gatewayProbe: null,
    });

    const view = render(React.createElement(WebClientSettingsPage));

    await waitFor(() => {
      expect(view.getByText('http://192.168.1.5:21114')).toBeTruthy();
      expect(view.getByText('https://console.example.com')).toBeTruthy();
    });
    const removeButtons = view.getAllByText('Remove');
    expect(removeButtons.length).toBe(2);
    fireEvent.click(removeButtons[0]);
    expect(view.queryByText('http://192.168.1.5:21114')).toBeNull();
    expect(view.getByText('https://console.example.com')).toBeTruthy();
  });

  test('does not overwrite a differently pinned server public key during automatic local discovery', async () => {
    const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');
    mockGetSettings.mockResolvedValueOnce({
      enabled: true,
      allowedOrigin: 'https://console.example.com',
      idServerUrl: 'ws://hbbs:21118',
      relayServerUrl: 'ws://hbbr:21119',
      serverPublicKey: VALID_KEY,
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: 'https://console.example.com',
    });
    mockProbeSettings.mockResolvedValue({
      checkedAt: '2026-12-04T08:00:00.000Z',
      origin: {
        status: 'ok',
        effectiveOrigins: ['https://console.example.com'],
        inherited: false,
        siteFrontendOrigin: 'https://console.example.com',
      },
      publicKey: { status: 'ok' },
      idServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbs:21118',
        latencyMs: 2,
      },
      relayServer: {
        status: 'ok',
        code: 'ok',
        url: 'ws://hbbr:21119',
        latencyMs: 3,
      },
      gatewayProbe: null,
      localServer: {
        available: true,
        source: 'docker',
        idServerUrl: 'ws://hbbs:21118',
        relayServerUrl: 'ws://hbbr:21119',
        idLatencyMs: 2,
        relayLatencyMs: 3,
        publicKeyReadable: true,
        serverPublicKey: OTHER_KEY,
      },
    });
    mockUpdateSettings.mockResolvedValueOnce({
      enabled: true,
      allowedOrigin: 'https://console.example.com',
      idServerUrl: 'ws://hbbs:21118',
      relayServerUrl: 'ws://hbbr:21119',
      serverPublicKey: VALID_KEY,
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: 'https://console.example.com',
    });

    const view = render(React.createElement(WebClientSettingsPage));
    await waitFor(() => {
      const keyInput = view.container.querySelector(
        '#fServerPublicKey',
      ) as HTMLInputElement;
      expect(keyInput?.value).toBe(MASKED_KEY);
    });
    // Must stay in External mode and preserve VALID_KEY rather than adopting OTHER_KEY
    fireEvent.click(view.getByText('Save'));
    await waitFor(() => {
      expect(mockUpdateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ serverPublicKey: VALID_KEY }),
      );
    });
  });

  test('renders master enable switch inside Console Gateway node and avoids hardcoded 21118/21119 labels', async () => {
    mockGetSettings.mockResolvedValueOnce({
      enabled: false,
      allowedOrigin: 'https://console.example.com',
      idServerUrl: 'wss://id.custom.example/ws/id',
      relayServerUrl: 'wss://relay.custom.example/ws/relay',
      serverPublicKey: VALID_KEY,
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: 'https://console.example.com',
    });
    mockProbeSettings.mockResolvedValue({
      checkedAt: '2026-12-04T08:00:00.000Z',
      origin: {
        status: 'ok',
        effectiveOrigins: ['https://console.example.com'],
        inherited: false,
        siteFrontendOrigin: 'https://console.example.com',
      },
      publicKey: { status: 'ok' },
      idServer: {
        status: 'error',
        code: 'connection_refused',
        url: 'wss://id.custom.example/ws/id',
        latencyMs: null,
      },
      relayServer: {
        status: 'unconfigured',
        code: 'unconfigured',
        url: '',
        latencyMs: null,
      },
      gatewayProbe: null,
    });

    const view = render(React.createElement(WebClientSettingsPage));
    await waitFor(() => {
      const sw = view.container.querySelector('#masterWebClientSwitch');
      expect(sw).toBeTruthy();
      expect(sw?.getAttribute('aria-checked')).toBe('false');
    });

    // Hardcoded default port chips must never appear on custom URLs.
    expect(view.queryByText('21118')).toBeNull();
    expect(view.queryByText('21119')).toBeNull();

    // Toggling inline switch inside Console Gateway node flips enabled state.
    const sw = view.container.querySelector('#masterWebClientSwitch');
    expect(sw).toBeTruthy();
    if (sw) {
      fireEvent.click(sw);
      expect(sw.getAttribute('aria-checked')).toBe('true');
    }

    // Both Controlled Relay (hbbs/hbbr) and WebRTC (STUN / TURN) nodes render
    // simultaneously in the unified topology without switching tabs.
    expect(view.getByText('hbbs · ID & Key')).toBeTruthy();
    expect(view.getByText('hbbr · Relay')).toBeTruthy();
    expect(view.getByText('STUN / TURN')).toBeTruthy();
  });

  test('keeps Console, hbbs, and hbbr nodes out of error state on path-only reachability failures', async () => {
    mockGetSettings.mockResolvedValueOnce({
      enabled: true,
      allowedOrigin: 'https://console.example.com',
      idServerUrl: 'wss://id.unreachable.example/ws/id',
      relayServerUrl: 'wss://relay.unreachable.example/ws/relay',
      serverPublicKey: VALID_KEY,
      idUpstreamUrl: '',
      relayUpstreamUrl: '',
      siteFrontendOrigin: 'https://console.example.com',
    });
    mockProbeSettings.mockResolvedValue({
      checkedAt: '2026-12-04T08:00:00.000Z',
      origin: {
        status: 'ok',
        effectiveOrigins: ['https://console.example.com'],
        inherited: false,
        siteFrontendOrigin: 'https://console.example.com',
      },
      publicKey: { status: 'ok' },
      idServer: {
        status: 'error',
        code: 'dns_not_found',
        url: 'wss://id.unreachable.example/ws/id',
        latencyMs: null,
      },
      relayServer: {
        status: 'error',
        code: 'connection_refused',
        url: 'wss://relay.unreachable.example/ws/relay',
        latencyMs: null,
      },
      gatewayProbe: null,
    });
    mockProbeGateway.mockResolvedValue({
      status: 'error',
      code: 'upgrade_failed',
      latencyMs: null,
    });

    const view = render(React.createElement(WebClientSettingsPage));
    await waitFor(() => {
      expect(view.getByText('Route Blocked')).toBeTruthy();
    });

    // Reverse-proxy & upstream network failures belong to wires, not node cards.
    expect(view.container.querySelectorAll('.nodeStateError').length).toBe(0);
    expect(view.container.querySelectorAll('.nodeErrorBadge').length).toBe(0);
  });
});
