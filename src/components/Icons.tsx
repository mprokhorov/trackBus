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
      viewBox="0 0 20 20"
      fill="none"
      className={className}
      style={style}
      aria-hidden="true"
    >
      <path d="M3 5.5H17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
      <path d="M3 10H17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
      <path d="M3 14.5H17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" />
      <rect x="5.5" y="3.5" width="3" height="4" fill="currentColor" />
      <rect x="12" y="8" width="3" height="4" fill="currentColor" />
      <rect x="7" y="12.5" width="3" height="4" fill="currentColor" />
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
        d="M2.5 5L7.5 3.2L12.5 5.2L17.5 3.5V15L12.5 16.8L7.5 14.8L2.5 16.5V5Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="miter"
      />
      <path d="M7.5 3.2V14.8M12.5 5.2V16.8" stroke="currentColor" strokeWidth="1.5" />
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
        strokeLinejoin="miter"
      />
    </svg>
  );
}
