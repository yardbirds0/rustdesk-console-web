import { ClockCircleOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Select } from 'antd';
import classNames from 'classnames';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { EvaluatedDeviceReadiness, RouteTab } from './helpers';
import sharedStyles from './index.less';
import topoStyles from './TopologyCanvas.less';
import { RelayTopologyNodes, WebRtcTopologyNodes } from './TopologyNodes';
import {
  ARROW_MARKERS,
  computeRelayTopologyGeom,
  computeWebRtcTopologyGeom,
  type NodeBox,
  type TopologyGeom,
  type WireChipDef,
  type WirePathDef,
} from './topologyGeom';
import type { DeviceOption, TopologyNodeStatuses } from './types';

export interface TopologyCanvasProps {
  activeTab: RouteTab;
  activeGroup: string;
  statuses: TopologyNodeStatuses;
  deviceOptions: DeviceOption[];
  selectedDeviceUuid: string | undefined;
  onSelectDevice: (uuid: string | undefined) => void;
  lastCheckedLabel: string;
  deviceEval: EvaluatedDeviceReadiness;
  onJump: (groupId: string, focusId?: string) => void;
}

function wireClass(kind: WirePathDef['styleKind']): string {
  if (kind === 'flowing') return topoStyles.edgeFlowing;
  if (kind === 'flowingFast') return topoStyles.edgeFlowingFast;
  if (kind === 'probing') return topoStyles.edgeProbing;
  return topoStyles.edgeDashed;
}

function chipToneClass(tone: WireChipDef['tone']): string {
  if (tone === 'ok') return topoStyles.chipOk;
  if (tone === 'error') return topoStyles.chipError;
  if (tone === 'warn') return topoStyles.chipWarn;
  if (tone === 'primary') return topoStyles.chipPrimary;
  return topoStyles.chipIdle;
}

