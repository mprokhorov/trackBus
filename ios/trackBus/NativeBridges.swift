import CoreLocation
import Foundation
import UIKit
import WebKit

/// Native HTTP/2 URLSession bridge for trackBus API calls.
/// Eliminates browser CORS preflights and WebKit custom-scheme POST body drops.
final class NativeApiFetchHandler: NSObject, WKScriptMessageHandlerWithReply {
    private let session: URLSession
    private let lock = NSLock()
    private var activeTasks: [Int: URLSessionDataTask] = [:]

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

    deinit {
        lock.lock()
        let tasks = Array(activeTasks.values)
        activeTasks.removeAll()
        lock.unlock()
        tasks.forEach { $0.cancel() }
        session.invalidateAndCancel()
    }

    func cancel(reqId: Int) {
        lock.lock()
        let task = activeTasks.removeValue(forKey: reqId)
        lock.unlock()
        task?.cancel()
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

        let reqId = dict["reqId"] as? Int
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

        let task = session.dataTask(with: request) { [weak self] data, response, error in
            if let reqId = reqId, let self = self {
                self.lock.lock()
                self.activeTasks.removeValue(forKey: reqId)
                self.lock.unlock()
            }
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
        if let reqId = reqId {
            lock.lock()
            activeTasks[reqId] = task
            lock.unlock()
        }
        task.resume()
    }
}

/// Companion handler allowing JS AbortController signals to cancel in-flight URLSession tasks.
final class NativeApiCancelHandler: NSObject, WKScriptMessageHandler {
    private weak var apiFetchHandler: NativeApiFetchHandler?

