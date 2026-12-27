import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { TransportType } from '../types/transport';
import type { RoutePillStyle } from '../data/minskMetro';
import { getVehicleMiniGlyph } from '../utils/vehicleSvg';

interface RoutePillProps {
  type: TransportType;
  number: string;
  pill: RoutePillStyle;
  size?: 'md' | 'lg';
  isMetro?: boolean;
  ariaLabel?: string;
}

/**
 * Uniform-width route number badge across the entire UI.
 * Every non-metro badge shares an identical fixed width; if a long route number
 * (e.g. minibus "1064-ТК") doesn't fit at full size, padding/gap gently tighten
 * and the number font size scales down synchronously before paint.
 */
export function RoutePill({
  type,
  number,
  pill,
  size = 'md',
  isMetro = false,
  ariaLabel,
}: RoutePillProps) {
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const numRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    if (isMetro) return;
    const pillEl = pillRef.current;
    const numEl = numRef.current;
    if (!pillEl || !numEl) return;

    const baseFont = size === 'lg' ? 16 : 13.5;
    const minFont = size === 'lg' ? 10 : 8.5;

    const fit = () => {
      pillEl.classList.remove('is-tight');
      numEl.style.fontSize = '';

      if (pillEl.scrollWidth <= pillEl.clientWidth + 0.5) return;

      // Step 1: tighten inner padding/gap and icon slightly before shrinking digits
      pillEl.classList.add('is-tight');
      if (pillEl.scrollWidth <= pillEl.clientWidth + 0.5) return;

      // Step 2: compute proportional font size so the number fits cleanly on one line
      const numWidth = numEl.scrollWidth;
      const nonNumWidth = pillEl.scrollWidth - numWidth;
      const availForNum = Math.max(12, pillEl.clientWidth - nonNumWidth - 1);
      let nextFont =
        numWidth > 0 ? Math.min(baseFont, (baseFont * availForNum) / numWidth) : baseFont;
      nextFont = Math.max(minFont, Math.floor(nextFont * 2) / 2);
      numEl.style.fontSize = `${nextFont}px`;

      // Micro-step adjustment if subpixel glyph metrics still slightly exceed clientWidth
      while (pillEl.scrollWidth > pillEl.clientWidth + 0.5 && nextFont > minFont) {
        nextFont = Math.max(minFont, nextFont - 0.5);
        numEl.style.fontSize = `${nextFont}px`;
      }
    };

    fit();

    let cancelled = false;
    const onFonts = () => {
      if (!cancelled) fit();
    };
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts?.ready) {
      void fonts.ready.then(onFonts);
    }
    fonts?.addEventListener?.('loadingdone', onFonts);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onFonts) : null;
    ro?.observe(pillEl);

    return () => {
      cancelled = true;
      fonts?.removeEventListener?.('loadingdone', onFonts);
      ro?.disconnect();
    };
  }, [number, size, isMetro, type]);

  if (isMetro) {
    return (
      <span
        className={`route-pill ${size === 'lg' ? 'route-pill-lg' : ''} is-metro-pill`}
        style={{
          backgroundColor: pill.backgroundColor,
          color: pill.color,
        }}
        aria-label={ariaLabel}
      >
        М
      </span>
    );
  }

  return (
    <span
      ref={pillRef}
      className={`route-pill ${size === 'lg' ? 'route-pill-lg' : ''}`}
      style={
        {
          backgroundColor: pill.backgroundColor,
          color: pill.color,
          borderColor: pill.borderColor,
          '--pill-cutout': pill.cutoutColor,
        } as CSSProperties
      }
      aria-label={ariaLabel}
    >
      <span
        className="route-pill-glyph"
        dangerouslySetInnerHTML={{ __html: getVehicleMiniGlyph(type) }}
      />
      <span ref={numRef} className="route-pill-num">
        {number}
      </span>
    </span>
  );
}

/**
 * Auto-fits a route number string inside a fixed-width schedule chip so every
 * ground-transport chip shares the exact same width without clipping long numbers.
 */
export function FitChipText({ text }: { text: string }) {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const el = spanRef.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;

    const baseFont = 13;
    const minFont = 8.5;

    const fit = () => {
      el.style.fontSize = '';
      if (parent.scrollWidth <= parent.clientWidth + 0.5) return;

      const cs = window.getComputedStyle(parent);
      const padX =
        (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const avail = Math.max(16, parent.clientWidth - padX - 1);
      const textW = el.scrollWidth;
      let nextFont = textW > 0 ? Math.min(baseFont, (baseFont * avail) / textW) : baseFont;
      nextFont = Math.max(minFont, Math.floor(nextFont * 2) / 2);
      el.style.fontSize = `${nextFont}px`;

      while (parent.scrollWidth > parent.clientWidth + 0.5 && nextFont > minFont) {
        nextFont = Math.max(minFont, nextFont - 0.5);
        el.style.fontSize = `${nextFont}px`;
      }
    };

    fit();

    let cancelled = false;
    const onFonts = () => {
      if (!cancelled) fit();
    };
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts?.ready) {
      void fonts.ready.then(onFonts);
    }
    fonts?.addEventListener?.('loadingdone', onFonts);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onFonts) : null;
    ro?.observe(parent);

    return () => {
      cancelled = true;
      fonts?.removeEventListener?.('loadingdone', onFonts);
      ro?.disconnect();
    };
  }, [text]);

  return (
    <span ref={spanRef} className="schedule-chip-num">
      {text}
    </span>
  );
}
