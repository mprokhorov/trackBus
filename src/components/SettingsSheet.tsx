import { useRef, useState, type CSSProperties } from 'react';
import {
  IconBack,
  IconCheck,
  IconClose,
  IconDownload,
  IconMap,
  IconMonitor,
  IconMoon,
  IconSatellite,
  IconSun,
  IconUpload,
} from './Icons';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
import type {
  AppSettings,
  FavoriteRoute,
  FavoriteStop,
  ThemeMode,
  TransportType,
} from '../types/transport';
import { ALL_TRANSPORT_TYPES, TRANSPORT_META } from '../types/transport';
import { BELARUS_SETTLEMENTS } from '../data/settlements';
import { createBackupJson, parseBackupJson } from '../utils/storage';
import {
  getClassicDropSvg,
  getVehicleFigureSvg,
  getVehicleMiniGlyph,
} from '../utils/vehicleSvg';

interface SettingsSheetProps {
  settings: AppSettings;
  favoriteStops: FavoriteStop[];
  favoriteRoutes: FavoriteRoute[];
  closing?: boolean;
  expandSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  onBack?: () => void;
  onChangeSettings: (next: AppSettings) => void;
  onImportBackup: (
    stops: FavoriteStop[],
    routes: FavoriteRoute[],
    settings: AppSettings
  ) => void;
  onJumpToSettlement: (lng: number, lat: number, zoom: number) => void;
  onClose: () => void;
}

function NativeSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <span className={`native-switch ${checked ? 'is-on' : ''}`}>
      <input
        type="checkbox"
        role="switch"
        aria-label={ariaLabel}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="native-switch-track">
        <span className="native-switch-thumb" />
      </span>
    </span>
  );
}

