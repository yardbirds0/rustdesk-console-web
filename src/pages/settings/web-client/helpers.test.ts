/** @jest-environment node */
import { describe, expect, test } from '@jest/globals';
import {
  buildInitialOrigins,
  evaluateTargetDevice,
  getLoopbackPresetOrigins,
  isValidServerPublicKey,
  isValidWsUrl,
  maskServerPublicKey,
  normalizeOriginEntry,
  parseSemverWebRtcCapable,
  resolveEffectiveOrigins,
} from './helpers';

const VALID_KEY = Buffer.alloc(32, 7).toString('base64');

describe('web-client settings helpers', () => {
  test('masks server public key to leading 4 + fixed dots + trailing 4 (length-independent)', () => {
    expect(maskServerPublicKey('')).toBe('');
    expect(maskServerPublicKey('short')).toBe('••••••••');
    const masked = maskServerPublicKey(VALID_KEY);
    expect(masked).toBe(
      `${VALID_KEY.slice(0, 4)}••••••••${VALID_KEY.slice(-4)}`,
    );
    // Fixed 8 privacy bullets regardless of original length
    expect(masked.length).toBe(16);
  });

  test('validates ws/wss URLs, origins, and canonical 32-byte keys', () => {
    expect(isValidWsUrl('ws://hbbs:21118')).toBe(true);
    expect(isValidWsUrl('wss://id.example.com/ws/id')).toBe(true);
    expect(isValidWsUrl('https://id.example.com')).toBe(false);
    expect(isValidWsUrl('ws://user:pass@hbbs:21118')).toBe(false);

    expect(normalizeOriginEntry('https://console.example.com/')).toBe(
      'https://console.example.com',
    );
    expect(normalizeOriginEntry('http://localhost:21114')).toBe(
      'http://localhost:21114',
    );
    expect(normalizeOriginEntry('http://127.0.0.1:21114')).toBe(
      'http://127.0.0.1:21114',
    );
    expect(normalizeOriginEntry('http://192.168.1.10:21114')).toBeNull();
    expect(normalizeOriginEntry('https://console.example.com/path')).toBeNull();

    expect(isValidServerPublicKey(VALID_KEY)).toBe(true);
    expect(isValidServerPublicKey(`  ${VALID_KEY}\n`)).toBe(true);
    expect(isValidServerPublicKey('not-a-key')).toBe(false);
  });

  test('Option A origin initialization: inherits site URL on HTTPS, auto-prefills exact port on loopback first visit', () => {
    expect(
      buildInitialOrigins(
        false,
        '',
        'https://console.example.com',
        'https://console.example.com',
      ),
    ).toEqual([]);

    expect(buildInitialOrigins(false, '', '', 'http://localhost:8080')).toEqual(
      ['http://localhost:8080', 'http://127.0.0.1:8080'],
    );

    expect(buildInitialOrigins(false, '', '', 'http://127.0.0.1')).toEqual([
      'http://localhost',
      'http://127.0.0.1',
    ]);

    expect(buildInitialOrigins(false, '', '', 'http://[::1]:8080')).toEqual([
      'http://localhost:8080',
      'http://127.0.0.1:8080',
      'http://[::1]:8080',
    ]);

    expect(getLoopbackPresetOrigins('http://dev.localhost:9000')).toEqual([
      'http://localhost:9000',
      'http://127.0.0.1:9000',
      'http://dev.localhost:9000',
    ]);

    expect(
      buildInitialOrigins(
        true,
        'https://a.example.com\nhttps://b.example.com',
        'https://console.example.com',
        'http://localhost:21114',
      ),
    ).toEqual(['https://a.example.com', 'https://b.example.com']);

    expect(getLoopbackPresetOrigins('http://localhost:9000')).toEqual([
      'http://localhost:9000',
      'http://127.0.0.1:9000',
    ]);
    expect(getLoopbackPresetOrigins('https://console.example.com')).toEqual([
      'http://localhost:21114',
      'http://127.0.0.1:21114',
    ]);
  });

  test('resolves inherited vs custom origin lists', () => {
    expect(
      resolveEffectiveOrigins([], 'https://console.example.com/app'),
    ).toEqual({
      origins: ['https://console.example.com'],
      inherited: true,
      valid: true,
    });

    expect(
      resolveEffectiveOrigins(
        ['https://console.example.com', 'http://localhost:21114'],
        'https://console.example.com',
      ),
    ).toEqual({
      origins: ['https://console.example.com', 'http://localhost:21114'],
      inherited: false,
      valid: true,
    });
  });

  test('evaluates 4-factor target device readiness and WebRTC version capability', () => {
    expect(parseSemverWebRtcCapable('1.5.0')).toBe(true);
    expect(parseSemverWebRtcCapable('1.5.2-1')).toBe(true);
    expect(parseSemverWebRtcCapable('1.4.9')).toBe(false);

    const ready = evaluateTargetDevice(
      {
        found: true,
        uuid: 'u1',
        id: '123456789',
        authorized: true,
        deviceStatus: 'ACTIVE',
        consoleOnline: true,
        lastOnline: new Date().toISOString(),
        hbbsStatus: 'online',
        version: '1.5.2',
        webrtcCapable: true,
      },
      undefined,
      true,
    );
    expect(ready.allReady).toBe(true);
    expect(ready.passed).toBe(4);
    expect(ready.webrtcCapable).toBe(true);

    const blocked = evaluateTargetDevice(
      {
        found: true,
        uuid: 'u2',
        id: '987654321',
        authorized: false,
        deviceStatus: 'DUPLICATE',
        consoleOnline: false,
        lastOnline: null,
        hbbsStatus: 'banned',
        version: '1.3.9',
        webrtcCapable: false,
      },
      undefined,
      false,
    );
    expect(blocked.allReady).toBe(false);
    expect(blocked.passed).toBe(0);
    expect(blocked.firstBlockerKey).toBe('deviceCheck.noConnectPerm');
    expect(blocked.webrtcCapable).toBe(false);

    // Unavailable hbbs stays non-blocking, but passed only counts confirmed ok checks (3/4).
    const noHbbs = evaluateTargetDevice(
      {
        found: true,
        uuid: 'u3',
        id: '111222333',
        authorized: true,
        deviceStatus: 'ACTIVE',
        consoleOnline: true,
        lastOnline: new Date().toISOString(),
        hbbsStatus: 'unavailable',
        hbbsStatusSource: 'mismatched',
        version: '1.5.0',
        webrtcCapable: true,
      },
      undefined,
      true,
    );
    expect(noHbbs.allReady).toBe(true);
    expect(noHbbs.passed).toBe(3);
    expect(noHbbs.checks.find((c) => c.key === 'hbbs')?.detailKey).toBe(
      'deviceCheck.hbbsMismatched',
    );

    // Without a matching device probe, access remains unverified rather than assuming scope.
    const unprobed = evaluateTargetDevice(
      undefined,
      {
        guid: 'u4',
        id: '444555666',
        status: 1,
        is_online: true,
      } as API.DeviceItem,
      true,
    );
    expect(unprobed.allReady).toBe(false);
    expect(unprobed.passed).toBe(2);
    expect(unprobed.firstBlockerKey).toBe('deviceCheck.unverified');
  });
});
