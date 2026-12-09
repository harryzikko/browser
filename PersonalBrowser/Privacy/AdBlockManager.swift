import Foundation
import WebKit
import Combine

/// Owns the compiled WKContentRuleLists.
///
/// Rule JSON lives in the app bundle (`Resources/rules`) and is compiled once
/// at launch. `ResourceUpdater` can install newer copies, which are picked up
/// on the next launch (the identifier embeds the file hash, so WebKit compiles
/// the new list instead of returning a stale cache entry).
///
/// Lists are compiled separately: EasyList (ads), EasyList element hiding,
/// EasyPrivacy (trackers), and the no-image/no-script lists. Splitting them
/// means a rejected rule in one list cannot take the others down.
final class AdBlockManager: ObservableObject {
    enum Category: String, CaseIterable {
        case ads, cosmetic, privacy, noImages, noScripts

        var fileName: String {
            switch self {
            case .ads: return "easylist"
            case .cosmetic: return "easylist_cosmetic"
            case .privacy: return "easyprivacy"
            case .noImages: return "no_images"
            case .noScripts: return "no_scripts"
            }
        }

        var title: String {
            switch self {
            case .ads: return "EasyList"
            case .cosmetic: return "EasyList ẩn phần tử"
            case .privacy: return "EasyPrivacy"
            case .noImages: return "Chặn ảnh"
            case .noScripts: return "Chặn script"
            }
        }
    }

    @Published private(set) var isReady = false
    @Published private(set) var allowlist: Set<String> = []
    @Published private(set) var revision = 0
    @Published private(set) var totalRules = 0
    @Published private(set) var generated = ""
    @Published private(set) var lastError: String?
    @Published private(set) var loadedCategories: Set<String> = []

    private var lists: [Category: WKContentRuleList] = [:]
    private var compiling = false
    private var generation = 0
    private var pendingCompletions: [() -> Void] = []
    private let allowlistKey = "pb.adblock.allowlist"

    /// Called on the main queue after every list finishes compiling so live
    /// tabs can pick up the new set without a relaunch.
    var onListsChanged: (() -> Void)?

    init() {
        let stored = UserDefaults.standard.stringArray(forKey: allowlistKey) ?? []
        allowlist = Set(stored)
        loadManifest()
    }

    // MARK: Manifest

    private struct Manifest: Decodable {
        struct Entry: Decodable {
            let file: String
            let source: String
            let rules: Int
        }
        let generated: String
        let lists: [Entry]
    }

    private func loadManifest() {
        guard let text = ResourceStore.text(name: "manifest", ext: "json", bundleSubdir: "rules"),
              let data = text.data(using: .utf8),
              let manifest = try? JSONDecoder().decode(Manifest.self, from: data) else {
            return
        }
        generated = manifest.generated
        let grouped = Dictionary(grouping: manifest.lists, by: \.file)
        totalRules = ["easylist.json", "easylist_cosmetic.json", "easyprivacy.json"]
            .reduce(0) { $0 + (grouped[$1]?.first?.rules ?? 0) }
    }

    // MARK: Compilation

