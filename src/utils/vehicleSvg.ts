import type { TransportType, VehicleIconMode } from '../types/transport';
import { TRANSPORT_META, normalizeTransportType } from '../types/transport';

/**
 * Top-down detailed SVG figures styled after real Minsk public transport livery
 * with realistic length/width proportions (scale 1m = 4px at scale=1):
 *  - Bus (0):        MAZ-203 (12.0 m x 2.55 m)          -> body 48 x 20 px
 *  - Trolleybus (1): BKM-321 (12.3 m x 2.50 m + poles)  -> body 49 x 20 px (+ 9 px poles)
 *  - Tram (2):       BKM-62103 / T811 (16.0 m x 2.50 m) -> body 64 x 19 px
 *  - Minibus (3):    Mercedes Sprinter (7.0 m x 2.00 m) -> body 28 x 15.6 px
 *  - Metro (4):      Red M emblem (#E02424)
 *  - Rail (5):       Belarus Railway train emblem (#B9382C)
 *
 * All top-down figures point NORTH (0 deg) so rotating by vehicle.Bearing aligns them with travel direction.
 */
export function getVehicleFigureSvg(
  type: TransportType,
  scale = 1,
  metroColor = '#393186'
): string {
  switch (normalizeTransportType(type)) {
    case 0: {
      // Minsk Yellow MAZ-203 Bus (12.0 m x 2.55 m -> body 48 x 20)
      const w = Math.round(24 * scale);
      const h = Math.round(52 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 52">
        <!-- Side mirrors -->
        <rect x="0.4" y="6" width="2.4" height="4" rx="1" fill="#1E293B"/>
        <rect x="21.2" y="6" width="2.4" height="4" rx="1" fill="#1E293B"/>
        <!-- Main body (48 x 20) -->
        <rect x="2" y="2" width="20" height="48" rx="5.5" fill="#FFDD00" stroke="#8A6D00" stroke-width="1.5"/>
        <!-- Roof inner panel -->
        <rect x="4.5" y="12" width="15" height="33" rx="2.5" fill="#FFF066"/>
        <!-- Panoramic front windshield -->
        <path d="M4.5 10.8 C4.5 5.8, 6.4 4, 12 4 C17.6 4, 19.5 5.8, 19.5 10.8 Z" fill="#1E293B"/>
        <path d="M6.8 7.2 Q12 5.4 17.2 7.2" fill="none" stroke="#94A3B8" stroke-width="1" stroke-linecap="round" opacity="0.7"/>
        <!-- Front headlights -->
        <ellipse cx="6" cy="3.4" rx="1.8" ry="1.1" fill="#FEF9C3"/>
        <ellipse cx="18" cy="3.4" rx="1.8" ry="1.1" fill="#FEF9C3"/>
        <!-- Roof A/C unit -->
        <rect x="6.5" y="14.5" width="11" height="8.5" rx="2" fill="#F8FAFC" stroke="#94A3B8" stroke-width="0.9"/>
        <line x1="8.2" y1="17.2" x2="15.8" y2="17.2" stroke="#CBD5E1" stroke-width="0.9"/>
        <line x1="8.2" y1="20.2" x2="15.8" y2="20.2" stroke="#CBD5E1" stroke-width="0.9"/>
        <!-- Roof hatches -->
        <rect x="7.5" y="26.5" width="9" height="6.2" rx="1.3" fill="#F7CE00" stroke="#A68600" stroke-width="0.8"/>
        <rect x="7.5" y="35.5" width="9" height="6.2" rx="1.3" fill="#F7CE00" stroke="#A68600" stroke-width="0.8"/>
        <!-- Rear window & taillights -->
        <rect x="6" y="45.8" width="12" height="2.2" rx="0.9" fill="#334155"/>
        <rect x="4" y="48.2" width="4" height="1.6" rx="0.7" fill="#EF4444"/>
        <rect x="16" y="48.2" width="4" height="1.6" rx="0.7" fill="#EF4444"/>
      </svg>`;
    }

    case 1: {
      // Rich Mint-Pistachio Minsk BKM Vitovt Trolleybus (12.3 m x 2.50 m -> body 49 x 19.6 + twin poles)
      const w = Math.round(24 * scale);
      const h = Math.round(62 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 24 62">
        <!-- Side mirrors -->
        <rect x="0.4" y="6" width="2.4" height="4" rx="1" fill="#1E293B"/>
        <rect x="21.2" y="6" width="2.4" height="4" rx="1" fill="#1E293B"/>
        <!-- Main body (49 x 19.6) -->
        <rect x="2.2" y="2" width="19.6" height="49" rx="5.5" fill="#64DC85" stroke="#2B7A43" stroke-width="1.5"/>
        <!-- Fresh mint-pistachio roof panel -->
        <rect x="4.5" y="12" width="15" height="34" rx="2.5" fill="#A8F0BC"/>
        <!-- Front windshield -->
        <path d="M4.5 10.8 C4.5 5.8, 6.4 4, 12 4 C17.6 4, 19.5 5.8, 19.5 10.8 Z" fill="#0F172A"/>
        <path d="M6.8 7.2 Q12 5.4 17.2 7.2" fill="none" stroke="#94A3B8" stroke-width="1" stroke-linecap="round" opacity="0.7"/>
        <!-- Headlights -->
        <ellipse cx="6.2" cy="3.4" rx="1.8" ry="1.1" fill="#FEF9C3"/>
        <ellipse cx="17.8" cy="3.4" rx="1.8" ry="1.1" fill="#FEF9C3"/>
        <!-- Traction electronics box on roof -->
        <rect x="6.5" y="14.5" width="11" height="9.5" rx="2" fill="#F1F5F9" stroke="#475569" stroke-width="0.9"/>
        <!-- Pole turret base -->
        <rect x="7.2" y="27.5" width="9.6" height="6.5" rx="1.8" fill="#388C51"/>
        <circle cx="9.8" cy="30.8" r="1.5" fill="#E2E8F0"/>
        <circle cx="14.2" cy="30.8" r="1.5" fill="#E2E8F0"/>
        <!-- Rear lights -->
        <rect x="4.2" y="49.2" width="4" height="1.6" rx="0.7" fill="#EF4444"/>
        <rect x="15.8" y="49.2" width="4" height="1.6" rx="0.7" fill="#EF4444"/>
        <!-- Iconic twin trolley poles trailing back past the rear -->
        <line x1="9.8" y1="31.5" x2="6.2" y2="59.2" stroke="#0F172A" stroke-width="2" stroke-linecap="round"/>
        <line x1="14.2" y1="31.5" x2="17.8" y2="59.2" stroke="#0F172A" stroke-width="2" stroke-linecap="round"/>
        <line x1="9.8" y1="31.5" x2="6.2" y2="59.2" stroke="#CBD5E1" stroke-width="0.75" stroke-linecap="round"/>
        <line x1="14.2" y1="31.5" x2="17.8" y2="59.2" stroke="#CBD5E1" stroke-width="0.75" stroke-linecap="round"/>
        <!-- Collector shoes at tips -->
        <rect x="4.4" y="58" width="3.6" height="2.2" rx="0.9" fill="#3CA85C" stroke="#0F172A" stroke-width="0.7"/>
        <rect x="16" y="58" width="3.6" height="2.2" rx="0.9" fill="#3CA85C" stroke="#0F172A" stroke-width="0.7"/>
      </svg>`;
    }

    case 2: {
      // Rich Turquoise BKM-62103 / T811 Tram (16.0 m x 2.50 m -> body 64 x 19)
      const w = Math.round(22 * scale);
      const h = Math.round(68 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 22 68">
        <!-- Rear section -->
        <rect x="1.6" y="36" width="18.8" height="30" rx="5" fill="#00BAC9" stroke="#007C87" stroke-width="1.4"/>
        <!-- Central bellows -->
        <rect x="3" y="31.8" width="16" height="5.6" rx="1" fill="#334155"/>
        <line x1="3" y1="33.6" x2="19" y2="33.6" stroke="#64748B" stroke-width="0.9"/>
        <line x1="3" y1="35.6" x2="19" y2="35.6" stroke="#64748B" stroke-width="0.9"/>
        <!-- Front section -->
        <rect x="1.6" y="2" width="18.8" height="30.6" rx="5" fill="#00BAC9" stroke="#007C87" stroke-width="1.4"/>
        <!-- Bright turquoise accent side trim -->
        <rect x="2.6" y="10" width="1.7" height="20" rx="0.7" fill="#67F0FA"/>
        <rect x="17.7" y="10" width="1.7" height="20" rx="0.7" fill="#67F0FA"/>
        <rect x="2.6" y="38.5" width="1.7" height="20" rx="0.7" fill="#67F0FA"/>
        <rect x="17.7" y="38.5" width="1.7" height="20" rx="0.7" fill="#67F0FA"/>
        <!-- Light turquoise roof decks -->
        <rect x="5.2" y="10.5" width="11.6" height="19.5" rx="2" fill="#ECFEFF"/>
        <rect x="5.2" y="39" width="11.6" height="19" rx="2" fill="#ECFEFF"/>
        <!-- Tapered front windshield -->
        <path d="M4.2 9.5 C4.2 4.8, 6.4 3.5, 11 3.5 C15.6 3.5, 17.8 4.8, 17.8 9.5 Z" fill="#0F172A"/>
        <!-- Rear cab window -->
        <path d="M4.8 60 C4.8 63.4, 6.5 64.5, 11 64.5 C15.5 64.5, 17.2 63.4, 17.2 60 Z" fill="#1E293B"/>
        <!-- Headlights -->
        <circle cx="6.2" cy="3.2" r="1.3" fill="#FEF9C3"/>
        <circle cx="15.8" cy="3.2" r="1.3" fill="#FEF9C3"/>
        <!-- Diamond Pantograph on roof -->
        <polygon points="11,13 15.8,19.5 11,26 6.2,19.5" fill="none" stroke="#1E293B" stroke-width="1.5" stroke-linejoin="round"/>
        <line x1="5" y1="19.5" x2="17" y2="19.5" stroke="#007C87" stroke-width="1.9" stroke-linecap="round"/>
        <circle cx="11" cy="19.5" r="1.4" fill="#0F172A"/>
        <!-- Rear roof equipment -->
        <rect x="7" y="44" width="8" height="9" rx="1.4" fill="#CBD5E1" stroke="#64748B" stroke-width="0.8"/>
      </svg>`;
    }

    case 3: {
      // Compact White-Gray Minibus Mercedes Sprinter (7.0 m x 2.0 m -> body 28 x 15.6)
      const w = Math.round(20 * scale);
      const h = Math.round(32 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 20 32">
        <!-- Side mirrors -->
        <rect x="0.4" y="6.8" width="2" height="3" rx="0.8" fill="#1E293B"/>
        <rect x="17.6" y="6.8" width="2" height="3" rx="0.8" fill="#1E293B"/>
        <!-- Compact white-gray van body (28 x 15.6) -->
        <path d="M2.2 8.5 C2.2 3.8, 5 2, 10 2 C15 2, 17.8 3.8, 17.8 8.5 L17.8 27 C17.8 29, 16.2 30, 14.2 30 L5.8 30 C3.8 30, 2.2 29, 2.2 27 Z" fill="#E5E7EB" stroke="#94A3B8" stroke-width="1.4"/>
        <!-- Clean silver-gray side trim -->
        <rect x="3" y="10.5" width="1.7" height="16.5" rx="0.8" fill="#94A3B8"/>
        <rect x="15.3" y="10.5" width="1.7" height="16.5" rx="0.8" fill="#94A3B8"/>
        <!-- Short hood & windshield -->
        <path d="M4.6 10.5 C4.6 6.8, 6.4 5.6, 10 5.6 C13.6 5.6, 15.4 6.8, 15.4 10.5 Z" fill="#1E293B"/>
        <!-- Subtle silver-gray roof unit -->
        <rect x="6.5" y="12.5" width="7" height="3.2" rx="1.2" fill="#CBD5E1" stroke="#64748B" stroke-width="0.7"/>
        <!-- Roof hatch -->
        <rect x="6.8" y="18.2" width="6.4" height="6" rx="1.2" fill="#F1F5F9" stroke="#94A3B8" stroke-width="0.8"/>
        <!-- Headlights & taillights -->
        <ellipse cx="6" cy="3.6" rx="1.5" ry="0.9" fill="#FEF08A"/>
        <ellipse cx="14" cy="3.6" rx="1.5" ry="0.9" fill="#FEF08A"/>
        <rect x="4.5" y="28.3" width="3.2" height="1.3" rx="0.5" fill="#EF4444"/>
        <rect x="12.3" y="28.3" width="3.2" height="1.3" rx="0.5" fill="#EF4444"/>
      </svg>`;
    }

    case 5: {
      // Belarus Railway train badge
      const size = Math.round(28 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 26 26">
        <rect x="2" y="2" width="22" height="22" rx="6" fill="#B9382C"/>
        <rect x="7" y="5.5" width="12" height="11.5" rx="2.5" fill="none" stroke="#FFFFFF" stroke-width="1.8"/>
        <rect x="9" y="7.8" width="8" height="4.2" rx="0.8" fill="none" stroke="#FFFFFF" stroke-width="1.5"/>
        <circle cx="10.2" cy="14.4" r="1" fill="#FFFFFF"/>
        <circle cx="15.8" cy="14.4" r="1" fill="#FFFFFF"/>
        <path d="M9.5 17L7.5 19.5M16.5 17L18.5 19.5M7.8 19.5H18.2" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>
      </svg>`;
    }

    default: {
      // Red Metro emblem (no white border per trackBus design system)
      const size = Math.round(28 * scale);
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 26 26">
        <circle cx="13" cy="13" r="11" fill="${metroColor}"/>
        <path d="M7.5 18.5 V8.5 L13 14.5 L18.5 8.5 V18.5" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    }
  }
}

/**
 * Bold, legible monochrome vehicle type pictogram centered inside classic map icon.
 */
export function getVehicleMiniGlyph(type: TransportType): string {
  switch (normalizeTransportType(type)) {
    case 0:
      // Bus front silhouette
      return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
        <rect x="4" y="3.5" width="12" height="11.5" rx="2.2" fill="currentColor"/>
        <rect x="5.8" y="5.5" width="8.4" height="4.4" rx="0.9" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="6.8" cy="12.5" r="1.1" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="13.2" cy="12.5" r="1.1" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <rect x="5.5" y="15" width="2.2" height="2" rx="0.6" fill="currentColor"/>
        <rect x="12.3" y="15" width="2.2" height="2" rx="0.6" fill="currentColor"/>
      </svg>`;
    case 1:
      // Trolleybus with twin overhead poles
      return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
        <path d="M6.2 2L8.4 5M13.8 2L11.6 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        <rect x="4" y="4.8" width="12" height="10.4" rx="2.2" fill="currentColor"/>
        <rect x="5.8" y="6.6" width="8.4" height="4.2" rx="0.9" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="6.8" cy="13" r="1" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="13.2" cy="13" r="1" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <rect x="5.5" y="15.2" width="2.2" height="1.8" rx="0.6" fill="currentColor"/>
        <rect x="12.3" y="15.2" width="2.2" height="1.8" rx="0.6" fill="currentColor"/>
      </svg>`;
    case 2:
      // Tram with roof pantograph and rails
      return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
        <path d="M6.5 2.4H13.5M10 2.4V5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        <rect x="4.5" y="4.8" width="11" height="10.2" rx="2.2" fill="currentColor"/>
        <rect x="6.2" y="6.6" width="7.6" height="4.2" rx="0.9" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="10" cy="12.8" r="1.1" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <path d="M6.8 15.5L5.2 17.8M13.2 15.5L14.8 17.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
      </svg>`;
    case 3:
      // Compact minibus side/van silhouette
      return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
        <path d="M3 7.2C3 5.8 4 5 5.4 5H12.2L16.8 8.8V14H3V7.2Z" fill="currentColor"/>
        <path d="M11.2 6.6H12L14.8 9H11.2V6.6Z" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <rect x="4.8" y="6.6" width="4.8" height="2.4" rx="0.5" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="6.4" cy="14.8" r="1.8" fill="currentColor"/>
        <circle cx="13.6" cy="14.8" r="1.8" fill="currentColor"/>
      </svg>`;
    case 5:
      // Belarus Railway electric train front silhouette
      return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true">
        <rect x="4.2" y="2.8" width="11.6" height="11.6" rx="2.4" fill="currentColor"/>
        <rect x="6" y="4.9" width="8" height="4.2" rx="0.8" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="7.4" cy="11.8" r="1" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <circle cx="12.6" cy="11.8" r="1" fill="var(--pill-cutout, #171715)" opacity="0.68"/>
        <path d="M7.2 14.8L5.4 17.2M12.8 14.8L14.6 17.2M5.2 17.2H14.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
      </svg>`;
    default:
      return `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15.5V4.5L10 11L16 4.5V15.5"/></svg>`;
  }
}

/**
 * Symmetric circular classic marker (circle centered at 20,20) with north-pointing direction nose.
 * Uses the single canonical transport color palette.
 */
export function getClassicDropSvg(type: TransportType): string {
  const t = normalizeTransportType(type);
  const meta = TRANSPORT_META[t];
  const color = meta.minskColor;
  const stroke = t === 3 ? '#94A3B8' : '#FFFFFF';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
    <!-- North direction pointer -->
    <path d="M20 1.5 L26.5 11.5 L13.5 11.5 Z" fill="${color}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round"/>
    <!-- Centered body circle -->
    <circle cx="20" cy="20" r="12.5" fill="${color}" stroke="${stroke}" stroke-width="2.2"/>
    <!-- Mask inner border seam where pointer meets circle -->
    <path d="M15.2 10.2 L20 3.2 L24.8 10.2 Z" fill="${color}"/>
  </svg>`;
}

/**
 * Builds the inner DOM HTML for a MapLibre vehicle marker element.
 * Uses the unified canonical palette across both Models and Icons modes.
 */
export function renderVehicleMarkerHtml(params: {
  type: TransportType;
  number: string;
  bearing: number;
  mode: VehicleIconMode;
  isFavorite: boolean;
  isSelected: boolean;
}): string {
  const { number, bearing, mode, isFavorite, isSelected } = params;
  const type = normalizeTransportType(params.type);
  const meta = TRANSPORT_META[type];
  const cutout =
    type === 0
      ? '#FFF59D'
      : type === 1
      ? '#CEF7D9'
      : type === 2
      ? '#0E4B52'
      : type === 3
      ? '#E5E7EB'
      : '#0F172A';
  const badgeBorder = type === 3 ? '#94A3B8' : '#FFFFFF';
  const starHtml = isFavorite
    ? `<svg class="vm-star" width="9" height="9" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M5 2.5C5 1.95 5.45 1.5 6 1.5H14C14.55 1.5 15 1.95 15 2.5V18L10 14.7L5 18V2.5Z"/></svg>`
    : '';

  if (mode === 'classic') {
    return `
      <div class="vm-root vm-classic ${isFavorite ? 'is-fav' : ''} ${isSelected ? 'is-selected' : ''}">
        <span class="vm-tether" style="--badge-bg: ${meta.minskColor}" aria-hidden="true"></span>
        <div class="vm-rotator" style="transform: rotate(${bearing}deg)">
          ${getClassicDropSvg(type)}
        </div>
        <div class="vm-classic-core" style="color: ${meta.inkOnColor}; --pill-cutout: ${cutout}">
          <span class="vm-glyph">${getVehicleMiniGlyph(type)}</span>
        </div>
        <div class="vm-badge" style="--badge-bg: ${meta.minskColor}; --badge-ink: ${meta.inkOnColor}; --badge-border: ${badgeBorder}">
          ${starHtml}<span>${escapeHtml(number)}</span>
        </div>
      </div>
    `;
  }

  // Realistic top-down model mode
  return `
    <div class="vm-root vm-figure ${isFavorite ? 'is-fav' : ''} ${isSelected ? 'is-selected' : ''}">
      <span class="vm-tether" style="--badge-bg: ${meta.minskColor}" aria-hidden="true"></span>
      <div class="vm-rotator" style="transform: rotate(${bearing}deg)">
        ${getVehicleFigureSvg(type, isSelected ? 1.06 : 0.92)}
      </div>
      <div class="vm-badge vm-badge-figure" style="--badge-bg: ${meta.minskColor}; --badge-ink: ${meta.inkOnColor}; --badge-border: ${badgeBorder}">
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
