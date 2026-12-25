export type AlertSeverity = 'error' | 'warn' | 'info';
export type EndpointState = 'ok' | 'fallback' | 'degraded' | 'down';

export interface SystemAlert {
  id: string;
  key: string;
  severity: AlertSeverity;
  method: string;
  title: string;
  detail: string;
  firstSeenAt: number;
  lastSeenAt: number;
  count: number;
}

export interface EndpointHealth {
  method: string;
  label: string;
  state: EndpointState;
  lastStatus: number | null;
  lastCheckedAt: number;
  lastLatencyMs: number | null;
  note?: string;
}

const STORAGE_KEY = 'tby_sys_alerts_v1';
const MAX_ALERTS = 40;
export const SYS_ALERTS_EVENT = 'tby-sys-alerts';

const METHOD_LABELS: Record<string, string> = {
  GetRectangleVehicles: 'Транспорт на карте',
  GetRouteVehicles: 'ТС на маршруте',
  GetStops: 'Остановки на карте',
  GetRectangleRoutes: 'Маршруты в кадре',
  GetScoreboard: 'Табло прибытия',
  GetStopRouts: 'Маршруты остановки',
  GetSchedule: 'Расписание',
  GetRouteTrack: 'Линия маршрута',
  GetRouteStops: 'Остановки маршрута',
  GetStopInfo: 'Инфо об остановке',
  Search: 'Поиск',
  GetPlaces: 'Населённые пункты',
  GetRoutesByPlaces: 'Каталог маршрутов',
  GetStopsByPlaces: 'Справочник остановок',
  GetTripSchedule: 'Расписание рейса',
  GetScoreboardByRoute: 'Прогноз по маршруту',
  GetVehicleTripInfo: 'Прогноз по ТС',
};

function labelForMethod(method: string): string {
  return METHOD_LABELS[method] ?? method;
}

function loadAlerts(): SystemAlert[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_ALERTS) : [];
  } catch {
    return [];
  }
}

function saveAlerts(list: SystemAlert[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_ALERTS)));
  } catch {
    // ignore storage quota errors
  }
}

let alertsStore: SystemAlert[] = typeof window !== 'undefined' ? loadAlerts() : [];
const healthMap = new Map<string, EndpointHealth>();

function emitUpdate(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SYS_ALERTS_EVENT));
  }
}

function pushAlert(
  key: string,
  severity: AlertSeverity,
  method: string,
  title: string,
  detail: string
): void {
  const now = Date.now();
  const existingIdx = alertsStore.findIndex((a) => a.key === key);
  if (existingIdx >= 0) {
    const prev = alertsStore[existingIdx];
    const updated: SystemAlert = {
      ...prev,
      severity,
      title,
      detail,
      lastSeenAt: now,
      count: prev.count + 1,
    };
    alertsStore = [
      updated,
      ...alertsStore.slice(0, existingIdx),
      ...alertsStore.slice(existingIdx + 1),
    ];
  } else {
    const entry: SystemAlert = {
      id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
      key,
      severity,
      method,
      title,
      detail,
      firstSeenAt: now,
      lastSeenAt: now,
      count: 1,
    };
    alertsStore = [entry, ...alertsStore].slice(0, MAX_ALERTS);
  }
  saveAlerts(alertsStore);
  emitUpdate();
}

export function recordApiSuccess(method: string, latencyMs: number): void {
  const prev = healthMap.get(method);
  const wasBroken = prev && (prev.state === 'down' || prev.state === 'fallback');

  healthMap.set(method, {
    method,
    label: labelForMethod(method),
    state: 'ok',
    lastStatus: 200,
    lastCheckedAt: Date.now(),
    lastLatencyMs: Math.round(latencyMs),
  });

  if (wasBroken) {
    pushAlert(
      `${method}:recovered`,
      'info',
      method,
      `${labelForMethod(method)} (${method}) снова работает`,
      'Ответы от transport-by.app восстановились, работа вернулась в штатный режим.'
    );
  } else {
    emitUpdate();
  }
}