    func compile(completion: (() -> Void)? = nil) {
        if isReady {
            completion?()
            return
        }
        if compiling {
            if let completion { pendingCompletions.append(completion) }
            return
        }
        compiling = true
        let runGeneration = generation

        guard let store = WKContentRuleListStore.default() else {
            compiling = false
            completion?()
            return
        }

        // Compile in two waves: ads + the small lists first so the shield is
        // usable quickly, then the two large secondary lists. This keeps the
        // peak memory of five 50k-rule parses off the launch path.
        let primaryOrder: [Category] = [.ads, .noImages, .noScripts]
        var primaryRemaining = primaryOrder.count

        func compile(_ category: Category, resource: String, completion: @escaping (WKContentRuleList?) -> Void) {
            guard let data = ResourceStore.data(name: resource, ext: "json", bundleSubdir: "rules"),
                  !data.isEmpty else {
                completion(nil)
                return
            }
            let hash = String(ResourceStore.sha256(data).prefix(12))
            let identifier = "pb.rule.\(category.rawValue).\(hash)"

            // A dictionary keeps the encoded list alive; WebKit copies it, but
            // String(contentsOf:) avoids a second Data -> String conversion.
            guard let encoded = String(data: data, encoding: .utf8) else {
                completion(nil)
                return
            }

            store.compileContentRuleList(forIdentifier: identifier, encodedContentRuleList: encoded) { list, error in
                if let error {
                    DispatchQueue.main.async {
                        self.lastError = "\(category.title): \(error.localizedDescription)"
                    }
                    NSLog("[AdBlock] compile \(resource) failed: \(error.localizedDescription)")
                }
                completion(list)
            }
        }

        for category in primaryOrder {
            compile(category, resource: category.fileName) { [weak self] list in
                guard let self else { return }
                DispatchQueue.main.async {
                    guard self.generation == runGeneration else { return }
                    if let list {
                        self.lists[category] = list
                        self.loadedCategories.insert(category.rawValue)
                    }
                    primaryRemaining -= 1
                    guard primaryRemaining == 0 else { return }

                    self.isReady = true
                    // The big EasyList compile can fail on a rule WebKit
                    // rejects; fall back to the small built-in list so the
                    // shield is never silently off.
                    if self.lists[.ads] == nil {
                        self.compileFallbackAds(store: store, generation: runGeneration)
                    }
                    self.onListsChanged?()
                    completion?()
                    let pending = self.pendingCompletions
                    self.pendingCompletions.removeAll()
                    pending.forEach { $0() }

                    for secondary in [Category.cosmetic, .privacy] {
                        compile(secondary, resource: secondary.fileName) { [weak self] list in
                            guard let self else { return }
                            DispatchQueue.main.async {
                                guard self.generation == runGeneration else { return }
                                if let list {
                                    self.lists[secondary] = list
                                    self.loadedCategories.insert(secondary.rawValue)
                                }
                                self.onListsChanged?()
                            }
                        }
                    }
                }
            }
        }
    }

    /// Re-reads every rule file and recompiles. Used after the updater installs
    /// a new EasyList; the old generation's in-flight compiles are ignored.
    func reload(completion: (() -> Void)? = nil) {
        generation += 1
        lists.removeAll()
        loadedCategories.removeAll()
        lastError = nil
        isReady = false
        compiling = false
        pendingCompletions.removeAll()
        compile(completion: completion)
    }

    private func compileFallbackAds(store: WKContentRuleListStore, generation runGeneration: Int) {
        guard let data = ResourceStore.data(name: "ads_core", ext: "json", bundleSubdir: "rules"),
              let encoded = String(data: data, encoding: .utf8) else { return }
        let hash = String(ResourceStore.sha256(data).prefix(12))
        store.compileContentRuleList(forIdentifier: "pb.rule.ads.fallback.\(hash)",
                                     encodedContentRuleList: encoded) { [weak self] list, error in
            DispatchQueue.main.async {
                guard let self, self.generation == runGeneration else { return }
                if let list {
                    self.lists[.ads] = list
                    self.loadedCategories.insert(Category.ads.rawValue)
                    self.onListsChanged?()
                } else if let error {
                    NSLog("[AdBlock] fallback compile failed: \(error.localizedDescription)")
                }
            }
        }
    }

    // MARK: Allowlist (shield off for a site)

    func isAllowed(_ host: String) -> Bool {
        allowlist.contains(host.lowercased())
    }

    /// True when the site is not on the allowlist and ad blocking is enabled.
    func isProtecting(host: String, settings: SettingsStore) -> Bool {
        settings.blockAds && !host.isEmpty && !isAllowed(host)
    }

    func setAllowed(_ allowed: Bool, host: String) {
        let key = host.lowercased()
        if allowed { allowlist.insert(key) } else { allowlist.remove(key) }
        UserDefaults.standard.set(Array(allowlist), forKey: allowlistKey)
        revision += 1
    }

    func clearAllowlist() {
        allowlist.removeAll()
        UserDefaults.standard.removeObject(forKey: allowlistKey)
        revision += 1
    }

    // MARK: Application

    /// Rebuilds the rule list set attached to a user content controller.
    /// Cheap enough to call on every main-frame navigation.
    func apply(to controller: WKUserContentController, host: String, settings: SettingsStore) {
        var desired: [WKContentRuleList] = []

        if !isAllowed(host) {
            if settings.blockAds {
                if let ads = lists[.ads] { desired.append(ads) }
                if let cosmetic = lists[.cosmetic] { desired.append(cosmetic) }
                if let privacy = lists[.privacy] { desired.append(privacy) }
            }
            if settings.blockImages, let noImages = lists[.noImages] { desired.append(noImages) }
            if settings.blockScripts, let noScripts = lists[.noScripts] { desired.append(noScripts) }
        }

        controller.removeAllContentRuleLists()
        for list in desired {
            controller.add(list)
        }
    }
}
