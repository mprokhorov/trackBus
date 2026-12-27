import Foundation
import WebKit

/// Serves the bundled Vite web app (`www/`) over `trackbus://localhost/...` directly from disk
/// with zero network latency, proper ES-module/Worker MIME types, and CORS headers.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "trackbus"
    static let baseURL = URL(string: "trackbus://localhost/index.html")!

    private let wwwRoot: URL?
    private let lock = NSLock()
    private var activeTasks = Set<ObjectIdentifier>()

    override init() {
        self.wwwRoot = Bundle.main.resourceURL?.appendingPathComponent("www", isDirectory: true)
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let taskId = ObjectIdentifier(urlSchemeTask)
        lock.lock()
        activeTasks.insert(taskId)
        lock.unlock()

        guard let url = urlSchemeTask.request.url, let root = wwwRoot else {
            finish(urlSchemeTask, taskId: taskId, status: 404, mime: "text/plain", data: Data("Not found".utf8))
            return
        }

        var relativePath = url.path
        while relativePath.hasPrefix("/") {
            relativePath.removeFirst()
        }
        if relativePath.isEmpty {
            relativePath = "index.html"
        }

        let resolved = root.appendingPathComponent(relativePath).standardizedFileURL
        let standardizedRoot = root.standardizedFileURL.path
        guard resolved.path == standardizedRoot || resolved.path.hasPrefix(standardizedRoot + "/") else {
            finish(urlSchemeTask, taskId: taskId, status: 403, mime: "text/plain", data: Data("Forbidden".utf8))
            return
        }

        let targetFile: URL
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: resolved.path, isDirectory: &isDir) && !isDir.boolValue {
            targetFile = resolved
        } else if resolved.pathExtension.isEmpty {
            targetFile = root.appendingPathComponent("index.html")
        } else {
            finish(urlSchemeTask, taskId: taskId, status: 404, mime: "text/plain", data: Data("Not found".utf8))
            return
        }

        do {
            let data = try Data(contentsOf: targetFile, options: .mappedIfSafe)
            let mime = Self.mimeType(for: targetFile.pathExtension)
            finish(urlSchemeTask, taskId: taskId, status: 200, mime: mime, data: data)
        } catch {
            finish(urlSchemeTask, taskId: taskId, status: 404, mime: "text/plain", data: Data("Not found".utf8))
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        let taskId = ObjectIdentifier(urlSchemeTask)
        lock.lock()
        activeTasks.remove(taskId)
        lock.unlock()
    }

    private func finish(
        _ task: WKURLSchemeTask,
        taskId: ObjectIdentifier,
        status: Int,
        mime: String,
        data: Data
    ) {
        lock.lock()
        let isActive = activeTasks.remove(taskId) != nil
        lock.unlock()
        if !isActive { return }

        guard let url = task.request.url else { return }
        let headers: [String: String] = [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": mime.hasPrefix("text/html") ? "no-cache" : "public, max-age=3600",
        ]
        if let response = HTTPURLResponse(
            url: url,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: headers
        ) {
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        }
    }

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "pbf": return "application/x-protobuf"
        case "ico": return "image/x-icon"
        default: return "application/octet-stream"
        }
    }
}
