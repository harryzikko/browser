import Foundation
import Combine

enum SearchEngine: String, CaseIterable, Identifiable, Hashable {
    case google, coccoc, bing, duckduckgo

    var id: String { rawValue }

    var title: String {
        switch self {
        case .google: return "Google"
        case .coccoc: return "Cốc Cốc"
        case .bing: return "Bing"
        case .duckduckgo: return "DuckDuckGo"
        }
    }

    func searchURL(for query: String) -> URL? {
        let allowed = CharacterSet.urlQueryAllowed
            .subtracting(CharacterSet(charactersIn: "&+=?#$"))
        guard let q = query.addingPercentEncoding(withAllowedCharacters: allowed) else {
            return nil
        }
        switch self {
        case .google: return URL(string: "https://www.google.com/search?q=\(q)")
        case .coccoc: return URL(string: "https://coccoc.com/search?query=\(q)")
        case .bing: return URL(string: "https://www.bing.com/search?q=\(q)")
        case .duckduckgo: return URL(string: "https://duckduckgo.com/?q=\(q)")
        }
    }
}

final class SettingsStore: ObservableObject {
    private enum Key {
        static let searchEngine = "pb.searchEngine"
        static let homepage = "pb.homepage"
        static let blockAds = "pb.blockAds"
        static let blockPopups = "pb.blockPopups"
        static let blockImages = "pb.blockImages"
        static let blockScripts = "pb.blockScripts"
        static let nightMode = "pb.nightMode"
        static let mediaDetection = "pb.mediaDetection"
        static let ytBackground = "pb.ytBackground"
        static let desktopSite = "pb.desktopSite"
        static let closeTabsOnExit = "pb.closeTabsOnExit"
        static let privateByDefault = "pb.privateByDefault"
        static let appLock = "pb.appLock"
        static let lockPrivateTabs = "pb.lockPrivateTabs"
        static let downloadOnCellular = "pb.downloadOnCellular"
        static let hlsMaxHeight = "pb.hlsMaxHeight"
        static let autoMerge = "pb.autoMerge"
        static let suggestions = "pb.suggestions"
        static let readerFontSize = "pb.readerFontSize"
        static let videoResume = "pb.videoResume"
        static let subtitlesEnabled = "pb.subtitlesEnabled"
        static let updateURL = "pb.updateURL"
        static let autoUpdateResources = "pb.autoUpdateResources"
        static let safetyWarnings = "pb.safetyWarnings"
        static let savePasswords = "pb.savePasswords"
    }

    private let defaults = UserDefaults.standard