export const TopologyCanvas: React.FC<TopologyCanvasProps> = ({
  activeTab,
  activeGroup,
  statuses,
  deviceOptions,
  selectedDeviceUuid,
  onSelectDevice,
  lastCheckedLabel,
  deviceEval,
  onJump,
}) => {
  const intl = useIntl();
  const stageRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const refCallbacks = useRef<
    Record<string, (el: HTMLDivElement | null) => void>
  >({});
  const [geom, setGeom] = useState<TopologyGeom>({
    width: 0,
    height: 0,
    paths: [],
    chips: [],
  });

  const setNodeRef = useCallback((key: string) => {
    if (!refCallbacks.current[key]) {
      refCallbacks.current[key] = (el: HTMLDivElement | null) => {
        nodeRefs.current[key] = el;
      };
    }
    return refCallbacks.current[key];
  }, []);

  const measure = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const sRect = stage.getBoundingClientRect();
    if (!sRect.width || !sRect.height) return;

    const getBox = (key: string): NodeBox | null => {
      const el = nodeRefs.current[key];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        l: r.left - sRect.left,
        r: r.right - sRect.left,
        t: r.top - sRect.top,
        b: r.bottom - sRect.top,
        cx: r.left - sRect.left + r.width / 2,
        cy: r.top - sRect.top + r.height / 2,
      };
    };

    const computed =
      activeTab === 'relay'
        ? computeRelayTopologyGeom(getBox, statuses, deviceEval)
        : computeWebRtcTopologyGeom(getBox, deviceEval, intl);
    if (!computed) {
      setGeom({ width: 0, height: 0, paths: [], chips: [] });
      return;
    }
    setGeom({
      width: sRect.width,
      height: sRect.height,
      paths: computed.paths,
      chips: computed.chips,
    });
  }, [activeTab, statuses, deviceEval, intl]);

  const measureRef = useRef(measure);

  useLayoutEffect(() => {
    measureRef.current = measure;
    measure();
  }, [measure]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureRef.current());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      className={classNames(
        topoStyles.topoCanvas,
        activeTab === 'webrtc' && topoStyles.topoCanvasWebrtc,
      )}
    >
      <div className={topoStyles.canvasMeta}>
        <span className={topoStyles.canvasTip}>
          <span className={topoStyles.canvasTipDot} />
          <span>
            {intl.formatMessage({
              id: 'pages.webClientSettings.topo.tip',
              defaultMessage:
                'Click any node or status chip to jump to its configuration below',
            })}
          </span>
        </span>
        <div className={topoStyles.canvasMetaRight}>
          <div className={topoStyles.metaChip}>
            <span>
              {intl.formatMessage({
                id: 'pages.webClientSettings.topo.observeDevice',
                defaultMessage: 'Observe Device',
              })}
            </span>
            <Select
              size="small"
              variant="borderless"
              allowClear
              showSearch
              optionFilterProp="label"
              style={{ minWidth: 150, maxWidth: 210 }}
              placeholder={intl.formatMessage({
                id: 'pages.webClientSettings.topo.noDeviceSelected',
                defaultMessage: 'Global route only',
              })}
              value={selectedDeviceUuid}
              options={deviceOptions}
              onChange={(val) => onSelectDevice(val)}
            />
          </div>
          <span className={classNames(topoStyles.metaChip, sharedStyles.mono)}>
            <ClockCircleOutlined style={{ color: 'var(--wcs-primary)' }} />
            <span>{lastCheckedLabel}</span>
          </span>
        </div>
      </div>

      <div className={topoStyles.stageScroll}>
        <div
          ref={stageRef}
          className={classNames(
            topoStyles.stageInner,
            activeTab === 'webrtc' && topoStyles.stageInnerWebrtc,
          )}
        >
          {geom.width > 0 && (
            <svg
              className={topoStyles.wireSvg}
              viewBox={`0 0 ${geom.width} ${geom.height}`}
              aria-hidden="true"
            >
              <defs>
                {ARROW_MARKERS.map((m) => (
                  <marker
                    key={m.id}
                    id={m.id}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto"
                  >
                    <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill={m.fill} />
                  </marker>
                ))}
              </defs>
              {geom.paths.map((p) => (
                <g key={p.id}>
                  {(p.packet || p.color === 'var(--wcs-error)') && (
                    <path
                      d={p.d}
                      fill="none"
                      stroke={p.color}
                      strokeWidth="6"
                      strokeLinecap="round"
                      opacity="0.14"
                    />
                  )}
                  <path
                    d={p.d}
                    fill="none"
                    stroke={p.color}
                    strokeWidth="2"
                    strokeLinecap="round"
                    className={wireClass(p.styleKind)}
                    markerEnd={`url(#${p.marker})`}
                  />
                  {p.packet && (
                    <circle r="3.2" fill={p.color} opacity="0.95">
                      <animateMotion
                        dur={p.dur}
                        repeatCount="indefinite"
                        path={p.d}
                      />
                    </circle>
                  )}
                </g>
              ))}
            </svg>
          )}

          <div className={topoStyles.edgeOverlay}>
            {geom.chips.map((c) => (
              <button
                key={c.id}
                type="button"
                style={{ left: c.x, top: c.y }}
                className={classNames(
                  topoStyles.wireChip,
                  sharedStyles.mono,
                  chipToneClass(c.tone),
                )}
                onClick={() => onJump(c.jump, c.focus)}
              >
                {c.label}
              </button>
            ))}
          </div>

          {activeTab === 'relay' ? (
            <RelayTopologyNodes
              activeGroup={activeGroup}
              statuses={statuses}
              deviceEval={deviceEval}
              setNodeRef={setNodeRef}
              onJump={onJump}
            />
          ) : (
            <WebRtcTopologyNodes
              activeGroup={activeGroup}
              statuses={statuses}
              deviceEval={deviceEval}
              setNodeRef={setNodeRef}
              onJump={onJump}
            />
          )}
        </div>
      </div>
    </div>
  );
};
