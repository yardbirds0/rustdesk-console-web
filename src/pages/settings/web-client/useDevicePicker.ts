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

const DEVICE_PAGE_SIZE = 50;

export function useDevicePicker() {
  const [devices, setDevices] = useState<API.DeviceItem[]>([]);
  const [hasMoreDevices, setHasMoreDevices] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [selectedDeviceUuid, setSelectedDeviceUuid] = useState<
    string | undefined
  >(undefined);

  const mountedRef = useRef(true);
  const selectedDeviceUuidRef = useRef<string | undefined>(undefined);
  const selectedDeviceItemRef = useRef<API.DeviceItem | undefined>(undefined);
  const deviceSearchRef = useRef('');
  const devicePageRef = useRef(1);
  const idHasMoreRef = useRef(false);
  const nameHasMoreRef = useRef(false);
  const listHasMoreRef = useRef(false);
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
      const more =
        total !== undefined ? items.length > 0 && items.length < total : false;
      listHasMoreRef.current = more;
      idHasMoreRef.current = false;
      nameHasMoreRef.current = false;
      setDevices(sorted);
      setHasMoreDevices(more);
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
      if (
        keyword &&
        page > 1 &&
        !idHasMoreRef.current &&
        !nameHasMoreRef.current
      ) {
        return;
      }
      if (!keyword && page > 1 && !listHasMoreRef.current) {
        return;
      }
      const seq = ++deviceSearchSeqRef.current;
      setDevicesLoading(true);
      try {
        let fetched: API.DeviceItem[] = [];
        let nextHasMore = false;
        if (keyword) {
          const compactId = keyword.replace(/\s+/g, '');
          const shouldFetchId = page === 1 || idHasMoreRef.current;
          const shouldFetchName = page === 1 || nameHasMoreRef.current;
          const [byId, byName] = await Promise.all([
            shouldFetchId
              ? getAdminDeviceList(
                  { current: page, pageSize: DEVICE_PAGE_SIZE, id: compactId },
                  { skipErrorHandler: true },
                ).catch(() => ({ data: [] as API.DeviceItem[], total: 0 }))
              : Promise.resolve(null),
            shouldFetchName
              ? getAdminDeviceList(
                  {
                    current: page,
                    pageSize: DEVICE_PAGE_SIZE,
                    device_name: keyword,
                  },
                  { skipErrorHandler: true },
                ).catch(() => ({ data: [] as API.DeviceItem[], total: 0 }))
              : Promise.resolve(null),
          ]);
          if (!mountedRef.current || seq !== deviceSearchSeqRef.current) return;
          if (byId) {
            const count = byId.data?.length ?? 0;
            idHasMoreRef.current =
              count > 0 && page * DEVICE_PAGE_SIZE < (byId.total ?? 0);
          }
          if (byName) {
            const count = byName.data?.length ?? 0;
            nameHasMoreRef.current =
              count > 0 && page * DEVICE_PAGE_SIZE < (byName.total ?? 0);
          }
          fetched = [...(byId?.data ?? []), ...(byName?.data ?? [])];
          nextHasMore = idHasMoreRef.current || nameHasMoreRef.current;
        } else {
          const res = await getAdminDeviceList(
            { current: page, pageSize: DEVICE_PAGE_SIZE },
            { skipErrorHandler: true },
          ).catch(() => ({ data: [] as API.DeviceItem[], total: 0 }));
          if (!mountedRef.current || seq !== deviceSearchSeqRef.current) return;
          fetched = res?.data ?? [];
          listHasMoreRef.current =
            fetched.length > 0 && page * DEVICE_PAGE_SIZE < (res?.total ?? 0);
          idHasMoreRef.current = false;
          nameHasMoreRef.current = false;
          nextHasMore = listHasMoreRef.current;
        }
        devicePageRef.current = page;
        setHasMoreDevices(nextHasMore);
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
        !hasMoreDevices ||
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
    [devicesLoading, fetchDevicesPage, hasMoreDevices],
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
