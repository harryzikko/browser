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
    @Published var lastErrorCode: Int?
    @Published var safetyWarning: String?
    @Published var hasLoginForm = false
    var blockedURL: URL?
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
        media.onProgress = { [weak self] event in
            guard let self, !self.isPrivate else { return }
            self.browser?.services.database.recordVideoProgress(
                url: event.url,
                pageURL: event.pageURL,
                title: event.title,
                time: event.time,
                duration: event.duration
            )
        }
        media.onYouTubeResolve = { [weak self] videoID in
            self?.resolveYouTube(videoID)
        }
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
        lastErrorCode = nil
        isStartPage = false
        webView.load(URLRequest(url: url))
    }

    func dismissSafetyWarning() {
        safetyWarning = nil
        blockedURL = nil
    }

    func proceedPastSafetyWarning() {
        guard let url = blockedURL else { return }
        AppServices.shared.safeBrowsing.allowForSession(url.host ?? safetyWarning ?? "")
        safetyWarning = nil
        blockedURL = nil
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
        lastErrorCode = nil
        safetyWarning = nil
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
        evaluate("window.__pbAppInBackground = \(flag);")
    }

    // MARK: YouTube

    /// The page response now uses SABR and has no direct URLs, so the native
    /// resolver asks InnerTube's IOS/ANDROID clients instead.
    func resolveYouTube(_ videoID: String) {
        guard settings.mediaDetection else { return }
        AppServices.shared.youtubeResolver.resolve(videoID: videoID) { [weak self] result in
            guard let self else { return }
            guard let result else {
                self.browser?.showToast("Không lấy được link tải YouTube")
                return
            }
            self.media.ingestYouTube(result, referer: self.urlString)
        }
    }

    /// Handles the watch/shorts/embed/live URL when the page script did not
    /// post a video id (consent interstitial, slow player boot).
    func resolveYouTubeFromCurrentPage() {
        guard settings.mediaDetection,
              let url = webView.url ?? URL(string: urlString),
              let host = url.host?.lowercased(),
              host.hasSuffix("youtube.com") || host.hasSuffix("youtube-nocookie.com") else {
            return
        }

        var videoID = ""
        if let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let value = components.queryItems?.first(where: { $0.name == "v" })?.value {
            videoID = value
        }
        if videoID.isEmpty {
            for prefix in ["/shorts/", "/embed/", "/live/", "/v/"] where url.path.hasPrefix(prefix) {
                videoID = String(url.path.dropFirst(prefix.count).split(separator: "/").first ?? "")
                break
            }
        }
        if !videoID.isEmpty {
            resolveYouTube(videoID)
        }
    }

    /// Asks the page detector to seek the active <video> to the last saved
    /// position. The JS side retries for a few seconds because the player may
    /// not exist yet when `didFinish` fires.
    func restoreVideoProgress() {
        guard settings.videoResume, !isPrivate else { return }
        let page = webView.url?.absoluteString ?? urlString
        guard let progress = AppServices.shared.database.progress(forPage: page),
              progress.time > 5, progress.duration > 0 else { return }
        let seconds = min(progress.time, progress.duration - 5)
        let js = "setTimeout(function(){ if (window.__pbResumeVideo) { window.__pbResumeVideo(\(seconds)); } }, 1200);"
        evaluate(js)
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
        case "PBMediaBridge":
            media.ingest(message.body)
            if media.hasDownloadable {
                objectWillChange.send()
            }
        case "PBPopupGesture":
            if let number = message.body as? NSNumber {
                lastGestureAt = number.doubleValue / 1000.0
            }
        case "PBCredentialBridge":
            handleCredentialMessage(message.body)
        default:
            break
        }
    }

    private func handleCredentialMessage(_ body: Any) {
        guard let text = body as? String,
              let data = text.data(using: .utf8),
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }
        let type = payload["type"] as? String ?? ""
        let host = (payload["host"] as? String)?.lowercased()
            ?? URL(string: urlString)?.host
            ?? ""

        switch type {
        case "login-form":
            if !hasLoginForm { hasLoginForm = true }
        case "credentials":
            guard settings.savePasswords, !isPrivate else { return }
            let username = payload["username"] as? String ?? ""
            let password = payload["password"] as? String ?? ""
            guard !password.isEmpty else { return }
            browser?.services.passwords.offerSave(host: host,
                                                  username: username,
                                                  password: password)
        default:
            break
        }
    }

    /// Fills the visible login form through the injected helper.
    func fillCredential(_ credential: SavedCredential) {
        guard let username = Self.jsLiteral(credential.username),
              let password = Self.jsLiteral(credential.password) else { return }
        evaluate("window.__pbPasswordFill && window.__pbPasswordFill(\(username), \(password));")
    }

    private static func jsLiteral(_ value: String) -> String? {
        guard let data = try? JSONEncoder().encode(value) else { return nil }
        return String(data: data, encoding: .utf8)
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
