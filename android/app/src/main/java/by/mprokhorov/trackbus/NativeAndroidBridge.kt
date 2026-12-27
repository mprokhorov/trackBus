package by.mprokhorov.trackbus

import android.os.Build
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebView
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Native HTTP/2 OkHttp API bridge, hardware haptic feedback, and system bar theme sync
 * exposed to the bundled web app as `window.TrackBusAndroid`.
 */
class NativeAndroidBridge(
    private val webView: WebView,
    private val onThemeChange: (String) -> Unit,
    private val safeAreaInsetsProvider: () -> String,
    private val onBackInterceptChange: (Boolean) -> Unit,
) {
    private val client = OkHttpClient.Builder()
        .cache(null)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val activeCalls = ConcurrentHashMap<Int, Call>()
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    @Volatile private var destroyed = false

    @JavascriptInterface
    fun apiFetch(reqId: Int, url: String, method: String, headersJson: String, body: String) {
        if (destroyed) return
        if (!url.startsWith("https://") && !url.startsWith("http://")) {
            deliverFail(reqId, "Invalid request URL")
            return
        }

        val httpMethod = method.ifBlank { "POST" }.uppercase()
        val builder = Request.Builder().url(url)

        try {
            if (headersJson.isNotBlank()) {
                val obj = JSONObject(headersJson)
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val value = obj.optString(key, "")
                    if (key.isNotBlank() && value.isNotBlank()) {
                        builder.header(key, value)
                    }
                }
            }
        } catch (_: Exception) {
            // ignore malformed header map
        }

        builder.header("Origin", "https://mprokhorov.github.io")
        builder.header("Referer", "https://mprokhorov.github.io/trackBus/")
        builder.header("Accept-Language", "ru-RU,ru;q=0.9")

        val requestBody = when {
            httpMethod == "GET" || httpMethod == "HEAD" -> null
            body.isNotEmpty() -> body.toRequestBody(jsonMediaType)
            httpMethod == "POST" -> "".toRequestBody(jsonMediaType)
            else -> null
        }

        val request = try {
            builder.method(httpMethod, requestBody).build()
        } catch (e: Exception) {
            deliverFail(reqId, e.message ?: "Invalid request")
            return
        }

        val call = client.newCall(request)
        activeCalls[reqId] = call
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                activeCalls.remove(reqId)
                if (call.isCanceled() || destroyed) return
                deliverFail(reqId, e.message ?: "Network error")
            }

            override fun onResponse(call: Call, response: Response) {
                activeCalls.remove(reqId)
                response.use { res ->
                    if (destroyed) return
                    val status = res.code
                    val text = try {
                        res.body?.string() ?: ""
                    } catch (e: IOException) {
                        deliverFail(reqId, e.message ?: "Read error")
                        return
                    }
                    val ok = status in 200..299
                    val payload = JSONObject()
                        .put("ok", ok)
                        .put("status", status)
                        .put("text", text)
                        .toString()
                    deliverDone(reqId, payload)
                }
            }
        })
    }

    @JavascriptInterface
    fun cancelFetch(reqId: Int) {
        activeCalls.remove(reqId)?.cancel()
    }

    @JavascriptInterface
    fun haptic(style: String) {
        if (destroyed) return
        webView.post {
            if (destroyed) return@post
            val constant = when (style) {
                "medium" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    HapticFeedbackConstants.CONFIRM
                } else {
                    HapticFeedbackConstants.CONTEXT_CLICK
                }
                "light" -> HapticFeedbackConstants.VIRTUAL_KEY
                else -> HapticFeedbackConstants.CLOCK_TICK
            }
            webView.performHapticFeedback(constant)
        }
    }

    @JavascriptInterface
    fun setTheme(theme: String) {
        if (destroyed) return
        webView.post {
            if (!destroyed) {
                onThemeChange(theme)
            }
        }
    }

    @JavascriptInterface
    fun getSafeAreaInsets(): String {
        return safeAreaInsetsProvider()
    }

    @JavascriptInterface
    fun setBackInterceptEnabled(enabled: Boolean) {
        if (destroyed) return
        webView.post {
            if (!destroyed) {
                onBackInterceptChange(enabled)
            }
        }
    }

    fun cancelAll() {
        destroyed = true
        for ((_, call) in activeCalls) {
            call.cancel()
        }
        activeCalls.clear()
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
    }

    private fun deliverDone(reqId: Int, jsonPayload: String) {
        if (destroyed) return
        val quoted = JSONObject.quote(jsonPayload)
        val js = "window.__tbAndroidFetchDone && window.__tbAndroidFetchDone($reqId,$quoted);"
        webView.post {
            if (!destroyed) {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    private fun deliverFail(reqId: Int, message: String) {
        if (destroyed) return
        val quoted = JSONObject.quote(message)
        val js = "window.__tbAndroidFetchFail && window.__tbAndroidFetchFail($reqId,$quoted);"
        webView.post {
            if (!destroyed) {
                webView.evaluateJavascript(js, null)
            }
        }
    }
}
