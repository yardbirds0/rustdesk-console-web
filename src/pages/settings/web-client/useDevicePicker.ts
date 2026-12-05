import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAdminDeviceList } from '@/services/rustdesk-console';

function mergeSortedDevices(
  items: API.DeviceItem[],
  pinned?: API.DeviceItem,
): API.DeviceItem[] {
  const byGuid = new Map<string, API.DeviceItem>();
  for (const item of items) {
    if (item?.guid) byGuid.set(item.guid, item);
  }
  if (pinned?.guid && !byGuid.has(pinned.guid)) {
    byGuid.set(pinned.guid, pinned);
  }
  return [...byGuid.values()].sort((a, b) => {
    if (Boolean(a.is_online) !== Boolean(b.is_online)) {
      return a.is_online ? -1 : 1;
    }
    if (a.status !== b.status) return (b.status ?? 0) - (a.status ?? 0);
    return a.id.localeCompare(b.id);
  });
}

export function useDevicePicker() {
  const [devices, setDevices] = useState<API.DeviceItem[]>([]);
  const [devicesTotal, setDevicesTotal] = useState(0);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [selectedDeviceUuid, setSelectedDeviceUuid] = useState<
    string | undefined
  >(undefined);

  const mountedRef = useRef(true);
  const selectedDeviceUuidRef = useRef<string | undefined>(undefined);
  const selectedDeviceItemRef = useRef<API.DeviceItem | undefined>(undefined);
  const deviceSearchRef = useRef('');
  const devicePageRef = useRef(1);
  const deviceSearchSeqRef = useRef(0);
  const deviceSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      deviceSearchSeqRef.current += 1;
      if (deviceSearchTimerRef.current) {
        clearTimeout(deviceSearchTimerRef.current);
      }
    };
  }, []);

  const hydrateInitialDevices = useCallback(
    (items: API.DeviceItem[], total?: number): string | undefined => {
      const sorted = mergeSortedDevices(items, selectedDeviceItemRef.current);
      deviceSearchRef.current = '';
      devicePageRef.current = 1;
      setDevices(sorted);
      setDevicesTotal(total ?? sorted.length);
      const firstUuid = sorted[0]?.guid;
      const nextUuid =
        selectedDeviceUuidRef.current &&
        sorted.some((d) => d.guid === selectedDeviceUuidRef.current)
          ? selectedDeviceUuidRef.current
          : firstUuid;
      selectedDeviceUuidRef.current = nextUuid;
      selectedDeviceItemRef.current = sorted.find((d) => d.guid === nextUuid);
      setSelectedDeviceUuid(nextUuid);
      return nextUuid;
    },
    [],
  );

  const fetchDevicesPage = useCallback(
    async (keyword: string, page: number, append: boolean) => {
      const seq = ++deviceSearchSeqRef.current;
      setDevicesLoading(true);
      try {
        let fetched: API.DeviceItem[] = [];
        let total = 0;
        if (keyword) {
          const compactId = keyword.replace(/\s+/g, '');
          const [byId, byName] = await Promise.all([
            getAdminDeviceList(
              { current: page, pageSize: 50, id: compactId },
              { skipErrorHandler: true },
            ).catch(() => ({ data: [] as API.DeviceItem[], total: 0 })),
            getAdminDeviceList(
              { current: page, pageSize: 50, device_name: keyword },
              { skipErrorHandler: true },
            ).catch(() => ({ data: [] as API.DeviceItem[], total: 0 })),
          ]);
          fetched = [...(byId?.data ?? []), ...(byName?.data ?? [])];
          total = Math.max(byId?.total ?? 0, byName?.total ?? 0);
        } else {
          const res = await getAdminDeviceList(
            { current: page, pageSize: 50 },
            { skipErrorHandler: true },
          ).catch(() => ({ data: [] as API.DeviceItem[], total: 0 }));
          fetched = res?.data ?? [];
          total = res?.total ?? fetched.length;
        }
        if (!mountedRef.current || seq !== deviceSearchSeqRef.current) return;
        devicePageRef.current = page;
        setDevicesTotal(total);
        setDevices((prev) =>
          mergeSortedDevices(
            append ? [...prev, ...fetched] : fetched,
            selectedDeviceItemRef.current,
          ),
        );
      } finally {
        if (mountedRef.current && seq === deviceSearchSeqRef.current) {
          setDevicesLoading(false);
        }
      }
    },
    [],
  );

  const handleSearchDevices = useCallback(
    (raw: string) => {
      const keyword = raw.trim();
      deviceSearchRef.current = keyword;
      if (deviceSearchTimerRef.current) {
        clearTimeout(deviceSearchTimerRef.current);
      }
      deviceSearchTimerRef.current = setTimeout(() => {
        void fetchDevicesPage(keyword, 1, false);
      }, 250);
    },
    [fetchDevicesPage],
  );

  const handleDevicePopupScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const target = e.currentTarget;
      if (
        devicesLoading ||
        devices.length >= devicesTotal ||
        target.scrollTop + target.offsetHeight < target.scrollHeight - 24
      ) {
        return;
      }
      void fetchDevicesPage(
        deviceSearchRef.current,
        devicePageRef.current + 1,
        true,
      );
    },
    [devices.length, devicesLoading, devicesTotal, fetchDevicesPage],
  );

  const selectDevice = useCallback(
    (uuid: string | undefined) => {
      selectedDeviceUuidRef.current = uuid;
      selectedDeviceItemRef.current = uuid
        ? (devices.find((d) => d.guid === uuid) ??
          selectedDeviceItemRef.current)
        : undefined;
      setSelectedDeviceUuid(uuid);
    },
    [devices],
  );

  const selectedDeviceItem = useMemo(
    () => devices.find((d) => d.guid === selectedDeviceUuid),
    [devices, selectedDeviceUuid],
  );

  return {
    devices,
    devicesLoading,
    selectedDeviceUuid,
    selectedDeviceUuidRef,
    selectedDeviceItem,
    hydrateInitialDevices,
    selectDevice,
    handleSearchDevices,
    handleDevicePopupScroll,
  };
}