    @Published var searchEngine: SearchEngine {
        didSet { defaults.set(searchEngine.rawValue, forKey: Key.searchEngine) }
    }
    @Published var homepage: String {
        didSet { defaults.set(homepage, forKey: Key.homepage) }
    }
    @Published var blockAds: Bool {
        didSet { defaults.set(blockAds, forKey: Key.blockAds) }
    }
    @Published var blockPopups: Bool {
        didSet { defaults.set(blockPopups, forKey: Key.blockPopups) }
    }
    @Published var blockImages: Bool {
        didSet { defaults.set(blockImages, forKey: Key.blockImages) }
    }
    @Published var blockScripts: Bool {
        didSet { defaults.set(blockScripts, forKey: Key.blockScripts) }
    }
    @Published var nightMode: Bool {
        didSet { defaults.set(nightMode, forKey: Key.nightMode) }
    }
    @Published var mediaDetection: Bool {
        didSet { defaults.set(mediaDetection, forKey: Key.mediaDetection) }
    }
    @Published var youTubeBackgroundPlayback: Bool {
        didSet { defaults.set(youTubeBackgroundPlayback, forKey: Key.ytBackground) }
    }
    @Published var desktopSite: Bool {
        didSet { defaults.set(desktopSite, forKey: Key.desktopSite) }
    }
    @Published var closeTabsOnExit: Bool {
        didSet { defaults.set(closeTabsOnExit, forKey: Key.closeTabsOnExit) }
    }
    @Published var privateByDefault: Bool {
        didSet { defaults.set(privateByDefault, forKey: Key.privateByDefault) }
    }
    @Published var appLockEnabled: Bool {
        didSet { defaults.set(appLockEnabled, forKey: Key.appLock) }
    }
    @Published var lockPrivateTabs: Bool {
        didSet { defaults.set(lockPrivateTabs, forKey: Key.lockPrivateTabs) }
    }
    @Published var downloadOnCellular: Bool {
        didSet { defaults.set(downloadOnCellular, forKey: Key.downloadOnCellular) }
    }
    @Published var hlsMaxHeight: Int {
        didSet { defaults.set(hlsMaxHeight, forKey: Key.hlsMaxHeight) }
    }
    @Published var autoMerge: Bool {
        didSet { defaults.set(autoMerge, forKey: Key.autoMerge) }
    }
    @Published var suggestionsEnabled: Bool {
        didSet { defaults.set(suggestionsEnabled, forKey: Key.suggestions) }
    }
    @Published var readerFontSize: Int {
        didSet { defaults.set(readerFontSize, forKey: Key.readerFontSize) }
    }
    @Published var videoResume: Bool {
        didSet { defaults.set(videoResume, forKey: Key.videoResume) }
    }
    @Published var subtitlesEnabled: Bool {
        didSet { defaults.set(subtitlesEnabled, forKey: Key.subtitlesEnabled) }
    }
    @Published var updateURL: String {
        didSet { defaults.set(updateURL, forKey: Key.updateURL) }
    }
    @Published var autoUpdateResources: Bool {
        didSet { defaults.set(autoUpdateResources, forKey: Key.autoUpdateResources) }
    }
    @Published var safetyWarnings: Bool {
        didSet { defaults.set(safetyWarnings, forKey: Key.safetyWarnings) }
    }
    @Published var savePasswords: Bool {
        didSet { defaults.set(savePasswords, forKey: Key.savePasswords) }
    }

    init() {
        let d = UserDefaults.standard
        func bool(_ key: String, _ fallback: Bool) -> Bool {
            guard d.object(forKey: key) != nil else { return fallback }
            return d.bool(forKey: key)
        }
        func int(_ key: String, _ fallback: Int) -> Int {
            guard d.object(forKey: key) != nil else { return fallback }
            return d.integer(forKey: key)
        }

        searchEngine = SearchEngine(rawValue: d.string(forKey: Key.searchEngine) ?? "") ?? .google
        homepage = d.string(forKey: Key.homepage) ?? "https://coccoc.com"
        blockAds = bool(Key.blockAds, true)
        blockPopups = bool(Key.blockPopups, true)
        blockImages = bool(Key.blockImages, false)
        blockScripts = bool(Key.blockScripts, false)
        nightMode = bool(Key.nightMode, false)
        mediaDetection = bool(Key.mediaDetection, true)
        youTubeBackgroundPlayback = bool(Key.ytBackground, true)
        desktopSite = bool(Key.desktopSite, false)
        closeTabsOnExit = bool(Key.closeTabsOnExit, false)
        privateByDefault = bool(Key.privateByDefault, false)
        appLockEnabled = bool(Key.appLock, false)
        lockPrivateTabs = bool(Key.lockPrivateTabs, false)
        downloadOnCellular = bool(Key.downloadOnCellular, true)
        hlsMaxHeight = int(Key.hlsMaxHeight, 1080)
        autoMerge = bool(Key.autoMerge, true)
        suggestionsEnabled = bool(Key.suggestions, true)
        readerFontSize = int(Key.readerFontSize, 19)
        videoResume = bool(Key.videoResume, true)
        subtitlesEnabled = bool(Key.subtitlesEnabled, true)
        updateURL = d.string(forKey: Key.updateURL) ?? ""
        autoUpdateResources = bool(Key.autoUpdateResources, true)
        safetyWarnings = bool(Key.safetyWarnings, true)
        savePasswords = bool(Key.savePasswords, true)
    }
}
