import UIKit
import WebKit
import Combine

struct ReaderContent {
    let title: String
    let html: String
    let sourceURL: String
}

final class Tab: NSObject, ObservableObject, Identifiable {
    let id = UUID()
    let isPrivate: Bool
    let webView: WKWebView
    let media = MediaStore()

    weak var browser: BrowserState?

    private let router: ScriptMessageRouter
    private let controller = TabController()
    private var observations: [NSKeyValueObservation] = []
    private let settings: SettingsStore

    @Published var title = ""
    @Published var urlString = ""
    @Published var progress: Double = 0
    @Published var isLoading = false
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var hasPage = false
    @Published var isStartPage = true
    @Published var lastError: String?
    @Published var isDesktopSite = false
    @Published var nightMode = false
    @Published var lastGestureAt: TimeInterval = 0

    static let desktopUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"

    init(isPrivate: Bool, settings: SettingsStore) {
        self.isPrivate = isPrivate
        self.settings = settings

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = isPrivate ? .nonPersistent() : .default()
        configuration.processPool = isPrivate ? WebViewPool.privateProcessPool : WebViewPool.sharedProcessPool
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        if #available(iOS 16.4, *) {
            configuration.preferences.isElementFullscreenEnabled = true
        }

        let router = ScriptMessageRouter()
        ScriptInjection.install(into: configuration.userContentController, settings: settings)
        for name in ScriptInjection.messageHandlerNames {
            configuration.userContentController.add(router, name: name)
        }

        self.router = router
        self.webView = WKWebView(frame: .zero, configuration: configuration)

        super.init()

        router.tab = self
        controller.tab = self
        isDesktopSite = settings.desktopSite
        nightMode = settings.nightMode
        webView.navigationDelegate = controller
        webView.uiDelegate = controller
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsLinkPreview = true
        webView.scrollView.keyboardDismissMode = .interactive
        webView.backgroundColor = .systemBackground
        webView.isOpaque = true
        if isDesktopSite {
            webView.customUserAgent = Self.desktopUserAgent
        }

