/**
 * Zero-overhead bridge between the shared React/Vite web app and the native Swift iOS shell.
 * When running as a PWA or in a regular browser, every helper cleanly falls back / no-ops.
 */

interface WebKitMessageHandler {
  postMessage: (body: unknown) => unknown;
}

interface NativeIosWindow extends Window {
  __TRACKBUS_IOS__?: boolean;
  webkit?: {
    messageHandlers?: {
      apiFetch?: WebKitMessageHandler;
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

function getIosWindow(): NativeIosWindow | null {
  if (typeof window === 'undefined') return null;
  return window as NativeIosWindow;
}

export function isNativeIosApp(): boolean {
  return Boolean(getIosWindow()?.__TRACKBUS_IOS__);
}

/**
 * Proxies API requests through Swift's URLSession (HTTP/2, zero CORS preflights,
 * zero WebKit custom-scheme httpBody quirks). Returns null outside the iOS app.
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
  const handler = getIosWindow()?.webkit?.messageHandlers?.apiFetch;
  if (!handler) return null;

  if (init.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const reqPromise = Promise.resolve(
    handler.postMessage({
      url,
      method: init.method || 'POST',
      headers: init.headers || {},
      body: init.body ?? '',
    })
  ) as Promise<NativeFetchResponse>;

  const signal = init.signal;
  if (!signal) {
    return reqPromise;
  }

  return new Promise<NativeFetchResponse>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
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

/**
 * Triggers pre-prepared hardware Taptic Engine feedback in the native iOS app.
 * Returns true if handled natively.
 */
export function nativeHaptic(style: 'selection' | 'light' | 'medium'): boolean {
  const handler = getIosWindow()?.webkit?.messageHandlers?.haptic;
  if (!handler) return false;
  try {
    handler.postMessage(style);
    return true;
  } catch {
    return false;
  }
}

/**
 * Syncs native iOS status bar & backdrop appearance with the app's resolved theme.
 */
export function syncNativeTheme(theme: 'light' | 'dark'): void {
  const handler = getIosWindow()?.webkit?.messageHandlers?.theme;
  if (!handler) return;
  try {
    handler.postMessage(theme);
  } catch {
    // ignore
  }
}
