import Foundation
import WebKit

/// Loads the app's own JS helpers out of the app bundle and registers them on
/// a fresh content controller. Every script here is written for this project.
enum ScriptInjection {
    static let messageHandlerNames = [
        "PBMediaBridge",
        "PBPopupGesture",
        "PBCredentialBridge"
    ]

    static func install(into controller: WKUserContentController, settings: SettingsStore) {
        if let popup = script("pb_popup_gesture") {
            controller.addUserScript(WKUserScript(source: popup,
                                                  injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: false))
        }

        if let night = script("pb_night_mode") {
            let prefix = settings.nightMode ? "window.__pbNightDefault = true;\n" : "window.__pbNightDefault = false;\n"
            controller.addUserScript(WKUserScript(source: prefix + night,
                                                  injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: false))
        }

        if let reader = script("pb_readability") {
            controller.addUserScript(WKUserScript(source: reader,
                                                  injectionTime: .atDocumentEnd,
                                                  forMainFrameOnly: true))
        }

        if settings.mediaDetection, let detector = script("pb_media_detect") {
            controller.addUserScript(WKUserScript(source: detector,
                                                  injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: false))
        }

        if let password = script("pb_password") {
            controller.addUserScript(WKUserScript(source: password,
                                                  injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: false))
        }

        if settings.youTubeBackgroundPlayback, let background = script("pb_youtube_background") {
            // Injected into every frame: the script itself only arms on
            // YouTube hosts, which covers embedded players too.
            controller.addUserScript(WKUserScript(source: background,
                                                  injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: false))
        }
    }

    private static var cache: [String: String] = [:]

    /// Reads the injected helper from the update directory first, then the
    /// bundle. `ResourceUpdater` calls `invalidateCache()` after installing a
    /// new script so tabs opened afterwards use it.
    static func script(_ name: String) -> String? {
        if let cached = cache[name] { return cached }
        guard let contents = ResourceStore.text(name: name, ext: "js", bundleSubdir: "js") else {
            NSLog("[ScriptInjection] missing script \(name).js")
            return nil
        }
        cache[name] = contents
        return contents
    }

    static func invalidateCache() {
        cache.removeAll()
    }
}

final class ScriptMessageRouter: NSObject, WKScriptMessageHandler {
    weak var tab: Tab?

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        tab?.handleScriptMessage(message)
    }
}

enum WebViewPool {
    static let sharedProcessPool = WKProcessPool()
    static let privateProcessPool = WKProcessPool()
}
