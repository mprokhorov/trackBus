import CoreLocation
import Foundation
import UIKit
import WebKit

/// Native HTTP/2 URLSession bridge for trackBus API calls.
/// Eliminates browser CORS preflights and WebKit custom-scheme POST body drops.
final class NativeApiFetchHandler: NSObject, WKScriptMessageHandlerWithReply {
    private let session: URLSession

    override init() {
        let config = URLSessionConfiguration.default
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.urlCache = nil
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 20
        config.waitsForConnectivity = false
        self.session = URLSession(configuration: config)
        super.init()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard
            let dict = message.body as? [String: Any],
            let urlStr = dict["url"] as? String,
            let url = URL(string: urlStr),
            url.scheme == "https" || url.scheme == "http"
        else {
            replyHandler(nil, "Invalid request URL")
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = (dict["method"] as? String) ?? "POST"
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 15

        if let headers = dict["headers"] as? [String: String] {
            for (k, v) in headers {
                request.setValue(v, forHTTPHeaderField: k)
            }
        }
        request.setValue("https://mprokhorov.github.io", forHTTPHeaderField: "Origin")
        request.setValue("https://mprokhorov.github.io/trackBus/", forHTTPHeaderField: "Referer")
        request.setValue("ru-RU,ru;q=0.9", forHTTPHeaderField: "Accept-Language")

        if let body = dict["body"] as? String, !body.isEmpty {
            request.httpBody = body.data(using: .utf8)
        }

        let task = session.dataTask(with: request) { data, response, error in
            if let error = error {
                DispatchQueue.main.async {
                    replyHandler(nil, error.localizedDescription)
                }
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            let ok = (200...299).contains(status)
            DispatchQueue.main.async {
                replyHandler(["ok": ok, "status": status, "text": text], nil)
            }
        }
        task.resume()
    }
}

/// Pre-prepared hardware Taptic Engine bridge (`selection`, `light`, `medium`).
final class NativeHapticsHandler: NSObject, WKScriptMessageHandler {
    private let selectionGen = UISelectionFeedbackGenerator()
    private let lightGen = UIImpactFeedbackGenerator(style: .light)
    private let mediumGen = UIImpactFeedbackGenerator(style: .medium)

    override init() {
        super.init()
        selectionGen.prepare()
        lightGen.prepare()
        mediumGen.prepare()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        let style = (message.body as? String) ?? "selection"
        switch style {
        case "medium":
            mediumGen.impactOccurred()
            mediumGen.prepare()
        case "light":
            lightGen.impactOccurred()
            lightGen.prepare()
        default:
            selectionGen.selectionChanged()
            selectionGen.prepare()
        }
    }
}

/// Syncs app theme (`light` / `dark`) to native status bar style & backdrop.
final class NativeThemeHandler: NSObject, WKScriptMessageHandler {
    private let onThemeChange: (String) -> Void

    init(onThemeChange: @escaping (String) -> Void) {
        self.onThemeChange = onThemeChange
        super.init()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let theme = message.body as? String else { return }
        onThemeChange(theme)
    }
}

/// Native CoreLocation bridge that seamlessly powers `navigator.geolocation` inside WKWebView
/// with standard one-time iOS permission prompts and persistent accuracy.
final class NativeGeolocationBridge: NSObject, CLLocationManagerDelegate, WKScriptMessageHandler {
    private let manager = CLLocationManager()
    private weak var webView: WKWebView?
    private var pendingOnceIds: [Int] = []
    private var watchIds = Set<Int>()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        manager.distanceFilter = 5
    }

    func attach(to webView: WKWebView) {
        self.webView = webView
    }

    static var bootstrapScript: String {
        """
        (function() {
          window.__TRACKBUS_IOS__ = true;
          var nextId = 1;
          var onceCallbacks = new Map();
          var watchCallbacks = new Map();

          window.__tbGeoDeliver = function(id, pos, isWatch) {
            var entry = isWatch ? watchCallbacks.get(id) : onceCallbacks.get(id);
            if (!entry) return;
            if (!isWatch) {
              if (entry.timer) clearTimeout(entry.timer);
              onceCallbacks.delete(id);
            }
            if (typeof entry.ok === 'function') entry.ok(pos);
          };

          window.__tbGeoFail = function(id, code, message, isWatch) {
            var entry = isWatch ? watchCallbacks.get(id) : onceCallbacks.get(id);
            if (!entry) return;
            if (!isWatch) {
              if (entry.timer) clearTimeout(entry.timer);
              onceCallbacks.delete(id);
            }
            if (typeof entry.err === 'function') {
              entry.err({ code: code, message: message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
            }
          };

          var shim = {
            getCurrentPosition: function(ok, err, opts) {
              var id = nextId++;
              var timeout = (opts && typeof opts.timeout === 'number' && opts.timeout > 0) ? opts.timeout : 12000;
              var timer = setTimeout(function() {
                if (onceCallbacks.has(id)) {
                  onceCallbacks.delete(id);
                  if (typeof err === 'function') {
                    err({ code: 3, message: 'Location timeout', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
                  }
                }
              }, timeout);
              onceCallbacks.set(id, { ok: ok, err: err, timer: timer });
              try {
                window.webkit.messageHandlers.geo.postMessage({ cmd: 'once', id: id, highAccuracy: Boolean(opts && opts.enableHighAccuracy) });
              } catch (e) {
                clearTimeout(timer);
                onceCallbacks.delete(id);
                if (typeof err === 'function') err({ code: 2, message: String(e) });
              }
            },
            watchPosition: function(ok, err, opts) {
              var id = nextId++;
              watchCallbacks.set(id, { ok: ok, err: err });
              try {
                window.webkit.messageHandlers.geo.postMessage({ cmd: 'watch', id: id, highAccuracy: Boolean(opts && opts.enableHighAccuracy) });
              } catch (e) {
                watchCallbacks.delete(id);
                if (typeof err === 'function') err({ code: 2, message: String(e) });
              }
              return id;
            },
            clearWatch: function(id) {
              watchCallbacks.delete(id);
              try {
                window.webkit.messageHandlers.geo.postMessage({ cmd: 'clear', id: id });
              } catch (e) {}
            }
          };

          try {
            Object.defineProperty(navigator, 'geolocation', {
              value: shim,
              configurable: true
            });
          } catch (e) {}
        })();
        """
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard
            let dict = message.body as? [String: Any],
            let cmd = dict["cmd"] as? String,
            let id = dict["id"] as? Int
        else { return }

        let highAccuracy = (dict["highAccuracy"] as? Bool) ?? false
        if highAccuracy {
            manager.desiredAccuracy = kCLLocationAccuracyBest
        }

        switch cmd {
        case "clear":
            watchIds.remove(id)
            if watchIds.isEmpty && pendingOnceIds.isEmpty {
                manager.stopUpdatingLocation()
            }
        case "once":
            pendingOnceIds.append(id)
            startOrRequestAuth(allowCached: true)
        case "watch":
            watchIds.insert(id)
            startOrRequestAuth(allowCached: true)
        default:
            break
        }
    }

    private func startOrRequestAuth(allowCached: Bool) {
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .restricted, .denied:
            failAll(code: 1, message: "Доступ к геолокации запрещён в настройках iOS.")
        case .authorizedWhenInUse, .authorizedAlways:
            if allowCached, let loc = manager.location, abs(loc.timestamp.timeIntervalSinceNow) < 25 {
                deliver(loc)
            }
            if !pendingOnceIds.isEmpty || !watchIds.isEmpty {
                manager.startUpdatingLocation()
            }
        @unknown default:
            manager.requestWhenInUseAuthorization()
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard !pendingOnceIds.isEmpty || !watchIds.isEmpty else { return }
        startOrRequestAuth(allowCached: true)
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let latest = locations.last else { return }
        deliver(latest)
        if watchIds.isEmpty {
            manager.stopUpdatingLocation()
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if let clErr = error as? CLError, clErr.code == .locationUnknown {
            return
        }
        failAll(code: 2, message: error.localizedDescription)
    }

    private func deliver(_ location: CLLocation) {
        let heading: Any = location.course >= 0 ? location.course : NSNull()
        let speed: Any = location.speed >= 0 ? location.speed : NSNull()
        let payload: [String: Any] = [
            "coords": [
                "latitude": location.coordinate.latitude,
                "longitude": location.coordinate.longitude,
                "accuracy": location.horizontalAccuracy,
                "altitude": location.altitude,
                "altitudeAccuracy": location.verticalAccuracy,
                "heading": heading,
                "speed": speed,
            ],
            "timestamp": Int64(location.timestamp.timeIntervalSince1970 * 1000),
        ]
        guard
            let jsonData = try? JSONSerialization.data(withJSONObject: payload),
            let jsonStr = String(data: jsonData, encoding: .utf8)
        else { return }

        let onceList = pendingOnceIds
        pendingOnceIds.removeAll()
        let watches = Array(watchIds)

        var js = ""
        for id in onceList {
            js += "window.__tbGeoDeliver(\(id),\(jsonStr),false);"
        }
        for id in watches {
            js += "window.__tbGeoDeliver(\(id),\(jsonStr),true);"
        }
        guard !js.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func failAll(code: Int, message: String) {
        let escaped = message
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "'", with: "\\'")
            .replacingOccurrences(of: "\n", with: " ")
        let onceList = pendingOnceIds
        pendingOnceIds.removeAll()
        let watches = Array(watchIds)

        var js = ""
        for id in onceList {
            js += "window.__tbGeoFail(\(id),\(code),'\(escaped)',false);"
        }
        for id in watches {
            js += "window.__tbGeoFail(\(id),\(code),'\(escaped)',true);"
        }
        guard !js.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}
