import type { useIntl } from '@umijs/max';
import type { EvaluatedDeviceReadiness, NodeTone } from './helpers';
import type { TopologyNodeStatuses } from './types';

type IntlShape = ReturnType<typeof useIntl>;

export interface NodeBox {
  l: number;
  r: number;
  t: number;
  b: number;
  cx: number;
  cy: number;
}

export interface WirePathDef {
  id: string;
  d: string;
  firstHalfD?: string;
  secondHalfD?: string;
  midX?: number;
  midY?: number;
  broken?: boolean;
  color: string;
  styleKind: 'flowing' | 'flowingFast' | 'probing' | 'dashed';
  marker: string;
  packet: boolean;
  dur: string;
  pathLabel?: string;
  pathLabelTitle?: string;
  pathLabelDy?: number;
  flatLabel?: boolean;
  jump?: string;
  focus?: string;
}

interface SplitCurve {
  d: string;
  firstHalfD: string;
  secondHalfD: string;
  midX: number;
  midY: number;
  approxLen: number;
}

function splitLine(x0: number, y0: number, x1: number, y1: number): SplitCurve {
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  return {
    d: `M ${x0} ${y0} L ${x1} ${y1}`,
    firstHalfD: `M ${x0} ${y0} L ${mx} ${my}`,
    secondHalfD: `M ${mx} ${my} L ${x1} ${y1}`,
    midX: mx,
    midY: my,
    approxLen: Math.hypot(x1 - x0, y1 - y0),
  };
}

/**
 * Exact de Casteljau split of a cubic Bezier curve at t = 0.5 so failed-wire
 * pulse animations travel smoothly along the exact curve and terminate at the
 * midpoint cross badge.
 */
function splitCubic(
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x1: number,
  y1: number,
): SplitCurve {
  const m01x = (x0 + cx1) / 2;
  const m01y = (y0 + cy1) / 2;
  const m12x = (cx1 + cx2) / 2;
  const m12y = (cy1 + cy2) / 2;
  const m23x = (cx2 + x1) / 2;
  const m23y = (cy2 + y1) / 2;
  const m012x = (m01x + m12x) / 2;
  const m012y = (m01y + m12y) / 2;
  const m123x = (m12x + m23x) / 2;
  const m123y = (m12y + m23y) / 2;
  const mx = (m012x + m123x) / 2;
  const my = (m012y + m123y) / 2;
  const chord =
    Math.hypot(mx - x0, my - y0) + Math.hypot(x1 - mx, y1 - my);
  return {
    d: `M ${x0} ${y0} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x1} ${y1}`,
    firstHalfD: `M ${x0} ${y0} C ${m01x} ${m01y}, ${m012x} ${m012y}, ${mx} ${my}`,
    secondHalfD: `M ${mx} ${my} C ${m123x} ${m123y}, ${m23x} ${m23y}, ${x1} ${y1}`,
    midX: mx,
    midY: my,
    approxLen: chord * 1.03,
  };
}

function fitWireLabel(
  fullUrl: string,
  fallback: string,
  arcLenPx: number,
): string {
  const source = fullUrl || fallback;
  const maxChars = Math.max(16, Math.floor((arcLenPx - 14) / 5.75));
  if (source.length <= maxChars) return source;
  const keepStart = Math.ceil((maxChars - 1) * 0.6);
  const keepEnd = maxChars - 1 - keepStart;
  return `${source.slice(0, keepStart)}…${source.slice(-keepEnd)}`;
}

export interface WireChipDef {
  id: string;
  x: number;
  y: number;
  label: string;
  tone: 'ok' | 'error' | 'warn' | 'primary' | 'idle';
  jump: string;
  focus?: string;
}

export interface TopologyGeom {
  width: number;
  height: number;
  paths: WirePathDef[];
  chips: WireChipDef[];
}

export const ARROW_MARKERS: ReadonlyArray<{ id: string; fill: string }> = [
  { id: 'r-arr-ok', fill: 'var(--wcs-success)' },
  { id: 'r-arr-error', fill: 'var(--wcs-error)' },
  { id: 'r-arr-warn', fill: 'var(--wcs-warning)' },
  { id: 'r-arr-idle', fill: 'var(--wcs-muted)' },
  { id: 'w-arr-primary', fill: 'var(--wcs-primary)' },
  { id: 'w-arr-purple', fill: 'var(--wcs-purple)' },
  { id: 'w-arr-warn', fill: 'var(--wcs-warning)' },
  { id: 'w-arr-idle', fill: 'var(--wcs-muted)' },
];

function strokeForTone(tone: NodeTone | 'primary'): string {
  if (tone === 'ok') return 'var(--wcs-success)';
  if (tone === 'error') return 'var(--wcs-error)';
  if (tone === 'warn' || tone === 'probing') return 'var(--wcs-warning)';
  if (tone === 'primary') return 'var(--wcs-primary)';
  return 'var(--wcs-muted)';
}

