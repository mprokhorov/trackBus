import { normalizeTypographyQuotes } from '../types/transport';

interface RouteEndpointsProps {
  start?: string;
  finish?: string;
  /** True when both start and finish are still loading (renders blurred text-sized placeholder) */
  loading?: boolean;
  /** True when only start is still loading while finish is already known */
  loadingStart?: boolean;
  /** Kept for API compatibility across sheets */
  accentColor?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Displays route start and finish in one compact inline flow (wrapping naturally)
 * separated by a crisp, high-visibility inline arrow badge.
 */
export function RouteEndpoints({
  start,
  finish,
  loading = false,
  loadingStart = false,
  size = 'md',
  className = '',
}: RouteEndpointsProps) {
  const cleanStart = normalizeTypographyQuotes(start).trim();
  const cleanFinish = normalizeTypographyQuotes(finish).trim();
  const showStartBlur = loading || (loadingStart && !cleanStart);
  const showFinishBlur = loading && !cleanFinish;
  const hasTwoEndpoints =
    showStartBlur ||
    showFinishBlur ||
    (cleanStart.length > 0 && cleanFinish.length > 0 && cleanStart !== cleanFinish);

  if (!hasTwoEndpoints) {
    const single = cleanFinish || cleanStart;
    return (
      <div className={`route-endpoints-v is-single is-${size} ${className}`}>
        <span className="re-single-text blur-reveal">{single}</span>
      </div>
    );
  }

  return (
    <div className={`route-endpoints-v is-${size} ${className}`}>
      <span className="re-inline-flow">
        <span
          className={`re-part-start ${
            showStartBlur ? 'blur-text-placeholder' : 'blur-reveal'
          }`}
          aria-hidden={showStartBlur || undefined}
        >
          {showStartBlur ? 'ДС Зелёный Луг' : cleanStart}
        </span>
        <span className="re-sep-anchor" aria-hidden="true">
          {'\u00A0'}
          <span className="re-sep">
            <svg viewBox="0 0 12 10" width="10" height="8" fill="none">
              <path
                d="M1.25 5H10.25M6.9 1.65L10.45 5L6.9 8.35"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </span>{' '}
        <span
          className={`re-part-finish ${
            showFinishBlur ? 'blur-text-placeholder' : 'blur-reveal'
          }`}
          aria-hidden={showFinishBlur || undefined}
        >
          {showFinishBlur ? 'Вокзал Центральный' : cleanFinish}
        </span>
      </span>
    </div>
  );
}
