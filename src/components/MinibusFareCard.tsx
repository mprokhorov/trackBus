import { useEffect, useMemo, useState } from 'react';
import type { ApiStop, ApiTrackPoint } from '../types/transport';
import {
  buildFareReportUrl,
  computeStopCumulativeKm,
  estimateStopToStopFare,
  formatByn,
  loadMinibusFares,
  resolveMinibusFare,
  type MinibusFaresDataset,
  type MinibusPaymentMethod,
} from '../utils/minibusFares';
import { triggerHaptic } from '../utils/haptics';

interface MinibusFareCardProps {
  routeNumber: string;
  directionLabel: string;
  stops: ApiStop[];
  trackPoints?: ApiTrackPoint[] | null;
}

const PAYMENT_LABELS: Record<MinibusPaymentMethod, string> = {
  cash: 'Наличные',
  card: 'Карта',
  oplati: 'Оплати',
  cashew: 'Cashew',
};

function formatDateRu(isoDate?: string): string {
  if (!isoDate) return '';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function MinibusFareCard({
  routeNumber,
  directionLabel,
  stops,
  trackPoints,
}: MinibusFareCardProps) {
  const [dataset, setDataset] = useState<MinibusFaresDataset | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [fromIdx, setFromIdx] = useState(0);
  const [toIdx, setToIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadMinibusFares().then((data) => {
      if (!cancelled) setDataset(data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset stop-to-stop bounds when stops change
  useEffect(() => {
    setFromIdx(0);
    setToIdx(stops.length > 1 ? stops.length - 1 : 0);
  }, [stops]);

  const resolved = useMemo(() => {
    if (!dataset) return null;
    return resolveMinibusFare(dataset, routeNumber, stops);
  }, [dataset, routeNumber, stops]);

  const cumKm = useMemo(
    () => computeStopCumulativeKm(stops, trackPoints),
    [stops, trackPoints]
  );

  const calcResult = useMemo(() => {
    if (!resolved || stops.length < 2) return null;
    return estimateStopToStopFare(resolved, fromIdx, toIdx, cumKm);
  }, [resolved, stops.length, fromIdx, toIdx, cumKm]);

  if (!resolved) return null;

  const rec = resolved.record;
  const isFlat = rec?.mode === 'flat';
  const isRange = rec?.mode === 'range';

  const summaryPrice = isFlat
    ? formatByn(rec.min)
    : isRange
      ? `${formatByn(rec.min)} – ${formatByn(rec.max)}`
      : `~${resolved.statutory.expressPerKm.toFixed(2).replace('.', ',')} Br/км`;

  const sourceLabel = rec
    ? rec.source === 'verified'
      ? `Проверено ${formatDateRu(rec.verifiedAt || resolved.updatedAt)}`
      : `WikiRoutes · ${formatDateRu(resolved.updatedAt)}`
    : `Предельный тариф ${resolved.statutory.expressPerKm.toFixed(2).replace('.', ',')} Br/км`;

  const reportUrl = buildFareReportUrl(routeNumber, resolved.city, directionLabel);

  const handleFromChange = (nextFrom: number) => {
    setFromIdx(nextFrom);
    if (toIdx <= nextFrom && stops.length > nextFrom + 1) {
      setToIdx(stops.length - 1);
    }
  };

  return (
    <div className={`route-fare-wrap ${expanded ? 'is-open' : ''}`}>
      <button
        type="button"
        className="route-fare-bar"
        aria-expanded={expanded}
        onClick={() => {
          triggerHaptic('selection');
          setExpanded((v) => !v);
        }}
      >
        <span className="route-fare-main">
          <span className="route-fare-label">Проезд</span>
          <strong className="route-fare-price mono-num">{summaryPrice}</strong>
        </span>
        <span className="route-fare-toggle">
          <span>{expanded ? 'Скрыть' : 'Прейскурант'}</span>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            className="route-fare-chevron"
            aria-hidden="true"
          >
            <path
              d="M6 9l6 6 6-6"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>

      {expanded && (
        <div className="route-fare-panel">
          {rec?.carrier && (
            <div className="route-fare-meta-row">
              <span className="route-fare-meta-k">Перевозчик</span>
              <span className="route-fare-meta-v">{rec.carrier}</span>
            </div>
          )}

          {rec?.payment && rec.payment.length > 0 && (
            <div className="route-fare-meta-row">
              <span className="route-fare-meta-k">Оплата</span>
              <span className="route-fare-meta-v">
                {rec.payment.map((p) => PAYMENT_LABELS[p]).join(', ')}
              </span>
            </div>
          )}

          {rec?.note && <div className="route-fare-note">{rec.note}</div>}

          {!isFlat && stops.length >= 2 && (
            <div className="route-fare-calc">
              <div className="route-fare-calc-title">Расчёт между остановками</div>
              <div className="route-fare-selects">
                <label className="route-fare-field">
                  <span>Посадка</span>
                  <select
                    value={fromIdx}
                    onChange={(e) => handleFromChange(Number(e.target.value))}
                  >
                    {stops.slice(0, -1).map((st, idx) => (
                      <option key={`f-${st.StopId}-${idx}`} value={idx}>
                        {st.StopName}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="route-fare-field">
                  <span>Выход</span>
                  <select
                    value={toIdx}
                    onChange={(e) => setToIdx(Number(e.target.value))}
                  >
                    {stops.map((st, idx) =>
                      idx > fromIdx ? (
                        <option key={`t-${st.StopId}-${idx}`} value={idx}>
                          {st.StopName}
                        </option>
                      ) : null
                    )}
                  </select>
                </label>
              </div>

              {calcResult && (
                <div className="route-fare-calc-result">
                  <span className="mono-num">
                    {calcResult.distanceKm.toFixed(1).replace('.', ',')} км
                  </span>
                  <strong className="mono-num">
                    {calcResult.isEstimated ? '~' : ''}
                    {formatByn(calcResult.price)}
                  </strong>
                </div>
              )}
            </div>
          )}

          <div className="route-fare-footer">
            <span className="route-fare-source">{sourceLabel}</span>
            <a
              href={reportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="route-fare-report"
            >
              Уточнить цену ↗
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