function markerForTone(prefix: 'r' | 'w', tone: NodeTone | 'primary'): string {
  if (tone === 'ok') return `${prefix}-arr-ok`;
  if (tone === 'error') return `${prefix}-arr-error`;
  if (tone === 'warn' || tone === 'probing') return `${prefix}-arr-warn`;
  if (tone === 'primary') return `${prefix}-arr-primary`;
  return `${prefix}-arr-idle`;
}

function styleKindForTone(tone: NodeTone): WirePathDef['styleKind'] {
  if (tone === 'ok') return 'flowing';
  if (tone === 'probing') return 'probing';
  return 'dashed';
}

export function computeRelayTopologyGeom(
  getBox: (key: string) => NodeBox | null,
  statuses: TopologyNodeStatuses,
  deviceEval: EvaluatedDeviceReadiness,
): { paths: WirePathDef[]; chips: WireChipDef[] } | null {
  const nB = getBox('r-browser');
  const nC = getBox('r-console');
  const nS = getBox('r-hbbs');
  const nR = getBox('r-hbbr');
  const nP = getBox('r-peer');
  if (!nB || !nC || !nS || !nR || !nP) return null;

  const cMidX = (nC.r + nS.l) / 2;
  const pMidX = (nS.r + nP.l) / 2;
  const peerLink: NodeTone =
    deviceEval.hasDevice && !deviceEval.allReady
      ? 'error'
      : statuses.hbbsNode === 'ok' && statuses.hbbr === 'ok'
        ? 'ok'
        : 'idle';

  const bcGeo = splitLine(nB.r + 3, nB.cy, nC.l - 5, nC.cy);
  const csGeo = splitCubic(
    nC.r + 3,
    nC.cy - 8,
    cMidX,
    nC.cy - 8,
    cMidX,
    nS.cy,
    nS.l - 5,
    nS.cy,
  );
  const crGeo = splitCubic(
    nC.r + 3,
    nC.cy + 8,
    cMidX,
    nC.cy + 8,
    cMidX,
    nR.cy,
    nR.l - 5,
    nR.cy,
  );
  const spGeo = splitCubic(
    nS.r + 3,
    nS.cy,
    pMidX,
    nS.cy,
    pMidX,
    nP.cy - 8,
    nP.l - 5,
    nP.cy - 8,
  );
  const rpGeo = splitCubic(
    nR.r + 3,
    nR.cy,
    pMidX,
    nR.cy,
    pMidX,
    nP.cy + 8,
    nP.l - 5,
    nP.cy + 8,
  );

  const paths: WirePathDef[] = [
    {
      id: 'bc',
      ...bcGeo,
      broken: statuses.gateway === 'error',
      color: strokeForTone(statuses.gateway),
      styleKind: styleKindForTone(statuses.gateway),
      marker: markerForTone('r', statuses.gateway),
      packet: statuses.gateway === 'ok',
      dur: '1.4s',
      pathLabel: '/api/web-client/socket',
      pathLabelTitle: '/api/web-client/socket',
      pathLabelDy: statuses.gateway === 'error' ? 21 : 15,
      flatLabel: true,
      jump: 'grp-proxy',
    },
    {
      id: 'cs',
      ...csGeo,
      broken: statuses.hbbsEdge === 'error',
      color: strokeForTone(statuses.hbbsEdge),
      styleKind: styleKindForTone(statuses.hbbsEdge),
      marker: markerForTone('r', statuses.hbbsEdge),
      packet: statuses.hbbsEdge === 'ok',
      dur: '1.6s',
      pathLabel: fitWireLabel(
        statuses.hbbsUrlFull,
        statuses.hbbsUrlLabel,
        csGeo.approxLen,
      ),
      pathLabelTitle: statuses.hbbsUrlFull || statuses.hbbsUrlLabel,
      pathLabelDy: statuses.hbbsEdge === 'error' ? -13 : -8,
      jump: 'grp-servers',
      focus: 'fIdServerUrl',
    },
    {
      id: 'cr',
      ...crGeo,
      broken: statuses.hbbr === 'error',
      color: strokeForTone(statuses.hbbr),
      styleKind: styleKindForTone(statuses.hbbr),
      marker: markerForTone('r', statuses.hbbr),
      packet: statuses.hbbr === 'ok',
      dur: '1.6s',
      pathLabel: fitWireLabel(
        statuses.hbbrUrlFull,
        statuses.hbbrUrlLabel,
        crGeo.approxLen,
      ),
      pathLabelTitle: statuses.hbbrUrlFull || statuses.hbbrUrlLabel,
      pathLabelDy: statuses.hbbr === 'error' ? 21 : 15,
      jump: 'grp-servers',
      focus: 'fRelayServerUrl',
    },
    {
      id: 'sp',
      ...spGeo,
      broken: peerLink === 'error',
      color: strokeForTone(peerLink),
      styleKind: styleKindForTone(peerLink),
      marker: markerForTone('r', peerLink),
      packet: peerLink === 'ok',
      dur: '1.7s',
      jump: 'grp-access',
    },
    {
      id: 'rp',
      ...rpGeo,
      broken: peerLink === 'error',
      color: strokeForTone(peerLink),
      styleKind: styleKindForTone(peerLink),
      marker: markerForTone('r', peerLink),
      packet: peerLink === 'ok',
      dur: '1.7s',
      jump: 'grp-access',
    },
  ];

  const chips: WireChipDef[] = [
    {
      id: 'chip-bc',
      x: (nB.r + nC.l) / 2,
      y: nB.cy - 20,
      label: statuses.gatewayChip,
      tone: statuses.gateway === 'probing' ? 'warn' : statuses.gateway,
      jump: 'grp-proxy',
    },
  ];

  return { paths, chips };
}

