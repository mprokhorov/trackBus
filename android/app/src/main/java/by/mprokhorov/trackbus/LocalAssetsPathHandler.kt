package by.mprokhorov.trackbus

import android.content.Context
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Serves the bundled Vite web app (`assets/www/`) over `https://appassets.androidplatform.net/...`
 * directly from APK assets with zero network latency, explicit ES-module/Worker MIME types,
 * and SPA fallback to `index.html`.
 */
class LocalAssetsPathHandler(private val context: Context) : WebViewAssetLoader.PathHandler {

    override fun handle(path: String): WebResourceResponse {
        val cleanPath = path.trimStart('/').ifEmpty { "index.html" }

        // Reject path traversal attempts
        if (cleanPath.contains("..") || cleanPath.contains('\\')) {
            return errorResponse(403, "Forbidden")
        }

        val assetPath = "www/$cleanPath"
        val directStream = openAssetOrNull(assetPath)
        val resolved: String
        val stream = if (directStream != null) {
            resolved = assetPath
            directStream
        } else if (!cleanPath.substringAfterLast('/').contains('.')) {
            resolved = "www/index.html"
            openAssetOrNull(resolved) ?: return errorResponse(404, "Not found")
        } else {
            return errorResponse(404, "Not found")
        }

        val mime = mimeTypeFor(resolved)
        val encoding = if (isTextMime(mime)) "UTF-8" else null
        val headers = mapOf(
            "Access-Control-Allow-Origin" to "*",
            "Cache-Control" to if (mime == "text/html") "no-cache" else "public, max-age=3600",
        )
        return WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
    }

    private fun openAssetOrNull(assetPath: String) = try {
        context.assets.open(assetPath)
    } catch (_: IOException) {
        null
    }

    private fun errorResponse(code: Int, reason: String): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "UTF-8",
            code,
            reason,
            mapOf("Access-Control-Allow-Origin" to "*"),
            ByteArrayInputStream(reason.toByteArray(Charsets.UTF_8))
        )
    }

    companion object {
        private fun isTextMime(mime: String): Boolean {
            return mime.startsWith("text/") ||
                mime == "application/javascript" ||
                mime == "application/json" ||
                mime == "application/manifest+json" ||
                mime == "image/svg+xml"
        }

        private fun mimeTypeFor(path: String): String {
            return when (path.substringAfterLast('.', "").lowercase()) {
                "html", "htm" -> "text/html"
                "js", "mjs" -> "application/javascript"
                "css" -> "text/css"
                "json" -> "application/json"
                "webmanifest" -> "application/manifest+json"
                "svg" -> "image/svg+xml"
                "png" -> "image/png"
                "jpg", "jpeg" -> "image/jpeg"
                "webp" -> "image/webp"
                "woff2" -> "font/woff2"
                "woff" -> "font/woff"
                "pbf" -> "application/x-protobuf"
                "ico" -> "image/x-icon"
                else -> "application/octet-stream"
            }
        }
    }
}
