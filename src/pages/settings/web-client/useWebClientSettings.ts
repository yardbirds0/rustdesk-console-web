import { useIntl, useModel } from '@umijs/max';
import { message as messageApi } from 'antd';
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import createAccess from '@/access';
import {
  type GatewayProbeResult,
  probeGatewaySocket,
} from '@/features/web-client/core/gateway';
import {
  loadIceServersText,
  parseIceServersText,
  saveIceServers,
} from '@/features/web-client/core/ice-config';
import {
  getAdminDeviceList,
  getWebClientSettings,
  probeWebClientSettings,
  updateWebClientSettings,
} from '@/services/rustdesk-console';
import {
  buildInitialOrigins,
  evaluateTargetDevice,
  isSecureOriginForWebClient,
  isValidServerPublicKey,
  isValidWsUrl,
  MAX_ALLOWED_ORIGINS,
  normalizeOriginEntry,
  resolveEffectiveOrigins,
} from './helpers';
import { deriveRouteState } from './statusDerived';
import { EMPTY_DRAFT, type EffectiveServers, type FormDraft } from './types';

export function resolveEffectiveServers(
  targetDraft: FormDraft,
  localInfo?: API.WebClientLocalServerDiscovery,
): EffectiveServers {
  if (targetDraft.serverMode === 'local' && localInfo?.available) {
    return {
      idServerUrl: localInfo.idServerUrl,
      relayServerUrl: localInfo.relayServerUrl,
      serverPublicKey:
        localInfo.publicKeyReadable && localInfo.serverPublicKey
          ? localInfo.serverPublicKey
          : targetDraft.serverPublicKey,
    };
  }
  return {
    idServerUrl: targetDraft.idServerUrl,
    relayServerUrl: targetDraft.relayServerUrl,
    serverPublicKey: targetDraft.serverPublicKey,
  };
}

function buildPersistedSignature(
  targetDraft: FormDraft,
  localInfo: API.WebClientLocalServerDiscovery | undefined,
  iceText: string,
): string {
  const eff = resolveEffectiveServers(targetDraft, localInfo);
  return JSON.stringify({
    enabled: targetDraft.enabled,
    allowedOrigin: targetDraft.customOrigins.join('\n'),
    idServerUrl: eff.idServerUrl.trim(),
    relayServerUrl: eff.relayServerUrl.trim(),
    serverPublicKey: eff.serverPublicKey.trim(),
    iceServersText: iceText.trim(),
  });
}