        installObservers()
    }

    deinit {
        observations.forEach { $0.invalidate() }
    }

    // MARK: Observation

    private func installObservers() {
        observations.append(webView.observe(\.title, options: [.new]) { [weak self] webView, _ in
            guard let self else { return }
            let value = webView.title ?? ""
            if self.title != value {
                self.title = value
            }
        })
        observations.append(webView.observe(\.url, options: [.new]) { [weak self] webView, _ in
            guard let self else { return }
            let value = webView.url?.absoluteString ?? ""
            if self.urlString != value {
                self.urlString = value
            }
        })
        observations.append(webView.observe(\.estimatedProgress, options: [.new]) { [weak self] webView, _ in
            self?.progress = webView.estimatedProgress
        })
        observations.append(webView.observe(\.isLoading, options: [.new]) { [weak self] webView, _ in
            guard let self else { return }
            if self.isLoading != webView.isLoading {
                self.isLoading = webView.isLoading
            }
        })
        observations.append(webView.observe(\.canGoBack, options: [.new]) { [weak self] webView, _ in
            guard let self else { return }
            if self.canGoBack != webView.canGoBack {
                self.canGoBack = webView.canGoBack
            }
        })
        observations.append(webView.observe(\.canGoForward, options: [.new]) { [weak self] webView, _ in
            guard let self else { return }
            if self.canGoForward != webView.canGoForward {
                self.canGoForward = webView.canGoForward
            }
        })
    }

    // MARK: Navigation

    var isShowingStartPage: Bool {
        isStartPage
    }

    var displayTitle: String {
        if !title.isEmpty { return title }
        if let host = URL(string: urlString)?.host { return host }
        return "Trang mới"
    }

    func load(_ text: String) {
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { return }
        if let url = AddressParser.resolve(input, engine: settings.searchEngine) {
            loadURL(url)
        }
    }

    func loadURL(_ url: URL) {
        lastError = nil
        isStartPage = false
        webView.load(URLRequest(url: url))
    }

    func loadHomePage() {
        if let url = URL(string: settings.homepage), url.scheme != nil {
            loadURL(url)
        } else if let url = AddressParser.resolve(settings.homepage, engine: settings.searchEngine) {
            loadURL(url)
        }
    }

    func goBack() {
        if webView.canGoBack { webView.goBack() }
    }

    func goForward() {
        if webView.canGoForward { webView.goForward() }
    }

    func reload() {
        if isStartPage { return }
        if webView.url == nil { loadHomePage() } else { webView.reload() }
    }

    func stopLoading() {
        webView.stopLoading()
    }

    func goToStartPage() {
        webView.stopLoading()
        hasPage = false
        isStartPage = true
        lastError = nil
        progress = 0
        title = ""
        urlString = ""
        webView.loadHTMLString("<html><body style='background:transparent'></body></html>", baseURL: nil)
    }

    func setDesktopSite(_ enabled: Bool) {
        isDesktopSite = enabled
        webView.customUserAgent = enabled ? Self.desktopUserAgent : nil
        webView.reload()
    }

    func setNightMode(_ enabled: Bool) {
        nightMode = enabled
        evaluate("window.__pbNight && window.__pbNight.set(\(enabled ? "true" : "false"));")
    }

    func applyNightModeToCurrentPage() {
        evaluate("window.__pbNight && window.__pbNight.set(\(nightMode ? "true" : "false"));")
    }

    /// Drives the injected YouTube background-playback script.
    func setAppBackground(_ background: Bool) {
        let flag = background ? "true" : "false"
        evaluate("window.__ccbrMediaAppInBackground = \(flag); window.__ccbrExternalAudioInterruption = false;")
    }

    func applyContentBlocking(for host: String) {
        let settings = AppServices.shared.settings
        AppServices.shared.adBlock.apply(to: webView.configuration.userContentController,
                                         host: host,
                                         settings: settings)
    }

    func evaluate(_ javascript: String, completion: ((Any?) -> Void)? = nil) {
        webView.evaluateJavaScript(javascript) { result, error in
            if let error {
                NSLog("[Tab] JS error: \(error.localizedDescription)")
            }
            completion?(result)
        }
    }

    // MARK: Script messages

    func handleScriptMessage(_ message: WKScriptMessage) {
        switch message.name {
        case "CCBRWKMediaAllFramesBridge":
            media.ingest(message.body)
            if media.hasDownloadable {
                objectWillChange.send()
            }
        case "CCBRPopupGesture":
            if let number = message.body as? NSNumber {
                lastGestureAt = number.doubleValue / 1000.0
            }
        case "CCBRWebLogHandler":
            NSLog("[Web] \(message.body)")
        default:
            break
        }
    }

    // MARK: Reader

    func extractReader(completion: @escaping (ReaderContent?) -> Void) {
        let js = """
        (function () {
          try { return window.__pbReader ? window.__pbReader.extract() : null; }
          catch (e) { return null; }
        })();
        """
        webView.evaluateJavaScript(js) { result, _ in
            guard let dict = result as? [String: Any],
                  let html = dict["html"] as? String, !html.isEmpty else {
                completion(nil)
                return
            }
            completion(ReaderContent(
                title: (dict["title"] as? String) ?? (self.title.isEmpty ? "Chế độ đọc" : self.title),
                html: html,
                sourceURL: (dict["url"] as? String) ?? self.urlString
            ))
        }
    }

    // MARK: Lifecycle

    func teardown() {
        observations.forEach { $0.invalidate() }
        observations.removeAll()
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.configuration.userContentController.removeAllScriptMessageHandlers()
        router.tab = nil
        controller.tab = nil
    }
}

enum AddressParser {
    static func resolve(_ input: String, engine: SearchEngine) -> URL? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }

        if text.hasPrefix("http://") || text.hasPrefix("https://") ||
            text.hasPrefix("file://") || text.hasPrefix("about:") {
            return URL(string: text)
        }

        let looksLikeHost = !text.contains(" ") && text.contains(".")
        if looksLikeHost, let url = URL(string: "https://\(text)") {
            return url
        }

        return engine.searchURL(for: text)
    }
}
