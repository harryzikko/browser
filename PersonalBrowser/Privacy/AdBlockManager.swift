import Foundation
import WebKit
import Combine

/// Owns the compiled WKContentRuleLists. Rule JSON lives in the app bundle
/// (`Resources/rules`), compiled once at launch, then attached per web view.
final class AdBlockManager: ObservableObject {
    @Published private(set) var isReady = false
    @Published private(set) var allowlist: Set<String> = []
    @Published private(set) var revision = 0

    private var adsList: WKContentRuleList?
    private var noImagesList: WKContentRuleList?
    private var noScriptsList: WKContentRuleList?

    private static let allowlistKey = "pb.adblock.allowlist"

    init() {
        let stored = UserDefaults.standard.stringArray(forKey: Self.allowlistKey) ?? []
        allowlist = Set(stored)
    }

    // MARK: Compilation

    func compile(completion: (() -> Void)? = nil) {
        guard !isReady else {
            completion?()
            return
        }

        let store = WKContentRuleListStore.default()
        guard let store else {
            completion?()
            return
        }

        let group = DispatchGroup()
        var compiled = 0

        func load(_ resource: String, identifier: String, assign: @escaping (WKContentRuleList) -> Void) {
            guard let url = Bundle.main.url(forResource: resource, withExtension: "json", subdirectory: "rules"),
                  let encoded = try? String(contentsOf: url, encoding: .utf8) else {
                return
            }
            group.enter()
            store.compileContentRuleList(forIdentifier: identifier, encodedContentRuleList: encoded) { list, error in
                if let list {
                    assign(list)
                    compiled += 1
                } else if let error {
                    NSLog("[AdBlock] compile \(resource) failed: \(error.localizedDescription)")
                }
                group.leave()
            }
        }

        load("ads_core", identifier: "pb.ads.v1") { [weak self] in self?.adsList = $0 }
        load("no_images", identifier: "pb.noimages.v1") { [weak self] in self?.noImagesList = $0 }
        load("no_scripts", identifier: "pb.noscripts.v1") { [weak self] in self?.noScriptsList = $0 }

        group.notify(queue: .main) { [weak self] in
            guard let self else { return }
            self.isReady = true
            NSLog("[AdBlock] compiled \(compiled) rule lists")
            completion?()
        }
    }

    // MARK: Allowlist (shield off for a site)

    func isAllowed(_ host: String) -> Bool {
        allowlist.contains(host.lowercased())
    }

    func setAllowed(_ allowed: Bool, host: String) {
        let key = host.lowercased()
        if allowed { allowlist.insert(key) } else { allowlist.remove(key) }
        UserDefaults.standard.set(Array(allowlist), forKey: Self.allowlistKey)
        revision += 1
    }

    // MARK: Application

    /// Rebuilds the rule list set attached to a user content controller.
    /// Cheap enough to call on every main-frame navigation.
    func apply(to controller: WKUserContentController, host: String, settings: SettingsStore) {
        var desired: [WKContentRuleList] = []

        if !isAllowed(host) {
            if settings.blockAds, let adsList { desired.append(adsList) }
            if settings.blockImages, let noImagesList { desired.append(noImagesList) }
            if settings.blockScripts, let noScriptsList { desired.append(noScriptsList) }
        }

        controller.removeAllContentRuleLists()
        for list in desired {
            controller.add(list)
        }
    }
}
