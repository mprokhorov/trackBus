/**
 * Zero-overhead bridge between the shared React/Vite web app and the native iOS / Android shells.
 * When running as a PWA or in a regular browser, every helper cleanly falls back / no-ops.
 */

interface WebKitMessageHandler {
  postMessage: (body: unknown) => unknown;
}

interface NativeAndroidInterface {
  apiFetch: (
    reqId: number,
    url: string,
    method: string,
    headersJson: string,
    body: string
  ) => void;
  cancelFetch: (reqId: number) => void;
  haptic: (style: string) => void;
  setTheme: (theme: string) => void;
  setBackInterceptEnabled?: (enabled: boolean) => void;
  getSafeAreaInsets?: () => string;
}

interface NativeWindow extends Window {
  __TRACKBUS_IOS__?: boolean;
  TrackBusAndroid?: NativeAndroidInterface;
  __tbAndroidFetchDone?: (reqId: number, json: string) => void;
  __tbAndroidFetchFail?: (reqId: number, message: string) => void;
  __tbHandleBack?: () => boolean;
  webkit?: {
    messageHandlers?: {
      apiFetch?: WebKitMessageHandler;
      cancelApiFetch?: WebKitMessageHandler;
      haptic?: WebKitMessageHandler;
      theme?: WebKitMessageHandler;
    };
  };
}

export interface NativeFetchResponse {
  ok: boolean;
  status: number;
  text: string;
}

interface PendingFetch {
  resolve: (res: NativeFetchResponse) => void;
  reject: (err: Error) => void;
}

let iosNextReqId = 1;
let androidNextReqId = 1;
const pendingAndroidFetches = new Map<number, PendingFetch>();
let androidCallbacksInstalled = false;

function getNativeWindow(): NativeWindow | null {
  if (typeof window === 'undefined') return null;
  return window as NativeWindow;
}

function ensureAndroidFetchCallbacks(win: NativeWindow): void {
  if (androidCallbacksInstalled) return;
  androidCallbacksInstalled = true;

  win.__tbAndroidFetchDone = (reqId: number, json: string) => {
    const entry = pendingAndroidFetches.get(reqId);
    if (!entry) return;
    pendingAndroidFetches.delete(reqId);
    try {
      const parsed = JSON.parse(json) as Partial<NativeFetchResponse>;
      entry.resolve({
        ok: Boolean(parsed.ok),
        status: Number(parsed.status) || 0,
        text: typeof parsed.text === 'string' ? parsed.text : '',
      });
    } catch (err) {
      entry.reject(err instanceof Error ? err : new Error(String(err)));
    }
  };

  win.__tbAndroidFetchFail = (reqId: number, message: string) => {
    const entry = pendingAndroidFetches.get(reqId);
    if (!entry) return;
    pendingAndroidFetches.delete(reqId);
    entry.reject(new Error(message || 'Native Android fetch failed'));
  };
}

export function isNativeIosApp(): boolean {
  return Boolean(getNativeWindow()?.__TRACKBUS_IOS__);
}

export function isNativeAndroidApp(): boolean {
  return Boolean(getNativeWindow()?.TrackBusAndroid);
}

export function isNativeApp(): boolean {
  return isNativeIosApp() || isNativeAndroidApp();
}

/**
 * Proxies API requests through native HTTP/2 clients (Swift URLSession on iOS, OkHttp on Android)
 * eliminating browser CORS preflights and custom-scheme POST body quirks.
 * Returns null outside the native apps.
 */
export async function nativeApiFetch(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
): Promise<NativeFetchResponse | null> {
  const win = getNativeWindow();
  if (!win) return null;

  const iosHandler = win.webkit?.messageHandlers?.apiFetch;
  if (iosHandler) {
    if (init.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const reqId = iosNextReqId++;
    const reqPromise = Promise.resolve(
      iosHandler.postMessage({
        reqId,
        url,
        method: init.method || 'POST',
        headers: init.headers || {},
        body: init.body ?? '',
      })
    ) as Promise<NativeFetchResponse>;

    const signal = init.signal;
    if (!signal) {
      return reqPromise.catch((err) => {
        throw err instanceof Error ? err : new Error(String(err));
      });
    }

    return new Promise<NativeFetchResponse>((resolve, reject) => {
      const onAbort = () => {
        try {
          win.webkit?.messageHandlers?.cancelApiFetch?.postMessage(reqId);
        } catch {
          // ignore
        }
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      reqPromise.then(
        (res) => {
          signal.removeEventListener('abort', onAbort);
          resolve(res);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      );
    });
  }

  const android = win.TrackBusAndroid;
  if (!android?.apiFetch) return null;

  if (init.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  ensureAndroidFetchCallbacks(win);
  const reqId = androidNextReqId++;
  const signal = init.signal;

  return new Promise<NativeFetchResponse>((resolve, reject) => {
    const onAbort = () => {
      if (!pendingAndroidFetches.delete(reqId)) return;
      try {
        android.cancelFetch(reqId);
      } catch {
        // ignore
      }
      reject(new DOMException('Aborted', 'AbortError'));
    };

    pendingAndroidFetches.set(reqId, {
      resolve: (res) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(res);
      },
      reject: (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    });

    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      android.apiFetch(
        reqId,
        url,
        init.method || 'POST',
        JSON.stringify(init.headers || {}),
        init.body ?? ''
      );
    } catch (err) {
      signal?.removeEventListener('abort', onAbort);
      pendingAndroidFetches.delete(reqId);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * Triggers hardware tactile feedback in the native iOS (Taptic Engine) or Android app.
 * Returns true if handled natively.
 */
export function nativeHaptic(style: 'selection' | 'light' | 'medium'): boolean {
  const win = getNativeWindow();
  if (!win) return false;

  const iosHandler = win.webkit?.messageHandlers?.haptic;
  if (iosHandler) {
    try {
      iosHandler.postMessage(style);
      return true;
    } catch {
      return false;
    }
  }

  const android = win.TrackBusAndroid;
  if (android?.haptic) {
    try {
      android.haptic(style);
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Syncs native iOS/Android system bar & backdrop appearance with the app's resolved theme.
 */
export function syncNativeTheme(
  theme: 'light' | 'dark',
  mode: 'system' | 'light' | 'dark' = theme
): void {
  const win = getNativeWindow();
  if (!win) return;

  const payload = mode === 'system' ? `system:${theme}` : theme;

  const iosHandler = win.webkit?.messageHandlers?.theme;
  if (iosHandler) {
    try {
      iosHandler.postMessage(payload);
    } catch {
      // ignore
    }
  }

  const android = win.TrackBusAndroid;
  if (android?.setTheme) {
    try {
      android.setTheme(payload);
    } catch {
      // ignore
    }
  }
}

/**
 * Registers a back-button/gesture handler for the native Android shell.
 * Returning true consumes the back press inside the app; false lets Android exit.
 */
export function registerNativeBackHandler(handler: () => boolean): () => void {
  const win = getNativeWindow();
  if (!win) return () => {};
  win.__tbHandleBack = handler;
  return () => {
    if (win.__tbHandleBack === handler) {
      delete win.__tbHandleBack;
    }
  };
}

/**
 * Syncs Android predictive-back interception state so the OS exit gesture works naturally
 * when no in-app sheet or overlay is open.
 */
export function setNativeBackInterceptEnabled(enabled: boolean): void {
  const android = getNativeWindow()?.TrackBusAndroid;
  if (!android?.setBackInterceptEnabled) return;
  try {
    android.setBackInterceptEnabled(enabled);
  } catch {
    // ignore
  }
}