export function useWebClientSettings() {
  const intl = useIntl();
  const { initialState } = useModel('@@initialState');
  const access = useMemo(() => createAccess(initialState), [initialState]);

  const browserOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const secureContext = isSecureOriginForWebClient(browserOrigin);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const [siteFrontendOrigin, setSiteFrontendOrigin] = useState<string>('');
  const [draft, setDraftState] = useState<FormDraft>(EMPTY_DRAFT);
  const [iceServersText, setIceServersText] = useState<string>(() =>
    loadIceServersText(),
  );
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    buildPersistedSignature(EMPTY_DRAFT, undefined, loadIceServersText()),
  );

  const [newOriginInput, setNewOriginInput] = useState('');
  const [originError, setOriginError] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [keyDraftInput, setKeyDraftInput] = useState('');
  const [nginxOpen, setNginxOpen] = useState(false);
  const [probeFailed, setProbeFailed] = useState(false);

  const [devices, setDevices] = useState<API.DeviceItem[]>([]);
  const [selectedDeviceUuid, setSelectedDeviceUuid] = useState<
    string | undefined
  >(undefined);
  const [localServer, setLocalServer] = useState<
    API.WebClientLocalServerDiscovery | undefined
  >(undefined);
  const [probeResult, setProbeResult] = useState<
    API.WebClientProbeResult | undefined
  >(undefined);
  const [gatewayProbe, setGatewayProbe] = useState<
    GatewayProbeResult | undefined
  >(undefined);

  const mountedRef = useRef(true);
  const probeSeqRef = useRef(0);
  const originsTouchedRef = useRef(false);
  const draftVersionRef = useRef(0);
  const baselineDraftRef = useRef<FormDraft>(EMPTY_DRAFT);
  const selectedDeviceUuidRef = useRef<string | undefined>(undefined);

  const setDraft = useCallback<Dispatch<SetStateAction<FormDraft>>>(
    (updater) => {
      draftVersionRef.current += 1;
      setDraftState(updater);
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      probeSeqRef.current += 1;
    };
  }, []);

  const runProbe = useCallback(
    async (options?: {
      targetDraft?: FormDraft;
      discoverLocal?: boolean;
      deviceUuid?: string;
      localInfo?: API.WebClientLocalServerDiscovery;
      autoAdoptLocal?: boolean;
      applyInitialOriginsOn404?: boolean;
      userInitiated?: boolean;
      notifyOnError?: boolean;
    }) => {
      const seq = ++probeSeqRef.current;
      const activeDraft = options?.targetDraft ?? draft;
      const activeLocal = options?.localInfo ?? localServer;
      const eff = resolveEffectiveServers(activeDraft, activeLocal);

      setProbing(true);
      try {
        const res = await probeWebClientSettings({
          allowedOrigin: activeDraft.customOrigins.join('\n'),
          idServerUrl: eff.idServerUrl.trim(),
          relayServerUrl: eff.relayServerUrl.trim(),
          serverPublicKey: eff.serverPublicKey.trim(),
          discoverLocal: options?.discoverLocal ?? true,
          ...(options?.deviceUuid ? { deviceUuid: options.deviceUuid } : {}),
        });
        if (!mountedRef.current || seq !== probeSeqRef.current) return;

        setProbeFailed(false);
        setProbeResult(res);
        const discoveredSiteOrigin = res.origin.siteFrontendOrigin || '';
        if (discoveredSiteOrigin) {
          setSiteFrontendOrigin(discoveredSiteOrigin);
        }

        if (options?.applyInitialOriginsOn404 && !originsTouchedRef.current) {
          const resolvedInitialOrigins = buildInitialOrigins(
            false,
            '',
            discoveredSiteOrigin,
            browserOrigin,
          );
          const rebasedBaseline: FormDraft = {
            ...baselineDraftRef.current,
            customOrigins: resolvedInitialOrigins,
          };
          baselineDraftRef.current = rebasedBaseline;
          setSavedSnapshot(
            buildPersistedSignature(
              rebasedBaseline,
              res.localServer ?? activeLocal,
              iceServersText,
            ),
          );
          setDraftState((prev) => {
            if (originsTouchedRef.current) return prev;
            if (
              prev.customOrigins.length === resolvedInitialOrigins.length &&
              prev.customOrigins.every(
                (v, i) => v === resolvedInitialOrigins[i],
              )
            ) {
              return prev;
            }
            return { ...prev, customOrigins: resolvedInitialOrigins };
          });
        }

        if (res.localServer) {
          const detected = res.localServer;
          setLocalServer(detected);
          if (options?.autoAdoptLocal && detected.available) {
            const hasEmptyServers =
              !activeDraft.idServerUrl && !activeDraft.relayServerUrl;
            const urlsMatch =
              activeDraft.idServerUrl.trim() === detected.idServerUrl &&
              activeDraft.relayServerUrl.trim() === detected.relayServerUrl;
            const keyAgrees =
              !activeDraft.serverPublicKey.trim() ||
              !detected.serverPublicKey ||
              activeDraft.serverPublicKey.trim() === detected.serverPublicKey;
            const matchesLocal = hasEmptyServers || (urlsMatch && keyAgrees);
            if (matchesLocal) {
              setDraftState((prev) => {
                const serversUntouched =
                  prev.idServerUrl === activeDraft.idServerUrl &&
                  prev.relayServerUrl === activeDraft.relayServerUrl &&
                  prev.serverPublicKey === activeDraft.serverPublicKey;
                if (!serversUntouched) return prev;
                return {
                  ...prev,
                  serverMode: 'local',
                  idServerUrl: detected.idServerUrl,
                  relayServerUrl: detected.relayServerUrl,
                  serverPublicKey:
                    detected.publicKeyReadable && detected.serverPublicKey
                      ? detected.serverPublicKey
                      : prev.serverPublicKey,
                };
              });
              if (
                hasEmptyServers &&
                detected.idLatencyMs !== null &&
                detected.relayLatencyMs !== null
              ) {
                setProbeResult((prev) =>
                  prev
                    ? {
                        ...prev,
                        idServer: {
                          status: 'ok',
                          code: 'ok',
                          url: detected.idServerUrl,
                          latencyMs: detected.idLatencyMs,
                        },
                        relayServer: {
                          status: 'ok',
                          code: 'ok',
                          url: detected.relayServerUrl,
                          latencyMs: detected.relayLatencyMs,
                        },
                        publicKey:
                          detected.publicKeyReadable && detected.serverPublicKey
                            ? { status: 'ok' }
                            : prev.publicKey,
                      }
                    : prev,
                );
              }
            }
          }
        }

        if (res.gatewayProbe && browserOrigin) {
          const gw = await probeGatewaySocket(res.gatewayProbe, browserOrigin);
          if (!mountedRef.current || seq !== probeSeqRef.current) return;
          setGatewayProbe(gw);
          if (gw.status === 'error' && gw.code !== 'insecure_origin') {
            setNginxOpen(true);
          }
        } else {
          setGatewayProbe(undefined);
        }
      } catch {
        if (mountedRef.current && seq === probeSeqRef.current) {
          setProbeFailed(true);
          setGatewayProbe(undefined);
          if (options?.userInitiated || options?.notifyOnError) {
            messageApi.error(
              intl.formatMessage({
                id: 'pages.webClientSettings.probeFailed',
                defaultMessage:
                  'Connectivity probe request failed. Check network or Console service status.',
              }),
            );
          }
        }
      } finally {
        if (mountedRef.current && seq === probeSeqRef.current) {
          setProbing(false);
        }
      }
    },
    [browserOrigin, draft, iceServersText, intl, localServer],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    originsTouchedRef.current = false;
    let configExists = false;
    let initialDraft: FormDraft = EMPTY_DRAFT;
    let initialSiteOrigin = '';

    try {
      const [settingsRes, devicesRes] = await Promise.all([
        getWebClientSettings().catch((err: unknown) => {
          const status = (err as { response?: { status?: number } })?.response
            ?.status;
          if (status === 404) return null;
          throw err;
        }),
        getAdminDeviceList(
          { current: 1, pageSize: 50 },
          { skipErrorHandler: true },
        ).catch(() => ({ data: [] as API.DeviceItem[], total: 0 })),
      ]);
      if (!mountedRef.current) return;

      setLoadFailed(false);

      const sortedDevices = [...(devicesRes?.data ?? [])].sort((a, b) => {
        if (Boolean(a.is_online) !== Boolean(b.is_online)) {
          return a.is_online ? -1 : 1;
        }
        if (a.status !== b.status) return (b.status ?? 0) - (a.status ?? 0);
        return a.id.localeCompare(b.id);
      });
      setDevices(sortedDevices);
      const firstDeviceUuid = sortedDevices[0]?.guid;
      const nextSelectedUuid =
        selectedDeviceUuidRef.current &&
        sortedDevices.some((d) => d.guid === selectedDeviceUuidRef.current)
          ? selectedDeviceUuidRef.current
          : firstDeviceUuid;
      selectedDeviceUuidRef.current = nextSelectedUuid;
      setSelectedDeviceUuid(nextSelectedUuid);

      const loadedIceText = loadIceServersText();
      setIceServersText(loadedIceText);

      if (settingsRes) {
        configExists = true;
        initialSiteOrigin = settingsRes.siteFrontendOrigin || '';
        initialDraft = {
          enabled: Boolean(settingsRes.enabled),
          serverMode: 'external',
          customOrigins: buildInitialOrigins(
            true,
            settingsRes.allowedOrigin,
            initialSiteOrigin,
            browserOrigin,
          ),
          idServerUrl: settingsRes.idServerUrl || '',
          relayServerUrl: settingsRes.relayServerUrl || '',
          serverPublicKey: settingsRes.serverPublicKey || '',
        };
      } else {
        initialDraft = {
          ...EMPTY_DRAFT,
          customOrigins: buildInitialOrigins(
            false,
            '',
            initialSiteOrigin,
            browserOrigin,
          ),
        };
      }

      setSiteFrontendOrigin(initialSiteOrigin);
      baselineDraftRef.current = initialDraft;
      setDraftState(initialDraft);
      setSavedSnapshot(
        buildPersistedSignature(initialDraft, undefined, loadedIceText),
      );
      setEditingKey(false);
      setKeyDraftInput('');

      void runProbe({
        targetDraft: initialDraft,
        discoverLocal: true,
        deviceUuid: nextSelectedUuid,
        autoAdoptLocal: !configExists || Boolean(initialDraft.idServerUrl),
        applyInitialOriginsOn404: !configExists,
      });
    } catch {
      if (mountedRef.current) setLoadFailed(true);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [browserOrigin]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSelectDevice = (uuid: string | undefined) => {
    selectedDeviceUuidRef.current = uuid;
    setSelectedDeviceUuid(uuid);
    void runProbe({ discoverLocal: false, deviceUuid: uuid });
  };

  const handleAddOrigin = (raw: string) => {
    const normalized = normalizeOriginEntry(raw, false);
    if (!normalized) {
      setOriginError(
        intl.formatMessage({
          id: 'pages.webClientSettings.originAddInvalid',
          defaultMessage:
            'Must be https:// or loopback http://localhost / 127.0.0.1 (include non-default port, no path).',
        }),
      );
      return;
    }

    const next = [...draft.customOrigins];
    if (next.length === 0 && siteFrontendOrigin) {
      const siteNorm = normalizeOriginEntry(siteFrontendOrigin, true);
      if (siteNorm && siteNorm !== normalized) next.push(siteNorm);
    }
    if (!next.includes(normalized)) {
      if (next.length >= MAX_ALLOWED_ORIGINS) {
        setOriginError(
          intl.formatMessage(
            {
              id: 'pages.webClientSettings.originMaxReached',
              defaultMessage:
                'At most {max} allowed origins can be configured.',
            },
            { max: MAX_ALLOWED_ORIGINS },
          ),
        );
        return;
      }
      next.push(normalized);
    }

    originsTouchedRef.current = true;
    setOriginError('');
    setDraft((prev) => ({ ...prev, customOrigins: next }));
    setNewOriginInput('');
  };

  const handleRemoveOrigin = (index: number) => {
    originsTouchedRef.current = true;
    setOriginError('');
    setDraft((prev) => ({
      ...prev,
      customOrigins: prev.customOrigins.filter((_, idx) => idx !== index),
    }));
  };

  const handleRestoreSiteDefault = () => {
    originsTouchedRef.current = true;
    setOriginError('');
    setDraft((prev) => ({ ...prev, customOrigins: [] }));
  };

  const handleStartEditKey = () => {
    setEditingKey(true);
    setKeyDraftInput('');
  };

  const handleKeyChange = (value: string) => {
    if (!editingKey) setEditingKey(true);
    setKeyDraftInput(value);
  };

  const handleKeyBlur = () => {
    if (!editingKey) return;
    const trimmed = keyDraftInput.trim();
    if (trimmed) {
      setDraft((prev) => ({ ...prev, serverPublicKey: trimmed }));
    }
    setEditingKey(false);
    setKeyDraftInput('');
  };

  const handleSave = async () => {
    const stagedKey = editingKey ? keyDraftInput.trim() : '';
    const effectiveDraft: FormDraft = stagedKey
      ? { ...draft, serverPublicKey: stagedKey }
      : draft;
    const eff = resolveEffectiveServers(effectiveDraft, localServer);
    const originRes = resolveEffectiveOrigins(
      effectiveDraft.customOrigins,
      siteFrontendOrigin,
    );

    if (effectiveDraft.enabled) {
      const missing: string[] = [];
      if (!originRes.valid || originRes.origins.length === 0) {
        missing.push(
          intl.formatMessage({
            id: 'pages.webClientSettings.section.entry',
            defaultMessage: 'Allowed Origins',
          }),
        );
      }
      if (!isValidWsUrl(eff.idServerUrl)) {
        missing.push(
          intl.formatMessage({
            id: 'pages.webClientSettings.idServerUrl',
            defaultMessage: 'ID Server (hbbs)',
          }),
        );
      }
      if (!isValidWsUrl(eff.relayServerUrl)) {
        missing.push(
          intl.formatMessage({
            id: 'pages.webClientSettings.relayServerUrl',
            defaultMessage: 'Relay Server (hbbr)',
          }),
        );
      }
      if (!isValidServerPublicKey(eff.serverPublicKey)) {
        missing.push(
          intl.formatMessage({
            id: 'pages.webClientSettings.serverPublicKey',
            defaultMessage: 'Server Public Key',
          }),
        );
      }
      if (missing.length > 0) {
        messageApi.error(
          intl.formatMessage(
            {
              id: 'pages.webClientSettings.saveIncomplete',
              defaultMessage: 'Please complete valid values for: {fields}',
            },
            { fields: missing.join(' / ') },
          ),
        );
        return;
      }
    }

    const saveStartVersion = draftVersionRef.current;
    setSaving(true);
    try {
      const updated = await updateWebClientSettings({
        enabled: effectiveDraft.enabled,
        allowedOrigin: effectiveDraft.customOrigins.join('\n'),
        idServerUrl: eff.idServerUrl.trim(),
        relayServerUrl: eff.relayServerUrl.trim(),
        serverPublicKey: eff.serverPublicKey.trim(),
      });
      const parsedIce = parseIceServersText(iceServersText);
      saveIceServers(parsedIce);
      const nextIceText = loadIceServersText();
      setIceServersText(nextIceText);

      const nextDraft: FormDraft = {
        ...effectiveDraft,
        enabled: Boolean(updated.enabled),
        idServerUrl: updated.idServerUrl || eff.idServerUrl.trim(),
        relayServerUrl: updated.relayServerUrl || eff.relayServerUrl.trim(),
        serverPublicKey: updated.serverPublicKey || eff.serverPublicKey.trim(),
      };
      baselineDraftRef.current = nextDraft;
      setSavedSnapshot(
        buildPersistedSignature(nextDraft, localServer, nextIceText),
      );
      if (draftVersionRef.current === saveStartVersion) {
        setDraftState(nextDraft);
        setEditingKey(false);
        setKeyDraftInput('');
      }
      messageApi.success(
        intl.formatMessage({
          id: 'pages.webClientSettings.saveSuccess',
          defaultMessage: 'Web client configuration saved successfully',
        }),
      );
      void runProbe({
        targetDraft: nextDraft,
        discoverLocal: true,
        deviceUuid: selectedDeviceUuidRef.current,
        notifyOnError: true,
      });
    } catch (error: unknown) {
      const issues = (
        error as {
          response?: { data?: { issues?: API.WebClientSettingsIssue[] } };
        }
      )?.response?.data?.issues;
      if (Array.isArray(issues) && issues.length > 0) {
        messageApi.error(
          issues
            .map((item) =>
              intl.formatMessage({
                id: `pages.webClientSettings.validation.${item.field}`,
                defaultMessage: item.message,
              }),
            )
            .join('; '),
        );
      } else {
        messageApi.error(
          intl.formatMessage({
            id: 'pages.webClientSettings.saveFailed',
            defaultMessage: 'Failed to save web client configuration',
          }),
        );
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const effServers = resolveEffectiveServers(draft, localServer);
  const viewer: API.WebClientViewerPermissions = probeResult?.viewer ?? {
    canConnect: access.canWebClientConnect,
    canFileTransfer: access.canWebClientFileTransfer,
    canManageRoles: access.isSuperAdmin || access.canRolesAssign,
  };
  const selectedDeviceItem = useMemo(
    () => devices.find((d) => d.guid === selectedDeviceUuid),
    [devices, selectedDeviceUuid],
  );
  const matchedDeviceProbe =
    selectedDeviceUuid && probeResult?.device?.uuid === selectedDeviceUuid
      ? probeResult.device
      : undefined;
  const deviceEval = useMemo(
    () =>
      evaluateTargetDevice(
        matchedDeviceProbe,
        selectedDeviceItem,
        viewer.canConnect,
      ),
    [matchedDeviceProbe, selectedDeviceItem, viewer.canConnect],
  );
  const derived = useMemo(
    () =>
      deriveRouteState({
        draft,
        effServers,
        siteFrontendOrigin,
        browserOrigin,
        secureContext,
        probing,
        probeFailed,
        probeResult,
        gatewayProbe,
        deviceEval,
      }),
    [
      draft,
      effServers,
      siteFrontendOrigin,
      browserOrigin,
      secureContext,
      probing,
      probeFailed,
      probeResult,
      gatewayProbe,
      deviceEval,
    ],
  );

  const currentSignature = buildPersistedSignature(
    draft,
    localServer,
    iceServersText,
  );
  const isDirty = currentSignature !== savedSnapshot;
  const isLocalMode =
    draft.serverMode === 'local' && Boolean(localServer?.available);
  const keyLocked =
    isLocalMode &&
    Boolean(localServer?.publicKeyReadable && localServer?.serverPublicKey);
  const viewerDisplayName =
    initialState?.currentUser?.display_name ||
    initialState?.currentUser?.name ||
    '';

  return {
    browserOrigin,
    secureContext,
    loading,
    saving,
    probing,
    loadFailed,
    siteFrontendOrigin,
    draft,
    setDraft,
    iceServersText,
    setIceServersText,
    newOriginInput,
    setNewOriginInput,
    originError,
    setOriginError,
    editingKey,
    setEditingKey,
    keyDraftInput,
    setKeyDraftInput,
    nginxOpen,
    setNginxOpen,
    devices,
    selectedDeviceUuid,
    selectedDeviceItem,
    localServer,
    probeResult,
    gatewayProbe,
    effServers,
    viewer,
    viewerDisplayName,
    deviceEval,
    derived,
    isDirty,
    isLocalMode,
    keyLocked,
    loadAll,
    runProbe,
    handleSelectDevice,
    handleAddOrigin,
    handleRemoveOrigin,
    handleRestoreSiteDefault,
    handleStartEditKey,
    handleKeyChange,
    handleKeyBlur,
    handleSave,
  };
}