    init(apiFetchHandler: NativeApiFetchHandler) {
        self.apiFetchHandler = apiFetchHandler
        super.init()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let reqId = message.body as? Int else { return }
        apiFetchHandler?.cancel(reqId: reqId)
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
    private struct OnceRequest {
        let id: Int
        let highAccuracy: Bool
        let maxAgeSec: TimeInterval
    }

    private struct WatchRequest {
        let id: Int
        let highAccuracy: Bool
    }

    private let manager = CLLocationManager()
    private weak var webView: WKWebView?
    private var pendingOnce: [Int: OnceRequest] = [:]
    private var watchReqs: [Int: WatchRequest] = [:]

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
              var maxAgeMs = (opts && typeof opts.maximumAge === 'number' && opts.maximumAge >= 0) ? opts.maximumAge : 0;
              var timer = setTimeout(function() {
                if (onceCallbacks.has(id)) {
                  onceCallbacks.delete(id);
                  try {
                    window.webkit.messageHandlers.geo.postMessage({ cmd: 'cancelOnce', id: id });
                  } catch (e) {}
                  if (typeof err === 'function') {
                    err({ code: 3, message: 'Location timeout', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
                  }
                }
              }, timeout);
              onceCallbacks.set(id, { ok: ok, err: err, timer: timer });
              try {
                window.webkit.messageHandlers.geo.postMessage({
                  cmd: 'once',
                  id: id,
                  highAccuracy: Boolean(opts && opts.enableHighAccuracy),
                  maxAgeMs: maxAgeMs
                });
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
                window.webkit.messageHandlers.geo.postMessage({
                  cmd: 'watch',
                  id: id,
                  highAccuracy: Boolean(opts && opts.enableHighAccuracy)
                });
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
        let maxAgeMs = (dict["maxAgeMs"] as? Double) ?? 0
        let maxAgeSec = max(0, maxAgeMs / 1000.0)

        switch cmd {
        case "cancelOnce":
            pendingOnce.removeValue(forKey: id)
            updateDesiredAccuracy()
            if watchReqs.isEmpty && pendingOnce.isEmpty {
                manager.stopUpdatingLocation()
            }
        case "clear":
            watchReqs.removeValue(forKey: id)
            updateDesiredAccuracy()
            if watchReqs.isEmpty && pendingOnce.isEmpty {
                manager.stopUpdatingLocation()
            }
        case "once":
            pendingOnce[id] = OnceRequest(id: id, highAccuracy: highAccuracy, maxAgeSec: maxAgeSec)
            updateDesiredAccuracy()
            startOrRequestAuth()
        case "watch":
            watchReqs[id] = WatchRequest(id: id, highAccuracy: highAccuracy)
            updateDesiredAccuracy()
            startOrRequestAuth()
        default:
            break
        }
    }

    private func updateDesiredAccuracy() {
        let needsBest = pendingOnce.values.contains(where: { $0.highAccuracy }) ||
            watchReqs.values.contains(where: { $0.highAccuracy })
        manager.desiredAccuracy = needsBest
            ? kCLLocationAccuracyBest
            : kCLLocationAccuracyNearestTenMeters
    }

    private func isValidLocation(_ loc: CLLocation) -> Bool {
        return loc.horizontalAccuracy >= 0 &&
            loc.coordinate.latitude.isFinite &&
            loc.coordinate.longitude.isFinite
    }

    private func startOrRequestAuth() {
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .restricted, .denied:
            failAll(code: 1, message: "Доступ к геолокации запрещён в настройках iOS.")
        case .authorizedWhenInUse, .authorizedAlways:
            if let loc = manager.location, isValidLocation(loc) {
                let age = abs(loc.timestamp.timeIntervalSinceNow)
                let satisfiedIds = pendingOnce.values
                    .filter { $0.maxAgeSec > 0 && age <= $0.maxAgeSec }
                    .map(\.id)
                if !satisfiedIds.isEmpty {
                    deliver(loc, onceIds: satisfiedIds, watchIds: [])
                    for id in satisfiedIds {
                        pendingOnce.removeValue(forKey: id)
                    }
                    updateDesiredAccuracy()
                }
            }
            if !pendingOnce.isEmpty || !watchReqs.isEmpty {
                manager.startUpdatingLocation()
            }
        @unknown default:
            manager.requestWhenInUseAuthorization()
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard !pendingOnce.isEmpty || !watchReqs.isEmpty else { return }
        startOrRequestAuth()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let latest = locations.reversed().first(where: { isValidLocation($0) }) else { return }
        let onceIds = Array(pendingOnce.keys)
        pendingOnce.removeAll()
        let watches = Array(watchReqs.keys)
        deliver(latest, onceIds: onceIds, watchIds: watches)
        updateDesiredAccuracy()
        if watchReqs.isEmpty && pendingOnce.isEmpty {
            manager.stopUpdatingLocation()
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if let clErr = error as? CLError, clErr.code == .locationUnknown {
            return
        }
        failAll(code: 2, message: error.localizedDescription)
    }

    private func deliver(_ location: CLLocation, onceIds: [Int], watchIds: [Int]) {
        guard isValidLocation(location) else { return }
        let heading: Any = (location.course >= 0 && location.course.isFinite) ? location.course : NSNull()
        let speed: Any = (location.speed >= 0 && location.speed.isFinite) ? location.speed : NSNull()
        let altitude: Any = location.altitude.isFinite ? location.altitude : NSNull()
        let altitudeAccuracy: Any = (location.verticalAccuracy >= 0 && location.verticalAccuracy.isFinite)
            ? location.verticalAccuracy
            : NSNull()
        let timestampMs = Int64(location.timestamp.timeIntervalSince1970 * 1000)

        let payload: [String: Any] = [
            "coords": [
                "latitude": location.coordinate.latitude,
                "longitude": location.coordinate.longitude,
                "accuracy": location.horizontalAccuracy,
                "altitude": altitude,
                "altitudeAccuracy": altitudeAccuracy,
                "heading": heading,
                "speed": speed,
            ],
            "timestamp": timestampMs,
        ]
        guard
            let jsonData = try? JSONSerialization.data(withJSONObject: payload),
            let jsonStr = String(data: jsonData, encoding: .utf8)
        else { return }

        var js = ""
        for id in onceIds {
            js += "window.__tbGeoDeliver(\(id),\(jsonStr),false);"
        }
        for id in watchIds {
            js += "window.__tbGeoDeliver(\(id),\(jsonStr),true);"
        }
        guard !js.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func failAll(code: Int, message: String) {
        let jsonMsg: String
        if let data = try? JSONSerialization.data(withJSONObject: [message]),
           let arr = String(data: data, encoding: .utf8),
           arr.count >= 2 {
            jsonMsg = String(arr.dropFirst().dropLast())
        } else {
            jsonMsg = "\"Location error\""
        }
        let onceList = Array(pendingOnce.keys)
        pendingOnce.removeAll()
        let watches = Array(watchReqs.keys)
        updateDesiredAccuracy()

        var js = ""
        for id in onceList {
            js += "window.__tbGeoFail(\(id),\(code),\(jsonMsg),false);"
        }
        for id in watches {
            js += "window.__tbGeoFail(\(id),\(code),\(jsonMsg),true);"
        }
        guard !js.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}
