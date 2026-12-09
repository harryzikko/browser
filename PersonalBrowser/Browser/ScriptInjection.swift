import Foundation
import WebKit

/// Loads the harvested CocCoc scripts + our small helpers out of the app bundle
/// and registers them on a fresh content controller.
enum ScriptInjection {
    static let messageHandlerNames = [
        "CCBRWKMediaAllFramesBridge",
        "CCBRWKMediaMainFrameBridge",
        "CCBRWKMediaPlaybackBridge",
        "ccbrPlaybackSettings",
        "CCBRWebFetchHandler",
        "CCBRWebLogHandler",
        "CCBRPopupGesture"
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

        if settings.mediaDetection, let detector = script("ccbr_wk_media_candidate_detection_v3") {
            controller.addUserScript(WKUserScript(source: detector,
                                                  injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: false))
        }

        if settings.youTubeBackgroundPlayback,
           let background = script("ccbr_wk_media_youtube_background_playback_v2") {
            controller.addUserScript(WKUserScript(source: background,
                                                  injectionTime: .atDocumentStart,
                                                  forMainFrameOnly: true))
        }
    }

    private static var cache: [String: String] = [:]

    static func script(_ name: String) -> String? {
        if let cached = cache[name] { return cached }
        guard let url = Bundle.main.url(forResource: name, withExtension: "js", subdirectory: "js") else {
            NSLog("[ScriptInjection] missing script \(name).js")
            return nil
        }
        guard let contents = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        cache[name] = contents
        return contents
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
