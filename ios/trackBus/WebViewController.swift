import SafariServices
import UIKit
import WebKit

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private var webView: WKWebView!
    private let schemeHandler = BundleSchemeHandler()
    private let apiFetchHandler = NativeApiFetchHandler()
    private lazy var cancelApiFetchHandler = NativeApiCancelHandler(apiFetchHandler: apiFetchHandler)
    private let hapticsHandler = NativeHapticsHandler()
    private let geoBridge = NativeGeolocationBridge()
    private var themeHandler: NativeThemeHandler?

    private static let themeDefaultsKey = "trackbus_theme"

    private var currentStatusBarStyle: UIStatusBarStyle = .default

    override var preferredStatusBarStyle: UIStatusBarStyle {
        currentStatusBarStyle
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        let savedTheme = UserDefaults.standard.string(forKey: Self.themeDefaultsKey)
        if savedTheme == "dark" {
            applyBackdrop(isDark: true, mode: "dark", persist: false)
        } else if savedTheme == "light" {
            applyBackdrop(isDark: false, mode: "light", persist: false)
        } else {
            applyBackdrop(isDark: traitCollection.userInterfaceStyle == .dark, mode: "system", persist: false)
        }

        let contentController = WKUserContentController()
        let bootstrap = WKUserScript(
            source: NativeGeolocationBridge.bootstrapScript,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        contentController.addUserScript(bootstrap)

        contentController.addScriptMessageHandler(apiFetchHandler, contentWorld: .page, name: "apiFetch")
        contentController.add(cancelApiFetchHandler, name: "cancelApiFetch")
        contentController.add(hapticsHandler, name: "haptic")
        contentController.add(geoBridge, name: "geo")

        let tHandler = NativeThemeHandler { [weak self] theme in
            DispatchQueue.main.async {
                let isSystem = theme.hasPrefix("system:")
                let isDark = isSystem ? (theme == "system:dark") : (theme == "dark")
                let mode = isSystem ? "system" : (isDark ? "dark" : "light")
                self?.applyBackdrop(isDark: isDark, mode: mode, persist: true)
            }
        }
        themeHandler = tHandler
        contentController.add(tHandler, name: "theme")

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.setURLSchemeHandler(schemeHandler, forURLScheme: BundleSchemeHandler.scheme)
        config.allowsInlineMediaPlayback = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.websiteDataStore = .default()

        webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        geoBridge.attach(to: webView)

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])

        webView.load(URLRequest(url: BundleSchemeHandler.baseURL))
    }

    deinit {
        let controller = webView?.configuration.userContentController
        controller?.removeScriptMessageHandler(forName: "apiFetch", contentWorld: .page)
        controller?.removeScriptMessageHandler(forName: "cancelApiFetch")
        controller?.removeScriptMessageHandler(forName: "haptic")
        controller?.removeScriptMessageHandler(forName: "geo")
        controller?.removeScriptMessageHandler(forName: "theme")
    }

    private func applyBackdrop(isDark: Bool, mode: String, persist: Bool) {
        if persist {
            if mode == "system" {
                UserDefaults.standard.removeObject(forKey: Self.themeDefaultsKey)
            } else {
                UserDefaults.standard.set(mode, forKey: Self.themeDefaultsKey)
            }
        }
        overrideUserInterfaceStyle = (mode == "dark") ? .dark : (mode == "light" ? .light : .unspecified)
        view.backgroundColor = isDark
            ? UIColor(red: 20.0 / 255.0, green: 20.0 / 255.0, blue: 22.0 / 255.0, alpha: 1.0)
            : UIColor(red: 246.0 / 255.0, green: 247.0 / 255.0, blue: 248.0 / 255.0, alpha: 1.0)
        currentStatusBarStyle = isDark ? .lightContent : .darkContent
        setNeedsStatusBarAppearanceUpdate()
    }

    // Open external http(s) links cleanly inside SFSafariViewController
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if url.scheme == BundleSchemeHandler.scheme {
            decisionHandler(.allow)
            return
        }
        if (url.scheme == "https" || url.scheme == "http"), navigationAction.navigationType == .linkActivated {
            presentExternalURL(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "https" || url.scheme == "http" {
            presentExternalURL(url)
        }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: BundleSchemeHandler.baseURL))
    }

    private func presentExternalURL(_ url: URL) {
        let safari = SFSafariViewController(url: url)
        safari.modalPresentationStyle = .pageSheet
        present(safari, animated: true)
    }
}
