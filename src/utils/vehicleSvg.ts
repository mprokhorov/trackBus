import type { TransportType, VehicleIconMode } from '../types/transport';
import { TRANSPORT_META } from '../types/transport';

/**
 * Top-down detailed SVG figures styled after real Minsk public transport livery:
 *  - Bus (0): Minsk yellow MAZ (long body, panoramic windshield, mirrors, roof A/C & hatches)
 *  - Trolleybus (1): Minsk lime-green BKM with iconic twin trolley poles ("рога") trailing back
 *  - Tram (2): Minsk turquoise & red-accented articulated BKM with central bellows & roof pantograph
 *  - Minibus (3): Shorter, compact white Sprinter/Gazelle with amber stripe & roof sign
 *  - Metro (4): Purple M emblem
 *
 * All top-down figures point NORTH (0 deg) so rotating by vehicle.Bearing aligns them with travel direction.
 */
export function getVehicleFigureSvg(type: TransportType, scale = 1): string {
  switch (type) {
    case 0: {
      // Minsk Yellow MAZ Bus
      const w = Math.round(28 * scale);
      const h = Math.round(58 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 28 58">
        <!-- Side mirrors -->
        <rect x="0.5" y="7" width="3" height="4.5" rx="1.2" fill="#1E293B"/>
        <rect x="24.5" y="7" width="3" height="4.5" rx="1.2" fill="#1E293B"/>
        <!-- Main body -->
        <rect x="3" y="2" width="22" height="54" rx="6.5" fill="#F5C400" stroke="#854D0E" stroke-width="1.6"/>
        <!-- Roof inner highlight -->
        <rect x="5.5" y="13" width="17" height="38" rx="3" fill="#FDE047"/>
        <!-- Panoramic front windshield -->
        <path d="M5.5 11.5 C5.5 6.2, 7.5 4.2, 14 4.2 C20.5 4.2, 22.5 6.2, 22.5 11.5 Z" fill="#1E293B"/>
        <path d="M8 7.5 Q14 5.5 20 7.5" fill="none" stroke="#94A3B8" stroke-width="1.1" stroke-linecap="round" opacity="0.7"/>
        <!-- Front headlights -->
        <ellipse cx="7.2" cy="3.5" rx="2.1" ry="1.2" fill="#FEF9C3"/>
        <ellipse cx="20.8" cy="3.5" rx="2.1" ry="1.2" fill="#FEF9C3"/>
        <!-- Roof A/C unit -->
        <rect x="7.5" y="16" width="13" height="10" rx="2.5" fill="#F8FAFC" stroke="#94A3B8" stroke-width="0.9"/>
        <line x1="9.5" y1="19" x2="18.5" y2="19" stroke="#CBD5E1" stroke-width="1"/>
        <line x1="9.5" y1="22.5" x2="18.5" y2="22.5" stroke="#CBD5E1" stroke-width="1"/>
        <!-- Roof hatches -->
        <rect x="9" y="30" width="10" height="7" rx="1.5" fill="#EAB308" stroke="#A16207" stroke-width="0.8"/>
        <rect x="9" y="40.5" width="10" height="7" rx="1.5" fill="#EAB308" stroke="#A16207" stroke-width="0.8"/>
        <!-- Rear window & taillights -->
        <rect x="7" y="51.5" width="14" height="2.4" rx="1" fill="#334155"/>
        <rect x="5.2" y="54" width="4.5" height="1.8" rx="0.8" fill="#EF4444"/>
        <rect x="18.3" y="54" width="4.5" height="1.8" rx="0.8" fill="#EF4444"/>
      </svg>`;
    }

    case 1: {
      // Minsk Lime-Green BKM Trolleybus with iconic twin trolley poles ("рога")
      const w = Math.round(30 * scale);
      const h = Math.round(68 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 30 68">
        <!-- Side mirrors -->
        <rect x="1.5" y="7" width="3" height="4.5" rx="1.2" fill="#1E293B"/>
        <rect x="25.5" y="7" width="3" height="4.5" rx="1.2" fill="#1E293B"/>
        <!-- Main body -->
        <rect x="4" y="2" width="22" height="53" rx="6.5" fill="#47C138" stroke="#14532D" stroke-width="1.6"/>
        <!-- Lighter lime roof panel -->
        <rect x="6.5" y="13" width="17" height="37" rx="3" fill="#86EFAC"/>
        <!-- Front windshield -->
        <path d="M6.5 11.5 C6.5 6.2, 8.5 4.2, 15 4.2 C21.5 4.2, 23.5 6.2, 23.5 11.5 Z" fill="#0F172A"/>
        <path d="M9 7.5 Q15 5.5 21 7.5" fill="none" stroke="#94A3B8" stroke-width="1.1" stroke-linecap="round" opacity="0.7"/>
        <!-- Headlights -->
        <ellipse cx="8.2" cy="3.5" rx="2" ry="1.2" fill="#FEF9C3"/>
        <ellipse cx="21.8" cy="3.5" rx="2" ry="1.2" fill="#FEF9C3"/>
        <!-- Traction electronics box on roof -->
        <rect x="8.5" y="15.5" width="13" height="11" rx="2.2" fill="#F1F5F9" stroke="#475569" stroke-width="0.9"/>
        <!-- Pole turret base -->
        <rect x="9.5" y="30" width="11" height="7" rx="2" fill="#166534"/>
        <circle cx="12.5" cy="33.5" r="1.8" fill="#E2E8F0"/>
        <circle cx="17.5" cy="33.5" r="1.8" fill="#E2E8F0"/>
        <!-- Rear lights -->
        <rect x="6.2" y="53" width="4.5" height="1.8" rx="0.8" fill="#EF4444"/>
        <rect x="19.3" y="53" width="4.5" height="1.8" rx="0.8" fill="#EF4444"/>
        <!-- Iconic twin trolley poles ("рога") trailing back past the rear -->
        <line x1="12.5" y1="34" x2="8.5" y2="64.5" stroke="#0F172A" stroke-width="2.1" stroke-linecap="round"/>
        <line x1="17.5" y1="34" x2="21.5" y2="64.5" stroke="#0F172A" stroke-width="2.1" stroke-linecap="round"/>
        <line x1="12.5" y1="34" x2="8.5" y2="64.5" stroke="#CBD5E1" stroke-width="0.8" stroke-linecap="round"/>
        <line x1="17.5" y1="34" x2="21.5" y2="64.5" stroke="#CBD5E1" stroke-width="0.8" stroke-linecap="round"/>
        <!-- Collector shoes at tips -->
        <rect x="6.5" y="63.2" width="4" height="2.4" rx="1" fill="#F59E0B" stroke="#0F172A" stroke-width="0.7"/>
        <rect x="19.5" y="63.2" width="4" height="2.4" rx="1" fill="#F59E0B" stroke="#0F172A" stroke-width="0.7"/>
      </svg>`;
    }

    case 2: {
      // Minsk BKM Tram (long narrow articulated turquoise/red body with diamond pantograph)
      const w = Math.round(24 * scale);
      const h = Math.round(68 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 68">
        <!-- Rear section -->
        <rect x="3" y="36" width="18" height="30" rx="5.5" fill="#06B6D4" stroke="#155E75" stroke-width="1.5"/>
        <!-- Articulated bellows (гармошка) -->
        <rect x="4.5" y="31.5" width="15" height="6" rx="1" fill="#334155"/>
        <line x1="4.5" y1="33.5" x2="19.5" y2="33.5" stroke="#64748B" stroke-width="1"/>
        <line x1="4.5" y1="35.5" x2="19.5" y2="35.5" stroke="#64748B" stroke-width="1"/>
        <!-- Front section -->
        <rect x="3" y="2" width="18" height="30.5" rx="5.5" fill="#06B6D4" stroke="#155E75" stroke-width="1.5"/>
        <!-- Red Minsk tram accent stripe along sides -->
        <rect x="4" y="10" width="1.8" height="20" rx="0.8" fill="#EF4444"/>
        <rect x="18.2" y="10" width="1.8" height="20" rx="0.8" fill="#EF4444"/>
        <rect x="4" y="38.5" width="1.8" height="20" rx="0.8" fill="#EF4444"/>
        <rect x="18.2" y="38.5" width="1.8" height="20" rx="0.8" fill="#EF4444"/>
        <!-- White roof decks -->
        <rect x="6.5" y="10.5" width="11" height="19.5" rx="2" fill="#ECFEFF"/>
        <rect x="6.5" y="39" width="11" height="19" rx="2" fill="#ECFEFF"/>
        <!-- Tapered front windshield -->
        <path d="M5.5 9.5 C5.5 4.8, 7.5 3.5, 12 3.5 C16.5 3.5, 18.5 4.8, 18.5 9.5 Z" fill="#0F172A"/>
        <!-- Rear cab window -->
        <path d="M6 60 C6 63.5, 7.5 64.5, 12 64.5 C16.5 64.5, 18 63.5, 18 60 Z" fill="#1E293B"/>
        <!-- Headlights -->
        <circle cx="7.5" cy="3.2" r="1.4" fill="#FEF9C3"/>
        <circle cx="16.5" cy="3.2" r="1.4" fill="#FEF9C3"/>
        <!-- Diamond Pantograph on roof -->
        <polygon points="12,13 17,19.5 12,26 7,19.5" fill="none" stroke="#1E293B" stroke-width="1.6" stroke-linejoin="round"/>
        <line x1="6" y1="19.5" x2="18" y2="19.5" stroke="#EF4444" stroke-width="2" stroke-linecap="round"/>
        <circle cx="12" cy="19.5" r="1.5" fill="#0F172A"/>
        <!-- Rear roof equipment -->
        <rect x="8.2" y="44" width="7.6" height="9" rx="1.5" fill="#CBD5E1" stroke="#64748B" stroke-width="0.8"/>
      </svg>`;
    }

    case 3: {
      // Short compact white Minibus (Sprinter / Маршрутка) with amber stripe
      const w = Math.round(24 * scale);
      const h = Math.round(40 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 40">
        <!-- Side mirrors -->
        <rect x="0.8" y="8" width="2.4" height="3.5" rx="1" fill="#1E293B"/>
        <rect x="20.8" y="8" width="2.4" height="3.5" rx="1" fill="#1E293B"/>
        <!-- Compact rounded van body -->
        <path d="M4 11 C4 4.5, 6.8 2, 12 2 C17.2 2, 20 4.5, 20 11 L20 34.5 C20 37, 18.2 38.5, 15.8 38.5 L8.2 38.5 C5.8 38.5, 4 37, 4 34.5 Z" fill="#FFFFFF" stroke="#475569" stroke-width="1.6"/>
        <!-- Characteristic yellow-amber marshrutka side stripes -->
        <rect x="4.8" y="13" width="2" height="22" rx="1" fill="#F59E0B"/>
        <rect x="17.2" y="13" width="2" height="22" rx="1" fill="#F59E0B"/>
        <!-- Short hood & windshield -->
        <path d="M6.2 13 C6.2 8.5, 8 7, 12 7 C16 7, 17.8 8.5, 17.8 13 Z" fill="#1E293B"/>
        <!-- Yellow taxi/route roof beacon -->
        <rect x="8" y="15.5" width="8" height="4" rx="1.5" fill="#F59E0B" stroke="#B45309" stroke-width="0.8"/>
        <!-- Roof hatch -->
        <rect x="8.5" y="23.5" width="7" height="7" rx="1.5" fill="#F1F5F9" stroke="#CBD5E1" stroke-width="0.9"/>
        <!-- Headlights & taillights -->
        <ellipse cx="7.5" cy="4.2" rx="1.8" ry="1.1" fill="#FEF08A"/>
        <ellipse cx="16.5" cy="4.2" rx="1.8" ry="1.1" fill="#FEF08A"/>
        <rect x="6" y="36.5" width="3.8" height="1.5" rx="0.7" fill="#EF4444"/>
        <rect x="14.2" y="36.5" width="3.8" height="1.5" rx="0.7" fill="#EF4444"/>
      </svg>`;
    }

    default: {
      // Metro emblem
      const size = Math.round(28 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 28 28">
        <circle cx="14" cy="14" r="12" fill="#8E24AA" stroke="#FFFFFF" stroke-width="2"/>
        <path d="M8 20 V9 L14 15.5 L20 9 V20" fill="none" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    }
  }
}

/**
 * Small monochrome vehicle type glyph (used inside classic map icon & badges).
 */
export function getVehicleMiniGlyph(type: TransportType): string {
  switch (type) {
    case 0:
      return `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><rect x="3" y="2" width="10" height="10" rx="2"/><circle cx="5.5" cy="13.5" r="1.2"/><circle cx="10.5" cy="13.5" r="1.2"/><rect x="4.5" y="4" width="7" height="4" rx="0.8" fill="#0F172A" opacity="0.45"/></svg>`;
    case 1:
      return `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M5 1 L7 3.5 M11 1 L9 3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><rect x="3" y="3.5" width="10" height="9" rx="2"/><circle cx="5.5" cy="13.8" r="1.1"/><circle cx="10.5" cy="13.8" r="1.1"/></svg>`;
    case 2:
      return `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M5.5 1.5 L10.5 1.5 M8 1.5 L8 3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><rect x="3.5" y="3.5" width="9" height="9.5" rx="2"/><path d="M5 14.5 L3.8 15.5 M11 14.5 L12.2 15.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
    case 3:
      return `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M2.5 5.5 C2.5 4.2 3.5 3.5 5 3.5 H10.5 L13.5 7 V11.5 H2.5 Z"/><circle cx="5.2" cy="12.5" r="1.4"/><circle cx="11.2" cy="12.5" r="1.4"/></svg>`;
    default:
      return `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 V4 L8 9.5 L13 4 V13"/></svg>`;
  }
}

/**
 * Classic circular/teardrop pointer rotated by Bearing (points north at 0 deg).
 */
export function getClassicDropSvg(type: TransportType): string {
  const color = TRANSPORT_META[type].classicColor;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="40" viewBox="0 0 34 40">
    <!-- Teardrop pointing North -->
    <path d="M17 2 L24.5 13 A12 12 0 1 1 9.5 13 Z" fill="${color}" stroke="#FFFFFF" stroke-width="2.2" stroke-linejoin="round"/>
  </svg>`;
}

/**
 * Builds the inner DOM HTML for a MapLibre vehicle marker element.
 * Separates the rotated body from the upright route number badge so labels are always readable.
 */
export function renderVehicleMarkerHtml(params: {
  type: TransportType;
  number: string;
  bearing: number;
  mode: VehicleIconMode;
  isFavorite: boolean;
  isSelected: boolean;
}): string {
  const { type, number, bearing, mode, isFavorite, isSelected } = params;
  const meta = TRANSPORT_META[type];
  const starHtml = isFavorite
    ? `<svg class="vm-star" width="9" height="9" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M10 2L12.4 7L17.8 7.7L13.9 11.5L14.8 16.9L10 14.3L5.2 16.9L6.1 11.5L2.2 7.7L7.6 7L10 2Z"/></svg>`
    : '';

  if (mode === 'classic') {
    return `
      <div class="vm-root vm-classic ${isFavorite ? 'is-fav' : ''} ${isSelected ? 'is-selected' : ''}">
        <div class="vm-rotator" style="transform: rotate(${bearing}deg)">
          ${getClassicDropSvg(type)}
        </div>
        <div class="vm-classic-core">
          <span class="vm-glyph">${getVehicleMiniGlyph(type)}</span>
        </div>
        <div class="vm-badge" style="--badge-bg: ${meta.classicColor}">
          ${starHtml}<span>${escapeHtml(number)}</span>
        </div>
      </div>
    `;
  }

  // Minsk realistic top-down figure mode
  return `
    <div class="vm-root vm-figure ${isFavorite ? 'is-fav' : ''} ${isSelected ? 'is-selected' : ''}">
      <div class="vm-rotator" style="transform: rotate(${bearing}deg)">
        ${getVehicleFigureSvg(type, isSelected ? 1.08 : 0.92)}
      </div>
      <div class="vm-badge vm-badge-figure" style="--badge-bg: ${meta.classicColor}">
        ${starHtml}<span>${escapeHtml(number)}</span>
      </div>
    </div>
  `;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
