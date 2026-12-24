import type { CSSProperties } from 'react';

interface IconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
  filled?: boolean;
}

export function IconSearch({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <circle cx="8.75" cy="8.75" r="5.5" stroke="currentColor" strokeWidth="2" />
      <path d="M13 13L17.25 17.25" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
    </svg>
  );
}

export function IconBookmark({ size = 18, className, style, filled = false }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill={filled ? 'currentColor' : 'none'}
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M5.25 3.25C5.25 2.56 5.81 2 6.5 2H13.5C14.19 2 14.75 2.56 14.75 3.25V17.4L10 14.35L5.25 17.4V3.25Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconSettings({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="2" />
      <path
        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Monochrome transit stop shelter icon (arched canopy, twin pillars with base feet,
 * subtle translucent back glass, and waiting bench).
 */
export function IconStopShelter({ size = 22, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      {/* Clean tinted glass back panel */}
      <rect
        x="6.2"
        y="8.6"
        width="11.6"
        height="6.0"
        rx="0.8"
        fill="currentColor"
        fillOpacity="0.24"
      />
      {/* Bold cantilevered modern pavilion canopy roof */}
      <rect x="2.0" y="3.6" width="20.0" height="3.8" rx="1.7" fill="currentColor" />
      {/* Sturdy symmetric left & right pillars */}
      <rect x="3.6" y="6.8" width="2.6" height="13.6" rx="1.0" fill="currentColor" />
      <rect x="17.8" y="6.8" width="2.6" height="13.6" rx="1.0" fill="currentColor" />
      {/* Clean waiting bench seat & twin legs */}
      <rect x="7.8" y="14.8" width="8.4" height="2.4" rx="1.0" fill="currentColor" />
      <rect x="9.0" y="16.6" width="2.0" height="3.8" rx="0.8" fill="currentColor" />
      <rect x="13.0" y="16.6" width="2.0" height="3.8" rx="0.8" fill="currentColor" />
    </svg>
  );
}

export function IconClose({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M5 5L15 15M15 5L5 15"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="square"
      />
    </svg>
  );
}

export function IconBack({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M12.25 4.75L7 10L12.25 15.25"
        stroke="currentColor"
        strokeWidth="2.15"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconPlus({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M10 4V16M4 10H16" stroke="currentColor" strokeWidth="2.1" strokeLinecap="square" />
    </svg>
  );
}

export function IconMinus({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M4 10H16" stroke="currentColor" strokeWidth="2.1" strokeLinecap="square" />
    </svg>
  );
}

export function IconLayers({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M10 3L17.5 7L10 11L2.5 7L10 3Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="miter"
      />
      <path d="M2.5 10.75L10 14.75L17.5 10.75" stroke="currentColor" strokeWidth="1.75" />
      <path d="M2.5 14L10 18L17.5 14" stroke="currentColor" strokeWidth="1.75" />
    </svg>
  );
}

export function IconCompass({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M10 2.5L13.5 10H6.5L10 2.5Z" fill="#B91C1C" />
      <path d="M10 17.5L6.5 10H13.5L10 17.5Z" fill="currentColor" opacity="0.35" />
      <circle cx="10" cy="10" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function IconLocate({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="5" stroke="currentColor" strokeWidth="1.9" />
      <circle cx="10" cy="10" r="1.8" fill="currentColor" />
      <path d="M10 2V4.8M10 15.2V18M2 10H4.8M15.2 10H18" stroke="currentColor" strokeWidth="1.9" />
    </svg>
  );
}

export function IconRefresh({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M15.8 7.5A6.3 6.3 0 1 0 16.2 12"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="square"
      />
      <path d="M16 3.5V7.8H11.7" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
    </svg>
  );
}

export function IconSyncArrows({ size = 13, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M5.1 7.2A5.8 5.8 0 0 1 14.9 7.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M15.4 4.3L15.2 7.5L12.0 7.1"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.9 12.8A5.8 5.8 0 0 1 5.1 12.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M4.6 15.7L4.8 12.5L8.0 12.9"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconPin({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M10 17.5C10 17.5 15.5 12.6 15.5 8.25C15.5 5.21 13.04 2.75 10 2.75C6.96 2.75 4.5 5.21 4.5 8.25C4.5 12.6 10 17.5 10 17.5Z"
        stroke="currentColor"
        strokeWidth="1.85"
      />
      <circle cx="10" cy="8.25" r="2" fill="currentColor" />
    </svg>
  );
}

export function IconRoute({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <circle cx="5" cy="15" r="2.2" fill="currentColor" />
      <circle cx="15" cy="5" r="2.2" stroke="currentColor" strokeWidth="1.9" />
      <path
        d="M5 12.8V8.5C5 6.8 6.3 5.5 8 5.5H12.8"
        stroke="currentColor"
        strokeWidth="1.9"
      />
    </svg>
  );
}

export function IconClock({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="6.8" stroke="currentColor" strokeWidth="1.85" />
      <path d="M10 6V10.3L13 12.2" stroke="currentColor" strokeWidth="1.85" strokeLinecap="square" />
    </svg>
  );
}

export function IconSignal({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <rect x="3" y="13" width="3" height="4" fill="currentColor" />
      <rect x="8.5" y="9" width="3" height="8" fill="currentColor" />
      <rect x="14" y="4" width="3" height="13" fill="currentColor" />
    </svg>
  );
}

export function IconSwap({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M3.5 7H16.5M13 3.5L16.5 7L13 10.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="square" />
      <path d="M16.5 13H3.5M7 9.5L3.5 13L7 16.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="square" />
    </svg>
  );
}

export function IconSpeed({ size = 15, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M3.2 13.5A7.2 7.2 0 1 1 16.8 13.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="square" />
      <path d="M10 12.5L14 7.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
      <circle cx="10" cy="12.8" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function IconTrash({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M3.5 5.5H16.5" stroke="currentColor" strokeWidth="1.85" strokeLinecap="square" />
      <path d="M7.5 3H12.5V5.5H7.5V3Z" stroke="currentColor" strokeWidth="1.6" />
      <path d="M5.5 5.5L6.3 16.5H13.7L14.5 5.5" stroke="currentColor" strokeWidth="1.85" />
    </svg>
  );
}

export function IconCheck({ size = 14, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M4 10.5L8.2 14.5L16.2 5.5"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinecap="square"
      />
    </svg>
  );
}

export function IconMap({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M7.5 3.4L12.5 5.2V16.6L7.5 14.8V3.4Z"
        fill="currentColor"
        fillOpacity="0.16"
      />
      <path
        d="M2.5 5.1L7.5 3.4L12.5 5.2L17.5 3.5V14.9L12.5 16.6L7.5 14.8L2.5 16.5V5.1Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 3.4V14.8M12.5 5.2V16.6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconSatellite({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="6.8" stroke="currentColor" strokeWidth="1.75" />
      <path d="M3.5 10H16.5" stroke="currentColor" strokeWidth="1.5" />
      <ellipse cx="10" cy="10" rx="3.2" ry="6.8" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function IconReset({ size = 14, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M4.2 7.5A6.3 6.3 0 1 1 3.8 12" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
      <path d="M4 3.5V7.8H8.3" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
    </svg>
  );
}

export function IconDownload({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M10 3V13M6.2 9.5L10 13.3L13.8 9.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
      <path d="M3.5 16.5H16.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
    </svg>
  );
}

export function IconUpload({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M10 13.5V3.5M6.2 7L10 3.2L13.8 7" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
      <path d="M3.5 16.5H16.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
    </svg>
  );
}

export function IconDirection({ size = 15, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M3 9.5L16.5 3.5L10.5 17L9 11L3 9.5Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconSun({ size = 15, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <circle cx="10" cy="10" r="3.8" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M10 2.2V4.2M10 15.8V17.8M2.2 10H4.2M15.8 10H17.8M4.5 4.5L5.9 5.9M14.1 14.1L15.5 15.5M15.5 4.5L14.1 5.9M5.9 14.1L4.5 15.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconMoon({ size = 15, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M15.6 12.6A6.4 6.4 0 0 1 7.4 4.4A6.5 6.5 0 1 0 15.6 12.6Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconMonitor({ size = 15, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <rect x="2.8" y="3.5" width="14.4" height="10" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M7.2 16.5H12.8M10 13.5V16.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function IconFitRoute({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M3.5 7.5V4.5C3.5 3.95 3.95 3.5 4.5 3.5H7.5M12.5 3.5H15.5C16.05 3.5 16.5 3.95 16.5 4.5V7.5M16.5 12.5V15.5C16.5 16.05 16.05 16.5 15.5 16.5H12.5M7.5 16.5H4.5C3.95 16.5 3.5 16.05 3.5 15.5V12.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="7" cy="12.5" r="1.5" fill="currentColor" />
      <circle cx="13" cy="7.5" r="1.5" fill="currentColor" />
      <path d="M8.1 11.5L11.9 8.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Stylized low-profile red Metro "М" emblem (crisp geometric ribbon silhouette).
 */
export function IconMinskMetro({
  size = 24,
  color = '#E02424',
  className,
  style,
}: IconProps & { color?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path
        d="M3 8.5L7.8 7.5L14 12.2L20.2 7.5L25 8.5V19.2H18.4L16.8 17.5L14 21.5L11.2 17.5L9.6 19.2H3V8.5Z"
        fill={color}
      />
    </svg>
  );
}

/**
 * Crisp Belarus Railway suburban/city train icon (front silhouette + rails).
 */
export function IconTrain({ size = 20, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <rect x="6" y="3.5" width="12" height="13.5" rx="3" stroke="currentColor" strokeWidth="1.9" />
      <rect x="8.2" y="6" width="7.6" height="4.8" rx="1" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="9.2" cy="14" r="1.1" fill="currentColor" />
      <circle cx="14.8" cy="14" r="1.1" fill="currentColor" />
      <path
        d="M8.5 17.2L6.2 20.8M15.5 17.2L17.8 20.8M6.5 20.2H17.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Official Belarus Railway (БЖД) «Городские линии» icon from pass.rw.by.
 */
export function IconBchCityLine({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 17 17"
      fill="none"
      className={className}
      style={{ flexShrink: 0, display: 'block', ...style }}
      aria-hidden="true"
    >
      <g fill="none" fillRule="evenodd">
        <path
          d="M2.004.11H14.85c1.099 0 1.997.852 1.997 1.892v13.047c0 1.04-.898 1.891-1.997 1.891H2.004c-1.099 0-1.998-.85-1.998-1.891V2.002C.006.962.905.11 2.004.11z"
          fill="#EC1D24"
        />
        <g fill="#FEFEFE">
          <path d="M13.583 12.84c-1.258-.463-1.627-1.253-2.025-2.475-.399-1.223-1.656-1.235-3.039-1.832.154.067 2.438.095 3.46 1.17 1.023 1.077 1.754 1.681 1.604 3.137" />
          <path d="M14.757 10.85c-1.34-.005-1.957-.621-2.75-1.634-.793-1.012-1.978-.595-3.482-.683.167.01 2.324-.743 3.653-.082 1.328.661 2.222.98 2.58 2.399" />
          <path d="M15.18 8.579c-1.262.453-2.052.085-3.144-.596-1.091-.68-2.062.118-3.506.548.16-.047 1.93-1.492 3.404-1.325 1.476.167 2.425.161 3.246 1.373" />
          <path d="M14.8 6.3c-1.031.857-1.9.782-3.158.515-1.259-.267-1.898.815-3.108 1.713.135-.099 1.302-2.062 2.746-2.409 1.443-.347 2.333-.677 3.52.18" />
          <path d="M13.662 4.289c-.675 1.158-1.517 1.383-2.791 1.563-1.274.18-1.505 1.414-2.334 2.672.093-.14.518-2.383 1.756-3.202 1.238-.82 1.96-1.434 3.369-1.033" />
          <path d="M11.905 2.788c-.238 1.318-.952 1.818-2.088 2.422-1.136.604-.93 1.843-1.278 3.308.04-.162-.33-2.416.553-3.608.883-1.193 1.352-2.018 2.813-2.122" />
          <path d="M9.74 1.977c.227 1.32-.273 2.034-1.133 2.99-.86.956-.243 2.05-.069 3.546-.018-.166-1.136-2.158-.715-3.58.421-1.423.58-2.358 1.916-2.956" />
          <path d="M7.428 1.956c.666 1.163.44 2.004-.041 3.197-.481 1.192.474 2.01 1.149 3.355-.075-.15-1.806-1.64-1.898-3.12-.09-1.48-.262-2.413.79-3.432" />
          <path d="M5.248 2.726c1.024.865 1.1 1.733 1.056 3.018-.044 1.285 1.133 1.726 2.228 2.76-.121-.115-2.258-.923-2.851-2.283-.593-1.36-1.072-2.178-.433-3.495" />
          <path d="M3.463 4.195c1.259.463 1.627 1.252 2.025 2.475.399 1.222 1.656 1.235 3.039 1.832-.153-.067-2.438-.096-3.46-1.171-1.023-1.076-1.754-1.68-1.604-3.136" />
          <path d="M2.289 6.185c1.34.005 1.957.62 2.75 1.633.793 1.013 1.978.595 3.482.684-.167-.011-2.323.743-3.652.081-1.33-.66-2.223-.98-2.58-2.398" />
          <path d="M1.867 8.456c1.261-.454 2.051-.086 3.143.595 1.091.68 2.062-.117 3.506-.548-.16.047-1.93 1.493-3.404 1.325-1.475-.167-2.424-.16-3.245-1.372" />
          <path d="M2.247 10.735c1.03-.858 1.899-.782 3.157-.515 1.26.266 1.899-.815 3.108-1.714-.135.1-1.302 2.062-2.746 2.41-1.443.346-2.333.676-3.52-.181" />
          <path d="M3.384 12.746c.675-1.158 1.517-1.384 2.791-1.563C7.45 11.003 7.68 9.768 8.51 8.51c-.093.14-.518 2.383-1.756 3.202-1.237.82-1.96 1.433-3.369 1.033" />
          <path d="M5.142 14.247c.237-1.319.951-1.818 2.087-2.423 1.136-.604.93-1.843 1.278-3.308-.04.163.33 2.416-.553 3.609s-1.352 2.017-2.812 2.122" />
          <path d="M7.307 15.057c-.228-1.32.272-2.034 1.132-2.99.86-.956.243-2.05.069-3.545.019.166 1.136 2.157.715 3.58-.421 1.422-.58 2.357-1.916 2.955" />
          <path d="M9.619 15.078c-.667-1.162-.441-2.004.04-3.196.482-1.193-.473-2.01-1.149-3.355.075.15 1.807 1.639 1.898 3.12.091 1.48.262 2.413-.79 3.431" />
          <path d="M11.798 14.308c-1.024-.865-1.1-1.732-1.056-3.017.044-1.285-1.132-1.727-2.228-2.76.121.115 2.259.923 2.851 2.283.593 1.36 1.073 2.178.433 3.494" />
        </g>
      </g>
    </svg>
  );
}

/**
 * Official Belarus Railway (БЖД) «Региональные линии экономкласса» icon from pass.rw.by.
 */
export function IconBchRegionalEconomy({ size = 16, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 17 17"
      fill="none"
      className={className}
      style={{ flexShrink: 0, display: 'block', ...style }}
      aria-hidden="true"
    >
      <g fill="none" fillRule="evenodd">
        <path
          d="M2.072.18h12.79c1.095 0 1.99.848 1.99 1.883v12.99c0 1.035-.895 1.883-1.99 1.883H2.073c-1.094 0-1.989-.848-1.989-1.883V2.063C.083 1.028.978.18 2.073.18"
          fill="#0A45BB"
        />
        <g fill="#FEFEFE">
          <path d="M3.71 3.874c1.015-.73 2.364-.381 3.02-.192-.391.256-.832 1.215-.89 2.118-.08 1.233.393 3.82 1.38 4.737-.083-.023-3.19-1.033-4.117-3.893-.41-1.289-.094-2.246.607-2.77M6.753 3.658c.475-.618.969-1.022 1.84-1.416 2.216-.753 4.314.928 2.125 3.876-2.662 3.583-3.221 4.299-3.443 4.42.28-.802 1.793-4.649-.522-6.88" />
          <path d="M13.708 6.152c2.706 2.198-3.477 4.724-6.323 4.404.802-.333 3.597-5.755 6.323-4.404M7.2 10.635c.311 2.8-2.9 4.696-3.685 2.78-.593-1.445 2.278-3.222 3.685-2.78" />
          <path d="M7.357 10.676c-.71 5.571 4.818 5.164 4.574 2.795-.234-2.276-4.22-2.666-4.574-2.795" />
        </g>
      </g>
    </svg>
  );
}

export function BchLineIcon({
  category,
  size = 16,
  className,
  style,
}: IconProps & { category: 'city' | 'regional_economy' | 'suburban' }) {
  if (category === 'city') {
    return <IconBchCityLine size={size} className={className} style={style} />;
  }
  return <IconBchRegionalEconomy size={size} className={className} style={style} />;
}