export function SettingsSheet({
  settings,
  favoriteStops,
  favoriteRoutes,
  closing = false,
  expandSignal,
  navMode = 'open',
  canGoBack = false,
  onBack,
  onChangeSettings,
  onImportBackup,
  onJumpToSettlement,
  onClose,
}: SettingsSheetProps) {
  const [regionQuery, setRegionQuery] = useState('');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { sheetRef, isCollapsed, sheetStyle, dragBind } = useSheetDragClose(
    onClose,
    expandSignal,
    closing
  );

  const toggleType = (type: TransportType) => {
    const exists = settings.enabledTypes.includes(type);
    if (exists && settings.enabledTypes.length <= 1) return; // keep at least 1 active
    const next = exists
      ? settings.enabledTypes.filter((t) => t !== type)
      : [...settings.enabledTypes, type].sort();
    onChangeSettings({ ...settings, enabledTypes: next });
  };

  const toggleSettlement = (id: string) => {
    const exists = settings.selectedSettlementIds.includes(id);
    if (exists && settings.selectedSettlementIds.length <= 1) return; // keep at least 1 active
    const next = exists
      ? settings.selectedSettlementIds.filter((x) => x !== id)
      : [...settings.selectedSettlementIds, id];
    onChangeSettings({ ...settings, selectedSettlementIds: next });
  };

  const handleExport = () => {
    const json = createBackupJson(favoriteStops, favoriteRoutes, settings);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trackbus-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice('Резервная копия сохранена');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupJson(text);
      if (!parsed) {
        setBackupNotice('Файл повреждён или неверного формата');
        return;
      }
      onImportBackup(parsed.favoriteStops, parsed.favoriteRoutes, parsed.settings);
      setBackupNotice(
        `Импортировано: остановок — ${parsed.favoriteStops.length}, маршрутов — ${parsed.favoriteRoutes.length}`
      );
    } catch {
      setBackupNotice('Не удалось прочитать файл');
    } finally {
      e.target.value = '';
    }
  };

  const filteredSettlements = BELARUS_SETTLEMENTS.filter((s) => {
    const q = regionQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.name.toLowerCase().includes(q) ||
      s.subtitle.toLowerCase().includes(q) ||
      s.region.toLowerCase().includes(q)
    );
  });

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: React.ReactNode }> = [
    { id: 'system', label: 'Системная', icon: <IconMonitor size={14} /> },
    { id: 'light', label: 'Светлая', icon: <IconSun size={14} /> },
    { id: 'dark', label: 'Тёмная', icon: <IconMoon size={14} /> },
  ];
  const themeIndex = Math.max(0, themeOptions.findIndex((o) => o.id === settings.themeMode));
  const mapBaseIndex = settings.mapBaseMode === 'satellite' ? 1 : 0;
  const satProviderIndex = settings.satelliteProvider === 'google' ? 1 : 0;
  const navClass =
    navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet sheet-tall ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      }`}
      style={sheetStyle}
      aria-label="Настройки"
    >
      <div className="sheet-drag-zone" {...dragBind}>
        <div className="sheet-handle" />

        <header className="sheet-header">
          {canGoBack && onBack && (
            <button
              type="button"
              className="icon-action-btn sheet-back-btn"
              onClick={onBack}
              aria-label="Назад"
              title="Назад"
            >
              <IconBack size={18} />
            </button>
          )}
          <div className="sheet-title-block">
            <h2 className="sheet-title">Настройки</h2>
          </div>
          <button
            type="button"
            className="icon-action-btn"
            onClick={onClose}
            aria-label="Закрыть настройки"
          >
            <IconClose size={18} />
          </button>
        </header>
      </div>

      <AnimatedSheetBody
        className="settings-body"
        minHeight={300}
        preserveHeight={navMode !== 'open'}
      >
        {/* 1. Theme */}
        <div className="settings-card">
          <div className="settings-card-title">Тема оформления</div>
          <div
            className="segmented-three has-indicator"
            style={{ '--seg-count': 3, '--seg-index': themeIndex } as CSSProperties}
          >
            <span className="seg-indicator" aria-hidden="true" />
            {themeOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`seg-btn ${settings.themeMode === opt.id ? 'is-active' : ''}`}
                onClick={() => onChangeSettings({ ...settings, themeMode: opt.id })}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 2. Map Style, Summer Satellite & Clean Vector Labels */}
        <div className="settings-card">
          <div className="settings-card-title">Карта и подписи</div>

          <div
            className="segmented-two has-indicator"
            style={{ '--seg-count': 2, '--seg-index': mapBaseIndex } as CSSProperties}
          >
            <span className="seg-indicator" aria-hidden="true" />
            <button
              type="button"
              className={`seg-btn ${settings.mapBaseMode === 'scheme' ? 'is-active' : ''}`}
              onClick={() => onChangeSettings({ ...settings, mapBaseMode: 'scheme' })}
            >
              <IconMap size={16} />
              <span>Схема</span>
            </button>
            <button
              type="button"
              className={`seg-btn ${settings.mapBaseMode === 'satellite' ? 'is-active' : ''}`}
              onClick={() =>
                onChangeSettings({ ...settings, mapBaseMode: 'satellite' })
              }
            >
              <IconSatellite size={16} />
              <span>Спутник</span>
            </button>
          </div>

          <div className="sat-sub-options">
            <div
              className={`collapsible-section ${
                settings.mapBaseMode === 'satellite' ? 'is-open' : ''
              }`}
            >
              <div className="collapsible-inner">
                <div className="sat-provider-block">
                  <div className="sub-label">Источник спутниковых снимков:</div>
                  <div
                    className="segmented-two has-indicator"
                    style={{ '--seg-count': 2, '--seg-index': satProviderIndex } as CSSProperties}
                  >
                    <span className="seg-indicator" aria-hidden="true" />
                    <button
                      type="button"
                      className={`seg-btn ${
                        settings.satelliteProvider === 'esri' ? 'is-active' : ''
                      }`}
                      onClick={() =>
                        onChangeSettings({
                          ...settings,
                          satelliteProvider: 'esri',
                          mapBaseMode: 'satellite',
                        })
                      }
                    >
                      Esri (летняя)
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${
                        settings.satelliteProvider === 'google' ? 'is-active' : ''
                      }`}
                      onClick={() =>
                        onChangeSettings({
                          ...settings,
                          satelliteProvider: 'google',
                          mapBaseMode: 'satellite',
                        })
                      }
                    >
                      Google (чистый)
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <label className="switch-row">
              <span>Названия улиц на карте</span>
              <NativeSwitch
                checked={settings.showStreetNames}
                ariaLabel="Названия улиц на карте"
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    showStreetNames: checked,
                  })
                }
              />
            </label>

            <label className="switch-row">
              <span>Номера домов</span>
              <NativeSwitch
                checked={settings.showHouseNumbers}
                ariaLabel="Номера домов"
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    showHouseNumbers: checked,
                  })
                }
              />
            </label>
          </div>
        </div>

        {/* 3. Vehicle Marker Style (Figures vs Classic) */}
        <div className="settings-card">
          <div className="settings-card-title">Отображение транспорта на карте</div>
          <div className="mode-toggle-grid">
            <button
              type="button"
              className={`mode-card ${settings.vehicleIconMode === 'figures' ? 'is-active' : ''}`}
              onClick={() =>
                onChangeSettings({ ...settings, vehicleIconMode: 'figures' })
              }
            >
              <div className="mode-preview-row">
                {([0, 1, 2, 3] as TransportType[]).map((t) => (
                  <span
                    key={t}
                    className="mode-preview-figure"
                    dangerouslySetInnerHTML={{ __html: getVehicleFigureSvg(t, 0.56) }}
                  />
                ))}
              </div>
              <div className="mode-card-label">Фигурки</div>
            </button>

            <button
              type="button"
              className={`mode-card ${settings.vehicleIconMode === 'classic' ? 'is-active' : ''}`}
              onClick={() =>
                onChangeSettings({ ...settings, vehicleIconMode: 'classic' })
              }
            >
              <div className="mode-preview-row">
                {([0, 1, 2, 3] as TransportType[]).map((t) => (
                  <span key={t} className="mode-preview-classic">
                    <span
                      className="mode-preview-classic-svg"
                      dangerouslySetInnerHTML={{ __html: getClassicDropSvg(t) }}
                    />
                    <span
                      className="mode-preview-glyph"
                      dangerouslySetInnerHTML={{ __html: getVehicleMiniGlyph(t) }}
                    />
                  </span>
                ))}
              </div>
              <div className="mode-card-label">Классические иконки</div>
            </button>
          </div>

          <label className="switch-row" style={{ marginTop: 10 }}>
            <div>
              <div>Плавный прогноз движения ТС</div>
              <div className="mode-card-desc">
                Оценивает текущее положение по маршруту с запасом, не опережая остановки
              </div>
            </div>
            <NativeSwitch
              checked={settings.motionPrediction}
              ariaLabel="Плавный прогноз движения ТС"
              onChange={(checked) =>
                onChangeSettings({
                  ...settings,
                  motionPrediction: checked,
                })
              }
            />
          </label>
        </div>

        {/* 3b. Special Vehicle Badges (all off by default for clean minimalism) */}
        <div className="settings-card">
          <div className="settings-card-title">Особые отметки ТС</div>

          <label className="switch-row">
            <span>Низкопольный транспорт</span>
            <NativeSwitch
              checked={settings.showLowFloorBadge}
              ariaLabel="Низкопольный транспорт"
              onChange={(checked) =>
                onChangeSettings({
                  ...settings,
                  showLowFloorBadge: checked,
                })
              }
            />
          </label>

          <label className="switch-row">
            <span>Безналичная оплата / Оплати</span>
            <NativeSwitch
              checked={settings.showPaymentBadge}
              ariaLabel="Безналичная оплата"
              onChange={(checked) =>
                onChangeSettings({
                  ...settings,
                  showPaymentBadge: checked,
                })
              }
            />
          </label>

          <label className="switch-row">
            <span>Возраст GPS-сигнала</span>
            <NativeSwitch
              checked={settings.showGpsAgeBadge}
              ariaLabel="Возраст GPS-сигнала"
              onChange={(checked) =>
                onChangeSettings({
                  ...settings,
                  showGpsAgeBadge: checked,
                })
              }
            />
          </label>
        </div>

        {/* 4. Transport Types Filter */}
        <div className="settings-card">
          <div className="settings-card-title">Виды транспорта на карте</div>
          <div className="type-toggle-list">
            {ALL_TRANSPORT_TYPES.map((t) => {
              const m = TRANSPORT_META[t];
              const active = settings.enabledTypes.includes(t);
              const isFigures = settings.vehicleIconMode === 'figures';
              const dotBg = isFigures ? m.minskColor : m.classicColor;
              const borderCol = isFigures
                ? t === 0
                  ? '#CA8A04'
                  : t === 3
                  ? '#D97706'
                  : m.minskColor
                : m.classicColor;
              const activeBg = isFigures
                ? t === 0
                  ? 'rgba(245, 196, 0, 0.2)'
                  : t === 3
                  ? 'rgba(245, 158, 11, 0.16)'
                  : `${m.minskColor}22`
                : `${m.classicColor}20`;

              return (
                <button
                  key={t}
                  type="button"
                  className={`type-pill-toggle ${active ? 'is-active' : ''}`}
                  style={
                    active
                      ? { borderColor: borderCol, backgroundColor: activeBg }
                      : undefined
                  }
                  onClick={() => toggleType(t)}
                >
                  <span
                    className={`type-color-dot ${isFigures && t === 3 ? 'is-marshrutka' : ''}`}
                    style={{
                      backgroundColor: dotBg,
                      borderColor: isFigures && t === 3 ? '#D97706' : borderCol,
                    }}
                  />
                  <span>{m.label}</span>
                  {active && <IconCheck size={13} />}
                </button>
              );
            })}
          </div>
        </div>

        {/* 5. Settlements / Regions */}
        <div className="settings-card">
          <div className="settings-card-title">
            Мои населённые пункты ({settings.selectedSettlementIds.length})
          </div>
          <p className="settings-card-hint">
            Поиск, каталог маршрутов и загрузка карты работают только по выбранным
            регионам, без лишней нагрузки.
          </p>

          <input
            type="search"
            className="region-search-input"
            placeholder="Найти город или район (например, Боровляны, Гродно)..."
            value={regionQuery}
            onChange={(e) => setRegionQuery(e.target.value)}
          />

          <div className="settlement-list">
            {filteredSettlements.map((s) => {
              const checked = settings.selectedSettlementIds.includes(s.id);
              return (
                <div key={s.id} className={`settlement-row ${checked ? 'is-checked' : ''}`}>
                  <button
                    type="button"
                    className="settlement-toggle"
                    onClick={() => toggleSettlement(s.id)}
                  >
                    <span className={`check-box ${checked ? 'is-checked' : ''}`}>
                      {checked && <IconCheck size={12} />}
                    </span>
                    <div className="settlement-text">
                      <div className="settlement-name">{s.name}</div>
                      <div className="settlement-sub">{s.subtitle}</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="jump-btn"
                    onClick={() => {
                      onJumpToSettlement(s.center[0], s.center[1], s.defaultZoom);
                      onClose();
                    }}
                    title="Перейти на карту"
                  >
                    На карту
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* 6. Backup / Restore */}
        <div className="settings-card">
          <div className="settings-card-title">Резервная копия избранного</div>
          <div className="backup-btn-row">
            <button type="button" className="outline-btn" onClick={handleExport}>
              <IconDownload size={15} />
              <span>Экспорт JSON</span>
            </button>
            <button
              type="button"
              className="outline-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <IconUpload size={15} />
              <span>Импорт JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              hidden
              onChange={handleImportFile}
            />
          </div>
          {backupNotice && <div className="backup-notice panel-fade">{backupNotice}</div>}
        </div>
      </AnimatedSheetBody>
    </section>
  );
}
