import type { CSSProperties } from 'react';
import { normalizeTypographyQuotes } from '../types/transport';

interface RouteEndpointsProps {
  start?: string;
  finish?: string;
  /** True when both start and finish are still loading (renders blurred text-sized placeholder) */
  loading?: boolean;
  /** True when only start is still loading while finish is already known */
  loadingStart?: boolean;
  /** Optional subtle accent color for the vertical connector */
  accentColor?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Displays route endpoints on two clean lines (start on top, finish below)
 * with identical typography separated by a subtle hairline divider and laconic vertical rail.
 */
export function RouteEndpoints({
  start,
  finish,
  loading = false,
  loadingStart = false,
  accentColor,
  size = 'md',
  className = '',
}: RouteEndpointsProps) {
  const cleanStart = normalizeTypographyQuotes(start).trim();
  const cleanFinish = normalizeTypographyQuotes(finish).trim();
  const showStartBlur = loading || (loadingStart && !cleanStart);
  const showFinishBlur = loading && !cleanFinish;
  const hasTwoLines =
    showStartBlur ||
    showFinishBlur ||
    (cleanStart.length > 0 && cleanFinish.length > 0 && cleanStart !== cleanFinish);

  if (!hasTwoLines) {
    const single = cleanFinish || cleanStart;
    return (
      <div className={`route-endpoints-v is-single is-${size} ${className}`}>
        <span className="re-single-text blur-reveal">{single}</span>
      </div>
    );
  }

  const railStyle = accentColor
    ? ({ '--re-accent': accentColor } as CSSProperties)
    : undefined;

  return (
    <div className={`route-endpoints-v is-${size} ${className}`} style={railStyle}>
      <div className="re-rail" aria-hidden="true">
        <span className="re-dot-start" />
        <span className="re-line" />
        <span className="re-dot-end" />
      </div>
      <div className="re-lines">
        <span
          className={`re-line-start ${
            showStartBlur ? 'blur-text-placeholder' : 'blur-reveal'
          }`}
          aria-hidden={showStartBlur || undefined}
        >
          {showStartBlur ? 'ДС Зелёный Луг' : cleanStart}
        </span>
        <span className="re-divider" aria-hidden="true" />
        <span
          className={`re-line-finish ${
            showFinishBlur ? 'blur-text-placeholder' : 'blur-reveal'
          }`}
          aria-hidden={showFinishBlur || undefined}
        >
          {showFinishBlur ? 'Вокзал Центральный' : cleanFinish}
        </span>
      </div>
    </div>
  );
}
