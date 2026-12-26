package by.mprokhorov.trackbus

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.Cache
import okhttp3.CacheControl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Intercepts map tile & font glyph GET requests inside WebView and serves them through
 * a persistent 512 MB OkHttp disk cache (30-day TTL, offline FORCE_CACHE fallback, and
 * Esri gray placeholder filtering so MapLibre overzooms z18 cleanly).
 */
class TileCacheInterceptor(context: Context) {

    private val cache = Cache(
        File(context.cacheDir, "trackbus-map-cache"),
        512L * 1024L * 1024L
    )

    private val client = OkHttpClient.Builder()
        .cache(cache)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .addNetworkInterceptor { chain ->
            val response = chain.proceed(chain.request())
            val host = chain.request().url.host.lowercase()
            if (isCachedHost(host) && response.isSuccessful) {
                response.newBuilder()
                    .header("Cache-Control", "public, max-age=2592000")
                    .removeHeader("Pragma")
                    .removeHeader("Expires")
                    .build()
            } else {
                response
            }
        }
        .build()

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        if (!request.method.equals("GET", ignoreCase = true)) return null
        val uri = request.url
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "https" && scheme != "http") return null
        val host = uri.host?.lowercase() ?: return null
        if (!isCachedHost(host)) return null

        val urlStr = uri.toString()
        val reqBuilder = Request.Builder().url(urlStr)
        request.requestHeaders?.forEach { (k, v) ->
            if (!k.equals("Host", ignoreCase = true) && !k.equals("Accept-Encoding", ignoreCase = true)) {
                reqBuilder.header(k, v)
            }
        }

        val response = try {
            client.newCall(reqBuilder.build()).execute()
        } catch (_: IOException) {
            try {
                client.newCall(
                    reqBuilder.cacheControl(CacheControl.FORCE_CACHE).build()
                ).execute()
            } catch (_: IOException) {
                return null
            }
        }

        val status = response.code
        if (status == 504 && response.networkResponse == null) {
            response.close()
            return null
        }

        // Reject Esri's 2521-byte gray "Map data not yet available" placeholder
        if (host.endsWith("server.arcgisonline.com") && response.isSuccessful) {
            val etag = response.header("ETag")
            val contentLength = response.header("Content-Length")?.toLongOrNull()
            if (etag == "\"vvvvvvvvvvvvf\"" || contentLength == 2521L) {
                response.close()
                return WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    404,
                    "No Tile Data",
                    mapOf("Access-Control-Allow-Origin" to "*"),
                    ByteArrayInputStream(ByteArray(0))
                )
            }
        }

        val rawContentType = response.header("Content-Type") ?: "application/octet-stream"
        val mimeType = rawContentType.substringBefore(';').trim().ifEmpty { "application/octet-stream" }
        val encoding = if (rawContentType.contains("charset=", ignoreCase = true)) {
            rawContentType.substringAfter("charset=", "UTF-8").substringBefore(';').trim()
        } else {
            null
        }

        val responseHeaders = mutableMapOf(
            "Access-Control-Allow-Origin" to "*",
            "Cache-Control" to "public, max-age=2592000",
        )
        response.header("ETag")?.let { responseHeaders["ETag"] = it }

        val reason = response.message.ifEmpty { if (status in 200..299) "OK" else "Error" }
        val bodyBytes = try {
            response.use { it.body?.bytes() ?: ByteArray(0) }
        } catch (_: IOException) {
            return null
        }

        return WebResourceResponse(
            mimeType,
            encoding,
            status,
            reason,
            responseHeaders,
            ByteArrayInputStream(bodyBytes)
        )
    }

    fun shutdown() {
        try {
            cache.flush()
        } catch (_: IOException) {
            // ignore
        }
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
    }

    companion object {
        private val CACHED_HOSTS = listOf(
            "tiles.openfreemap.org",
            "server.arcgisonline.com",
            "basemaps.cartocdn.com",
            "demotiles.maplibre.org",
            "fonts.googleapis.com",
            "fonts.gstatic.com",
        )

        private fun isCachedHost(host: String): Boolean {
            return CACHED_HOSTS.any { host == it || host.endsWith(".$it") }
        }
    }
}