export function recordFallbackActivated(
  method: string,
  status: number | null,
  fallbackDesc: string
): void {
  const statusStr = status ? `HTTP ${status}` : 'обрыв соединения';
  healthMap.set(method, {
    method,
    label: labelForMethod(method),
    state: 'fallback',
    lastStatus: status,
    lastCheckedAt: Date.now(),
    lastLatencyMs: null,
    note: fallbackDesc,
  });

  pushAlert(
    `${method}:fallback:${status ?? 'net'}`,
    'warn',
    method,
    `${labelForMethod(method)} (${method}) не отвечает (${statusStr})`,
    fallbackDesc
  );
}

export function recordApiError(
  method: string,
  status: number | null,
  rawDetail?: string
): void {
  // Don't downgrade an endpoint already marked as cleanly running in fallback mode
  const prev = healthMap.get(method);
  const nextState: EndpointState = prev?.state === 'fallback' ? 'fallback' : 'down';

  healthMap.set(method, {
    method,
    label: labelForMethod(method),
    state: nextState,
    lastStatus: status,
    lastCheckedAt: Date.now(),
    lastLatencyMs: null,
    note: rawDetail,
  });

  let title: string;
  let detail: string;
  const label = labelForMethod(method);

  if (status === 404 || status === 405 || status === 410) {
    title = `Метод ${method} удалён или переименован (HTTP ${status})`;
    detail = `Раздел «${label}» сломался: сервер transport-by.app больше не принимает запросы по этому адресу. Вероятно, API изменился.`;
  } else if (status === 400 || status === 422) {
    title = `Изменился формат запроса к ${method} (HTTP ${status})`;
    detail = `Сервер отклонил параметры для «${label}». Возможно, на стороне transport-by.app изменились названия или типы полей запроса.${rawDetail ? ` Ответ: ${rawDetail.slice(0, 120)}` : ''}`;
  } else if (status === 401 || status === 403) {
    title = `Ограничен доступ к ${method} (HTTP ${status})`;
    detail = `Сервер transport-by.app заблокировал запросы для «${label}» (возможна новая защита, заголовки или авторизация).`;
  } else if (status === 502 || status === 503 || status === 504) {
    title = `transport-by.app не отвечает на ${method} (HTTP ${status})`;
    detail = `Прокси не смог получить ответ для «${label}» — upstream обрывает соединение или перегружен.`;
  } else if (status === 500) {
    title = `Внутренняя ошибка transport-by.app на ${method} (HTTP 500)`;
    detail = `Сервер вернул 500 для «${label}». Возможно, изменились обязательные параметры или сбой на стороне сервиса.`;
  } else {
    title = `Сбой сети при запросе ${method}`;
    detail = `Не удалось связаться с прокси для «${label}»${rawDetail ? ` (${rawDetail.slice(0, 100)})` : ''}.`;
  }

  pushAlert(`${method}:err:${status ?? 'net'}`, 'error', method, title, detail);
}

export function recordSchemaAnomaly(
  method: string,
  explanation: string,
  sample?: string
): void {
  healthMap.set(method, {
    method,
    label: labelForMethod(method),
    state: 'degraded',
    lastStatus: 200,
    lastCheckedAt: Date.now(),
    lastLatencyMs: null,
    note: explanation,
  });

  pushAlert(
    `${method}:schema:${explanation}`,
    'error',
    method,
    `Изменился формат ответа ${method}`,
    `${explanation}${sample ? ` Пример: ${sample.slice(0, 120)}` : ''}`
  );
}

export function getSystemAlerts(): SystemAlert[] {
  return alertsStore;
}

export function clearSystemAlerts(): void {
  alertsStore = [];
  saveAlerts([]);
  emitUpdate();
}

export function getEndpointHealthList(): EndpointHealth[] {
  const order = [
    'GetRectangleVehicles',
    'GetRouteVehicles',
    'GetStops',
    'GetRectangleRoutes',
    'GetScoreboard',
    'GetStopRouts',
    'GetSchedule',
    'GetRouteTrack',
  ];
  return Array.from(healthMap.values()).sort((a, b) => {
    const ia = order.indexOf(a.method);
    const ib = order.indexOf(b.method);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}
