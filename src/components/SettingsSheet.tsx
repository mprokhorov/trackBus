import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  IconBack,
  IconCheck,
  IconClose,
  IconMap,
  IconMonitor,
  IconMoon,
  IconSatellite,
  IconSun,
} from './Icons';
import { AnimatedSheetBody, useSheetDragClose, type SheetNavMode } from './SheetMotion';
import { InAppScrollY } from './InAppScroll';
import type {
  AppSettings,
  BrainStatusResponse,
  ThemeMode,
  TransportType,
} from '../types/transport';
import { ALL_TRANSPORT_TYPES, TRANSPORT_META } from '../types/transport';
import { getRoutePillStyle } from '../data/minskMetro';
import {
  SETTLEMENTS_UPDATED_EVENT,
  getAllSettlements,
} from '../data/settlements';
import {
  getClassicDropSvg,
  getVehicleFigureSvg,
  getVehicleMiniGlyph,
} from '../utils/vehicleSvg';
import { triggerHaptic } from '../utils/haptics';
import { getLastScheduleSyncAt } from '../utils/storage';
import { getBrainStatus, runUpstreamHealthProbe } from '../api/transportApi';
import {
  SYS_ALERTS_EVENT,
  clearSystemAlerts,
  getEndpointHealthList,
  getSystemAlerts,
  type EndpointHealth,
  type SystemAlert,
} from '../utils/upstreamMonitor';

interface SettingsSheetProps {
  settings: AppSettings;
  closing?: boolean;
  expandSignal?: number;
  mapInteractSignal?: number;
  navMode?: SheetNavMode;
  canGoBack?: boolean;
  onBack?: () => void;
  onChangeSettings: (next: AppSettings) => void;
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
        onChange={(e) => {
          triggerHaptic('light');
          onChange(e.target.checked);
        }}
      />
      <span className="native-switch-track">
        <span className="native-switch-thumb" />
      </span>
    </span>
  );
}

