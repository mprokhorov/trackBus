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

export function IconStar({ size = 18, className, style, filled = false }: IconProps) {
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
        d="M10 2.2L12.35 6.95L17.6 7.7L13.8 11.4L14.7 16.65L10 14.15L5.3 16.65L6.2 11.4L2.4 7.7L7.65 6.95L10 2.2Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="miter"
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
      {/* Subtle monochrome back glass panel */}
      <rect
        x="4.8"
        y="9.4"
        width="14.4"
        height="8.2"
        rx="0.6"
        fill="currentColor"
        fillOpacity="0.24"
      />
      {/* Arched pavilion canopy roof */}
      <path
        d="M2.0 6.3C2.0 4.35 3.45 3.1 5.4 3.1H18.6C20.55 3.1 22.0 4.35 22.0 6.3C22.0 7.15 21.35 7.75 20.5 7.75H3.5C2.65 7.75 2.0 7.15 2.0 6.3Z"
        fill="currentColor"
      />
      {/* Left & right vertical pillars */}
      <rect x="3.15" y="7.5" width="1.65" height="12.3" fill="currentColor" />
      <rect x="19.2" y="7.5" width="1.65" height="12.3" fill="currentColor" />
      {/* Rounded pillar base feet */}
      <rect x="2.45" y="19.35" width="3.05" height="1.55" rx="0.775" fill="currentColor" />
      <rect x="18.5" y="19.35" width="3.05" height="1.55" rx="0.775" fill="currentColor" />
      {/* Waiting bench seat & twin legs */}
      <rect x="6.5" y="15.8" width="11.0" height="1.65" rx="0.825" fill="currentColor" />
      <rect x="7.7" y="17.1" width="1.55" height="3.8" rx="0.55" fill="currentColor" />
      <rect x="14.75" y="17.1" width="1.55" height="3.8" rx="0.55" fill="currentColor" />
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
 * Modern trackBus-styled Metro emblem: soft rounded squircle with subtle top sheen
 * and crisp geometric white "М" (colored by the station's line or canonical metro blue).
 */
export function IconMinskMetro({
  size = 26,
  color = '#1D5FD6',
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
      <rect x="1.5" y="1.5" width="25" height="25" rx="8" fill={color} />
      <rect
        x="1.5"
        y="1.5"
        width="25"
        height="12.5"
        rx="8"
        fill="#FFFFFF"
        fillOpacity="0.14"
      />
      <rect
        x="1.75"
        y="1.75"
        width="24.5"
        height="24.5"
        rx="7.75"
        stroke="#FFFFFF"
        strokeOpacity="0.22"
        strokeWidth="0.75"
      />
      <path
        d="M7.6 19.6V8.6C7.6 8.15 8.12 7.9 8.46 8.2L14 13.15L19.54 8.2C19.88 7.9 20.4 8.15 20.4 8.6V19.6"
        stroke="#FFFFFF"
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

