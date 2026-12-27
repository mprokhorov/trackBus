package by.mprokhorov.trackbus

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.GeolocationPermissions
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var bridge: NativeAndroidBridge
    private lateinit var tileCache: TileCacheInterceptor
    private lateinit var assetLoader: WebViewAssetLoader
    private var webViewDestroyed = false

    private val prefs by lazy { getSharedPreferences(PREFS_NAME, MODE_PRIVATE) }

    @Volatile private var safeTopCssPx: Int = 0
    @Volatile private var safeBottomCssPx: Int = 0
    @Volatile private var safeLeftCssPx: Int = 0
    @Volatile private var safeRightCssPx: Int = 0

    private val pendingGeoQueue = ArrayDeque<Pair<String, GeolocationPermissions.Callback>>()
    private var geoPromptInFlight = false

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        geoPromptInFlight = false
        val granted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        drainGeoQueue(granted)
    }

    private lateinit var backCallback: OnBackPressedCallback

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        requestHighestRefreshRate()

        val savedTheme = prefs.getString(KEY_THEME, null)
        val initialDark = when (savedTheme) {
            "dark" -> true
            "light" -> false
            else -> (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES
        }
        applyTheme(initialDark, persistMode = null)

        tileCache = TileCacheInterceptor(this)
        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_DOMAIN)
            .addPathHandler("/", LocalAssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            overScrollMode = WebView.OVER_SCROLL_NEVER
            setBackgroundColor(Color.TRANSPARENT)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                setGeolocationEnabled(true)
                cacheMode = WebSettings.LOAD_DEFAULT
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                setSupportMultipleWindows(false)
            }
        }

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        backCallback = object : OnBackPressedCallback(false) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){try{return window.__tbHandleBack ? Boolean(window.__tbHandleBack()) : false;}catch(e){return false;}})()"
                ) { result ->
                    if (result != "true") {
                        backCallback.isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        }
        onBackPressedDispatcher.addCallback(this, backCallback)

        bridge = NativeAndroidBridge(
            webView = webView,
            onThemeChange = { theme ->
                val isSystem = theme.startsWith("system:")
                val isDark = if (isSystem) theme == "system:dark" else theme == "dark"
                val persistMode = if (isSystem) "system" else if (isDark) "dark" else "light"
                applyTheme(isDark, persistMode)
            },
            safeAreaInsetsProvider = {
                "{\"top\":$safeTopCssPx,\"bottom\":$safeBottomCssPx,\"left\":$safeLeftCssPx,\"right\":$safeRightCssPx}"
            },
            onBackInterceptChange = { enabled ->
                backCallback.isEnabled = enabled
            },
        )
        webView.addJavascriptInterface(bridge, "TrackBusAndroid")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                val url = request.url
                if (url.host.equals(APP_DOMAIN, ignoreCase = true)) {
                    return assetLoader.shouldInterceptRequest(url)
                }
                return tileCache.intercept(request)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url
                if (url.host.equals(APP_DOMAIN, ignoreCase = true)) {
                    return false
                }
                val scheme = url.scheme?.lowercase()
                if (scheme == "https" || scheme == "http") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, url))
                    } catch (_: Exception) {
                        // ignore if no browser handler
                    }
                    return true
                }
                return false
            }

            override fun onPageCommitVisible(view: WebView, url: String) {
                super.onPageCommitVisible(view, url)
                injectSafeAreaInsets()
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                injectSafeAreaInsets()
            }

            override fun onRenderProcessGone(
                view: WebView,
                detail: RenderProcessGoneDetail,
            ): Boolean {
                if (view === webView && !webViewDestroyed) {
                    webViewDestroyed = true
                    bridge.cancelAll()
                    (view.parent as? ViewGroup)?.removeView(view)
                    view.destroy()
                    if (!isFinishing && !isDestroyed) {
                        recreate()
                    }
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(
                origin: String,
                callback: GeolocationPermissions.Callback,
            ) {
                val fineGranted = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_FINE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
                val coarseGranted = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                ) == PackageManager.PERMISSION_GRANTED

                if (fineGranted || coarseGranted) {
                    callback.invoke(origin, true, false)
                    return
                }

                pendingGeoQueue.addLast(origin to callback)
                if (!geoPromptInFlight) {
                    geoPromptInFlight = true
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION,
                        )
                    )
                }
            }

            override fun onGeolocationPermissionsHidePrompt() {
                geoPromptInFlight = false
                drainGeoQueue(false)
            }
        }

        setContentView(webView)

        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            safeTopCssPx = Math.round(bars.top / density)
            safeBottomCssPx = Math.round(bars.bottom / density)
            safeLeftCssPx = Math.round(bars.left / density)
            safeRightCssPx = Math.round(bars.right / density)
            injectSafeAreaInsets()
            insets
        }

        webView.loadUrl(START_URL)
    }

    private fun drainGeoQueue(granted: Boolean) {
        while (pendingGeoQueue.isNotEmpty()) {
            val (origin, callback) = pendingGeoQueue.removeFirst()
            callback.invoke(origin, granted, false)
        }
    }

    private fun injectSafeAreaInsets() {
        if (webViewDestroyed) return
        val js = """
            (function() {
              var root = document.documentElement;
              if (!root) return;
              root.dataset.nativePlatform = 'android';
              root.style.setProperty('--native-safe-top', '${safeTopCssPx}px');
              root.style.setProperty('--native-safe-bottom', '${safeBottomCssPx}px');
              root.style.setProperty('--native-safe-left', '${safeLeftCssPx}px');
              root.style.setProperty('--native-safe-right', '${safeRightCssPx}px');
            })();
        """.trimIndent()
        webView.post {
            if (!webViewDestroyed) {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    private fun applyTheme(isDark: Boolean, persistMode: String? = null) {
        when (persistMode) {
            "system" -> prefs.edit().remove(KEY_THEME).apply()
            "dark", "light" -> prefs.edit().putString(KEY_THEME, persistMode).apply()
        }
        val bg = if (isDark) Color.rgb(20, 20, 22) else Color.rgb(246, 247, 248)
        window.decorView.setBackgroundColor(bg)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !isDark
        controller.isAppearanceLightNavigationBars = !isDark
    }

    private fun requestHighestRefreshRate() {
        val display = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            display
        } else {
            @Suppress("DEPRECATION")
            windowManager.defaultDisplay
        } ?: return

        val modes = display.supportedModes ?: return
        val current = display.mode
        val best = modes
            .filter { it.physicalWidth == current.physicalWidth && it.physicalHeight == current.physicalHeight }
            .maxByOrNull { it.refreshRate }
            ?: modes.maxByOrNull { it.refreshRate }
            ?: return

        window.attributes = window.attributes.apply {
            preferredDisplayModeId = best.modeId
        }
    }

    override fun onPause() {
        if (::webView.isInitialized && !webViewDestroyed) {
            webView.onPause()
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized && !webViewDestroyed) {
            webView.onResume()
        }
    }

    override fun onDestroy() {
        drainGeoQueue(false)
        if (::bridge.isInitialized) {
            bridge.cancelAll()
        }
        if (::tileCache.isInitialized) {
            tileCache.shutdown()
        }
        if (::webView.isInitialized && !webViewDestroyed) {
            webViewDestroyed = true
            webView.destroy()
        }
        super.onDestroy()
    }

    companion object {
        private const val APP_DOMAIN = "appassets.androidplatform.net"
        private const val START_URL = "https://$APP_DOMAIN/index.html"
        private const val PREFS_NAME = "trackbus_prefs"
        private const val KEY_THEME = "theme"
    }
}