export function SettingsSheet({
  settings,
  closing = false,
  expandSignal,
  mapInteractSignal,
  navMode = 'open',
  canGoBack = false,
  onBack,
  onChangeSettings,
  onJumpToSettlement,
  onClose,
}: SettingsSheetProps) {
  const [regionQuery, setRegionQuery] = useState('');
  const [lastScheduleSyncAt, setLastScheduleSyncAt] = useState<number | null>(() =>
    getLastScheduleSyncAt()
  );
  const [showSysAlerts, setShowSysAlerts] = useState(false);
  const [sysAlerts, setSysAlerts] = useState<SystemAlert[]>(() => getSystemAlerts());
  const [endpointHealth, setEndpointHealth] = useState<EndpointHealth[]>(() =>
    getEndpointHealthList()
  );
  const [probing, setProbing] = useState(false);
  const [brainStatus, setBrainStatus] = useState<BrainStatusResponse | null>(null);
  const [brainLoading, setBrainLoading] = useState(false);
  const secretTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const sysAlertsCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => setLastScheduleSyncAt(getLastScheduleSyncAt());
    window.addEventListener('tby-schedule-sync', sync);
    return () => window.removeEventListener('tby-schedule-sync', sync);
  }, []);

  useEffect(() => {
    const syncAlerts = () => {
      setSysAlerts([...getSystemAlerts()]);
      setEndpointHealth(getEndpointHealthList());
    };
    window.addEventListener(SYS_ALERTS_EVENT, syncAlerts);
    return () => window.removeEventListener(SYS_ALERTS_EVENT, syncAlerts);
  }, []);

  useEffect(() => {
    if (!showSysAlerts) return;
    const ctrl = new AbortController();
    setBrainLoading(true);
    void getBrainStatus(ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setBrainStatus(res);
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) {
          setBrainLoading(false);
        }
      });
    return () => ctrl.abort();
  }, [showSysAlerts]);

  const handleTitleSecretTap = () => {
    const now = Date.now();
    const prev = secretTapRef.current;
    const count = now - prev.lastAt < 2500 ? prev.count + 1 : 1;
    secretTapRef.current = { count, lastAt: now };
    if (count >= 3 && count < 5) {
      triggerHaptic('selection');
    }
    if (count >= 5) {
      secretTapRef.current = { count: 0, lastAt: 0 };
      triggerHaptic('medium');
      setShowSysAlerts((wasOpen) => {
        const next = !wasOpen;
        if (next) {
          requestAnimationFrame(() => {
            sysAlertsCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        }
        return next;
      });
    }
  };

  const handleRunProbe = async () => {
    if (probing) return;
    triggerHaptic('selection');
    setProbing(true);
    setBrainLoading(true);
    try {
      const [, nextBrain] = await Promise.all([
        runUpstreamHealthProbe(),
        getBrainStatus(),
      ]);
      setBrainStatus(nextBrain);
    } finally {
      setSysAlerts([...getSystemAlerts()]);
      setEndpointHealth(getEndpointHealthList());
      setBrainLoading(false);
      setProbing(false);
    }
  };

  const { sheetRef, detent, isCollapsed, isExpanded, expand, sheetStyle, dragBind } =
    useSheetDragClose(onClose, expandSignal, closing, {
      initialDetent: 'full',
      mapInteractSignal,
    });

  const toggleType = (type: TransportType) => {
    const exists = settings.enabledTypes.includes(type);
    if (exists && settings.enabledTypes.length <= 1) return; // keep at least 1 active
    triggerHaptic('selection');
    const next = exists
      ? settings.enabledTypes.filter((t) => t !== type)
      : [...settings.enabledTypes, type].sort();
    onChangeSettings({ ...settings, enabledTypes: next });
  };

  const toggleSettlement = (id: string) => {
    const exists = settings.selectedSettlementIds.includes(id);
    if (exists && settings.selectedSettlementIds.length <= 1) return; // keep at least 1 active
    triggerHaptic('selection');
    const next = exists
      ? settings.selectedSettlementIds.filter((x) => x !== id)
      : [...settings.selectedSettlementIds, id];
    onChangeSettings({ ...settings, selectedSettlementIds: next });
  };

  const [allSettlements, setAllSettlements] = useState(() => getAllSettlements());

  useEffect(() => {
    const syncPlaces = () => setAllSettlements(getAllSettlements());
    window.addEventListener(SETTLEMENTS_UPDATED_EVENT, syncPlaces);
    return () => window.removeEventListener(SETTLEMENTS_UPDATED_EVENT, syncPlaces);
  }, []);

  const filteredSettlements = (() => {
    const q = regionQuery.trim().toLowerCase();
    const list = allSettlements.filter((s) => {
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.subtitle.toLowerCase().includes(q) ||
        s.region.toLowerCase().includes(q)
      );
    });
    if (q) return list;
    const selectedSet = new Set(settings.selectedSettlementIds);
    const picked = list.filter((s) => selectedSet.has(s.id));
    const rest = list.filter((s) => !selectedSet.has(s.id));
    return picked.concat(rest);
  })();

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: React.ReactNode }> = [
    { id: 'system', label: 'Системная', icon: <IconMonitor size={14} /> },
    { id: 'light', label: 'Светлая', icon: <IconSun size={14} /> },
    { id: 'dark', label: 'Тёмная', icon: <IconMoon size={14} /> },
  ];
  const themeIndex = Math.max(0, themeOptions.findIndex((o) => o.id === settings.themeMode));
  const mapBaseIndex = settings.mapBaseMode === 'satellite' ? 1 : 0;
  const mapLabelsOn = settings.showStreetNames || settings.showHouseNumbers;
  const navClass =
    navMode === 'push' ? 'is-nav-push' : navMode === 'pop' ? 'is-nav-pop' : '';

  return (
    <section
      ref={sheetRef}
      className={`sheet sheet-tall ${navClass} ${closing ? 'is-closing' : ''} ${
        isCollapsed ? 'is-collapsed' : ''
      } ${isExpanded ? 'is-expanded' : ''}`}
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
              onClick={() => {
                triggerHaptic('light');
                onBack();
              }}
              aria-label="Назад"
              title="Назад"
            >
              <IconBack size={18} />
            </button>
          )}
          <div className="sheet-title-block">
            <h2 className="sheet-title" data-no-drag onClick={handleTitleSecretTap}>
              Настройки
            </h2>
          </div>
          <button
            type="button"
            className="icon-action-btn"
            onClick={() => {
              triggerHaptic('light');
              onClose();
            }}
            aria-label="Закрыть настройки"
          >
            <IconClose size={18} />
          </button>
        </header>
      </div>

      <AnimatedSheetBody className="settings-body" detent={detent}>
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

        {/* 2. Map Style & Combined Labels Toggle (Summer Esri HD satellite) */}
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
                onChangeSettings({
                  ...settings,
                  mapBaseMode: 'satellite',
                  satelliteProvider: 'esri',
                })
              }
            >
              <IconSatellite size={16} />
              <span>Спутник</span>
            </button>
          </div>

          <div className="sat-sub-options">
            <label className="switch-row">
              <span>Названия улиц и номера домов</span>
              <NativeSwitch
                checked={mapLabelsOn}
                ariaLabel="Названия улиц и номера домов"
                onChange={(checked) =>
                  onChangeSettings({
                    ...settings,
                    showStreetNames: checked,
                    showHouseNumbers: checked,
                  })
                }
              />
            </label>
          </div>
        </div>

        {/* 3. Vehicle Marker Style (Models vs Icons) */}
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
              <div className="mode-card-label">Модели</div>
            </button>

            <button
              type="button"
              className={`mode-card ${settings.vehicleIconMode === 'classic' ? 'is-active' : ''}`}
              onClick={() =>
                onChangeSettings({ ...settings, vehicleIconMode: 'classic' })
              }
            >
              <div className="mode-preview-row">
                {([0, 1, 2, 3] as TransportType[]).map((t) => {
                  const p = getRoutePillStyle(t, settings.vehicleIconMode);
                  return (
                    <span key={t} className="mode-preview-classic">
                      <span
                        className="mode-preview-classic-svg"
                        dangerouslySetInnerHTML={{ __html: getClassicDropSvg(t) }}
                      />
                      <span
                        className="mode-preview-glyph"
                        style={
                          {
                            color: p.color,
                            '--pill-cutout': p.cutoutColor,
                          } as CSSProperties
                        }
                        dangerouslySetInnerHTML={{ __html: getVehicleMiniGlyph(t) }}
                      />
                    </span>
                  );
                })}
              </div>
              <div className="mode-card-label">Иконки</div>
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
              const p = getRoutePillStyle(t, settings.vehicleIconMode);
              const active = settings.enabledTypes.includes(t);
              const isLastActive = active && settings.enabledTypes.length <= 1;
              const dotBg = p.backgroundColor;
              const borderCol =
                t === 0
                  ? '#D4B000'
                  : t === 1
                  ? '#3CA85C'
                  : t === 3
                  ? '#94A3B8'
                  : t === 4
                  ? 'var(--metro-chip-border, #393186)'
                  : p.backgroundColor;
              const activeBg =
                t === 0
                  ? 'rgba(255, 221, 0, 0.22)'
                  : t === 1
                  ? 'rgba(100, 220, 133, 0.24)'
                  : t === 3
                  ? 'rgba(148, 163, 184, 0.2)'
                  : t === 4
                  ? 'var(--metro-chip-bg, rgba(57, 49, 134, 0.16))'
                  : `${p.backgroundColor}24`;

              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={active}
                  title={isLastActive ? 'Должен остаться хотя бы один вид транспорта' : undefined}
                  className={`type-pill-toggle ${active ? 'is-active' : ''} ${
                    isLastActive ? 'is-last-active' : ''
                  } ${t === 4 ? 'is-metro-chip' : ''}`}
                  style={
                    active
                      ? { borderColor: borderCol, backgroundColor: activeBg }
                      : undefined
                  }
                  onClick={() => toggleType(t)}
                >
                  <span
                    className={`type-color-dot ${t === 3 ? 'is-marshrutka' : ''}`}
                    style={{
                      backgroundColor: dotBg,
                      borderColor: t === 3 ? '#94A3B8' : borderCol,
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

          <div className="region-search-wrap">
            <input
              type="search"
              className="region-search-input"
              aria-label="Поиск населённого пункта"
              placeholder="Найти город или район (например, Боровляны, Гродно)..."
              value={regionQuery}
              onFocus={expand}
              onChange={(e) => setRegionQuery(e.target.value)}
            />
            {regionQuery && (
              <button
                type="button"
                className="search-clear-btn region-clear-btn"
                onClick={() => {
                  triggerHaptic('light');
                  setRegionQuery('');
                }}
                aria-label="Очистить поиск региона"
              >
                <IconClose size={14} />
              </button>
            )}
          </div>

          <InAppScrollY scrollerClassName="settlement-list">
            {filteredSettlements.length === 0 && (
              <div className="empty-inline">Населённые пункты не найдены</div>
            )}
            {filteredSettlements.map((s) => {
              const checked = settings.selectedSettlementIds.includes(s.id);
              const isLastActive = checked && settings.selectedSettlementIds.length <= 1;
              return (
                <div
                  key={s.id}
                  className={`settlement-row ${checked ? 'is-checked' : ''} ${
                    isLastActive ? 'is-last-active' : ''
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={checked}
                    title={isLastActive ? 'Должен остаться хотя бы один регион' : undefined}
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
                      triggerHaptic('selection');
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
          </InAppScrollY>
        </div>

        {/* 6. Offline timetable cache status */}
        <div className="settings-card">
          <div className="settings-sync-row">
            <span className="settings-card-title" style={{ marginBottom: 0 }}>
              Обновление расписания
            </span>
            <span className="settings-sync-time mono-num">
              {lastScheduleSyncAt
                ? new Intl.DateTimeFormat('ru-RU', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  }).format(new Date(lastScheduleSyncAt))
                : 'Ещё не обновлялось'}
            </span>
          </div>
          <p className="settings-card-hint" style={{ marginTop: 6, marginBottom: 0 }}>
            Маршруты и расписания сохраняются на устройстве и показываются автоматически при
            слабом интернете.
          </p>
        </div>

        {/* Hidden developer diagnostics: unlocked by 5 taps on "Настройки" */}
        {showSysAlerts && (
          <div ref={sysAlertsCardRef} className="settings-card sys-alerts-card panel-fade">
            <div className="sys-alerts-head">
              <span className="settings-card-title" style={{ marginBottom: 0 }}>
                Системные оповещения
              </span>
              <div className="sys-alerts-actions">
                <button
                  type="button"
                  className="sys-alerts-btn"
                  disabled={probing}
                  onClick={() => void handleRunProbe()}
                >
                  {probing ? 'Проверка…' : 'Проверить'}
                </button>
                <button
                  type="button"
                  className="sys-alerts-btn is-subtle"
                  onClick={() => setShowSysAlerts(false)}
                >
                  Скрыть
                </button>
              </div>
            </div>

            {endpointHealth.length > 0 && (
              <div className="sys-health-grid">
                {endpointHealth.map((ep) => (
                  <div key={ep.method} className={`sys-health-chip is-${ep.state}`}>
                    <span className="sys-health-dot" aria-hidden="true" />
                    <span className="sys-health-name">{ep.label}</span>
                    <span className="sys-health-state mono-num">
                      {ep.state === 'ok'
                        ? ep.lastLatencyMs !== null
                          ? `${ep.lastLatencyMs} мс`
                          : 'ОК'
                        : ep.state === 'fallback'
                          ? 'резерв'
                          : ep.state === 'degraded'
                            ? 'формат'
                            : ep.lastStatus
                              ? `${ep.lastStatus}`
                              : 'сбой'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {sysAlerts.length === 0 ? (
              <p className="settings-card-hint" style={{ marginTop: 10, marginBottom: 0 }}>
                Сбоев и изменений API transport-by.app пока не зафиксировано.
              </p>
            ) : (
              <>
                <div className="sys-alerts-list">
                  {sysAlerts.map((alert) => {
                    const timeStr = new Intl.DateTimeFormat('ru-RU', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    }).format(new Date(alert.lastSeenAt));
                    return (
                      <div key={alert.id} className={`sys-alert-item is-${alert.severity}`}>
                        <div className="sys-alert-meta">
                          <span className={`sys-alert-badge is-${alert.severity}`}>
                            {alert.severity === 'error'
                              ? 'Сбой'
                              : alert.severity === 'warn'
                                ? 'Резерв'
                                : 'Восстановлено'}
                          </span>
                          <span className="sys-alert-time mono-num">
                            {timeStr}
                            {alert.count > 1 ? ` · ×${alert.count}` : ''}
                          </span>
                        </div>
                        <div className="sys-alert-title">{alert.title}</div>
                        <div className="sys-alert-detail">{alert.detail}</div>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="sys-alerts-clear-btn"
                  onClick={() => {
                    triggerHaptic('selection');
                    clearSystemAlerts();
                  }}
                >
                  Очистить журнал
                </button>
              </>
            )}

            <div className="brain-debug-section">
              <div className="sys-alerts-head">
                <span className="settings-card-title" style={{ marginBottom: 0 }}>
                  Предиктор Минска (Brain)
                </span>
                {brainLoading && (
                  <span className="sys-alert-time">обновление…</span>
                )}
              </div>

              {brainStatus ? (
                <div className="sys-health-grid">
                  {(() => {
                    const statusText = brainStatus.collector.paused
                      ? 'пауза'
                      : brainStatus.collector.mode === 'active'
                        ? 'активен'
                        : brainStatus.collector.mode;
                    const statusClass =
                      brainStatus.collector.consecutiveErrors > 3
                        ? 'is-down'
                        : brainStatus.collector.paused || brainStatus.collector.mode !== 'active'
                          ? 'is-fallback'
                          : 'is-ok';
                    const rssMb = Math.round(brainStatus.memory.rssBytes / (1024 * 1024));
                    return (
                      <>
                        <div className={`sys-health-chip ${statusClass}`}>
                          <span className="sys-health-dot" aria-hidden="true" />
                          <span className="sys-health-name">Статус</span>
                          <span className="sys-health-state">{statusText}</span>
                        </div>
                        <div className="sys-health-chip is-ok">
                          <span className="sys-health-name">Опросов</span>
                          <span className="sys-health-state mono-num">
                            {brainStatus.collector.pollsOk}
                            {brainStatus.collector.pollsFailed > 0
                              ? `/${brainStatus.collector.pollsFailed}`
                              : ''}
                          </span>
                        </div>
                        <div className="sys-health-chip is-ok">
                          <span className="sys-health-name">Машин</span>
                          <span className="sys-health-state mono-num">
                            {brainStatus.collector.lastVehicleCount}
                          </span>
                        </div>
                        <div className="sys-health-chip is-ok">
                          <span className="sys-health-name">Ячеек 25м</span>
                          <span className="sys-health-state mono-num">
                            {brainStatus.world.worldCells}
                          </span>
                        </div>
                        <div className="sys-health-chip is-ok">
                          <span className="sys-health-name">Остановок</span>
                          <span className="sys-health-state mono-num">
                            {brainStatus.world.worldStops}
                          </span>
                        </div>
                        <div className="sys-health-chip is-ok">
                          <span className="sys-health-name">Паспортов</span>
                          <span className="sys-health-state mono-num">
                            {brainStatus.world.vehiclePassports}
                          </span>
                        </div>
                        <div className="sys-health-chip is-ok">
                          <span className="sys-health-name">Живых зон</span>
                          <span className="sys-health-state mono-num">
                            {brainStatus.world.liveCorridorCells}
                          </span>
                        </div>
                        <div className="sys-health-chip is-ok">
                          <span className="sys-health-name">RAM</span>
                          <span className="sys-health-state mono-num">{rssMb} МБ</span>
                        </div>
                      </>
                    );
                  })()}
                </div>
              ) : (
                <p className="settings-card-hint" style={{ marginTop: 8, marginBottom: 0 }}>
                  {brainLoading
                    ? 'Загрузка статуса Brain…'
                    : 'Сервис Brain недоступен или ещё запускается.'}
                </p>
              )}

              <div className="brain-debug-toggles">
                <label className="switch-row">
                  <div>
                    <div>Серверный предиктор Brain</div>
                    <div className="mode-card-desc">
                      Использует живой трафик и историю остановок Минска с VPS
                    </div>
                  </div>
                  <NativeSwitch
                    checked={settings.brainPrediction}
                    ariaLabel="Серверный предиктор Brain"
                    onChange={(checked) =>
                      onChangeSettings({
                        ...settings,
                        brainPrediction: checked,
                      })
                    }
                  />
                </label>

                <label className="switch-row">
                  <div>
                    <div>Отладочный слой на карте</div>
                    <div className="mode-card-desc">
                      Показывает сырой GPS, векторы прогноза, заторы и светофоры
                    </div>
                  </div>
                  <NativeSwitch
                    checked={settings.debugBrainOverlay}
                    ariaLabel="Отладочный слой на карте"
                    onChange={(checked) =>
                      onChangeSettings({
                        ...settings,
                        debugBrainOverlay: checked,
                      })
                    }
                  />
                </label>
              </div>

              {settings.debugBrainOverlay && (
                <div className="brain-debug-legend" aria-label="Легенда отладочного слоя">
                  <span className="brain-legend-item">
                    <span className="brain-legend-dot is-vector" aria-hidden="true" />
                    Сырой GPS → прогноз
                  </span>
                  <span className="brain-legend-item">
                    <span className="brain-legend-dot is-slow" aria-hidden="true" />
                    Живой затор (&lt; 15 км/ч)
                  </span>
                  <span className="brain-legend-item">
                    <span className="brain-legend-dot is-light" aria-hidden="true" />
                    Светофор
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </AnimatedSheetBody>
    </section>
  );
}