export function computeWebRtcTopologyGeom(
  getBox: (key: string) => NodeBox | null,
  deviceEval: EvaluatedDeviceReadiness,
  intl: IntlShape,
): { paths: WirePathDef[]; chips: WireChipDef[] } | null {
  const nB = getBox('w-browser');
  const nC = getBox('w-console');
  const nS = getBox('w-hbbs');
  const nI = getBox('w-ice');
  const nP = getBox('w-peer');
  if (!nB || !nC || !nS || !nI || !nP) return null;

  const cMidX = (nC.r + nS.l) / 2;
  const pMidX = (nS.r + nP.l) / 2;
  const railY = Math.max(nI.b, nB.b, nP.b) + 26;
  const rad = 14;
  const canP2P =
    !deviceEval.hasDevice || (deviceEval.webrtcCapable && deviceEval.allReady);

  const paths: WirePathDef[] = [
    {
      id: 'w-bc',
      d: `M ${nB.r + 3} ${nB.cy} L ${nC.l - 5} ${nC.cy}`,
      color: 'var(--wcs-muted)',
      styleKind: 'dashed',
      marker: 'w-arr-idle',
      packet: false,
      dur: '1.6s',
    },
    {
      id: 'w-cs',
      d: `M ${nC.r + 3} ${nC.cy - 6} C ${cMidX} ${nC.cy - 6}, ${cMidX} ${nS.cy}, ${nS.l - 5} ${nS.cy}`,
      color: 'var(--wcs-muted)',
      styleKind: 'dashed',
      marker: 'w-arr-idle',
      packet: false,
      dur: '1.6s',
    },
    {
      id: 'w-sp',
      d: `M ${nS.r + 3} ${nS.cy} C ${pMidX} ${nS.cy}, ${pMidX} ${nP.cy - 6}, ${nP.l - 5} ${nP.cy - 6}`,
      color: 'var(--wcs-muted)',
      styleKind: 'dashed',
      marker: 'w-arr-idle',
      packet: false,
      dur: '1.6s',
    },
    {
      id: 'w-ci',
      d: `M ${nC.r + 3} ${nC.cy + 10} C ${cMidX} ${nC.cy + 10}, ${cMidX} ${nI.cy}, ${nI.l - 5} ${nI.cy}`,
      color: 'var(--wcs-purple)',
      styleKind: 'dashed',
      marker: 'w-arr-purple',
      packet: false,
      dur: '1.6s',
    },
    {
      id: 'w-ip',
      d: `M ${nI.r + 3} ${nI.cy} C ${pMidX} ${nI.cy}, ${pMidX} ${nP.cy + 10}, ${nP.l - 5} ${nP.cy + 10}`,
      color: 'var(--wcs-purple)',
      styleKind: 'dashed',
      marker: 'w-arr-purple',
      packet: false,
      dur: '1.6s',
    },
    {
      id: 'w-p2p',
      d: `M ${nB.cx} ${nB.b + 4} L ${nB.cx} ${railY - rad} Q ${nB.cx} ${railY} ${nB.cx + rad} ${railY} L ${nP.cx - rad} ${railY} Q ${nP.cx} ${railY} ${nP.cx} ${railY - rad} L ${nP.cx} ${nP.b + 6}`,
      color: canP2P ? 'var(--wcs-primary)' : 'var(--wcs-warning)',
      styleKind: canP2P ? 'flowingFast' : 'dashed',
      marker: canP2P ? 'w-arr-primary' : 'w-arr-warn',
      packet: canP2P,
      dur: '2.2s',
    },
  ];

  const chips: WireChipDef[] = [
    {
      id: 'w-sig',
      x: (nB.r + nC.l) / 2,
      y: nB.cy - 17,
      label: intl.formatMessage({
        id: 'pages.webClientSettings.topo.signaling',
        defaultMessage: 'Signaling',
      }),
      tone: 'idle',
      jump: 'grp-rtc-policy',
    },
    {
      id: 'w-rail-chip',
      x: (nB.cx + nP.cx) / 2,
      y: railY,
      label: canP2P
        ? intl.formatMessage({
            id: 'pages.webClientSettings.topo.p2pRail',
            defaultMessage:
              'WebRTC P2P DataChannel · Auto-fallback to hbbr after 2.5s',
          })
        : intl.formatMessage({
            id: 'pages.webClientSettings.topo.p2pRailFallback',
            defaultMessage:
              'Selected device unavailable or < 1.5.0 · Falls back to hbbr relay',
          }),
      tone: canP2P ? 'primary' : 'warn',
      jump: 'grp-rtc-req',
    },
  ];

  return { paths, chips };
}
