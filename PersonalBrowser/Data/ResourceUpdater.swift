import Foundation
import Combine

/// Downloads newer JS helpers and content-rule lists from a manifest URL,
/// mirroring CocCoc's `ios_resources_info.json` updater without pointing at
/// their CDN.
///
/// Manifest shape:
/// {
///   "version": 3,
///   "resources": [
///     { "name": "pb_media_detect", "type": "js", "version": 2,
///       "url": "https://example.com/pb_media_detect.js", "sha256": "..." },
///     { "name": "easylist", "type": "rule", "version": 5,
///       "url": "https://example.com/easylist.json", "sha256": "..." }
///   ]
/// }
///
/// A JS resource must carry a sha256; rule lists should too. Files are only
/// written after the hash matches, so a compromised or truncated download can
/// never be injected.
final class ResourceUpdater: ObservableObject {
    struct Manifest: Decodable {
        struct Resource: Decodable {
            let name: String
            let type: String
            let version: Int
            let url: String
            let sha256: String?
        }
        let version: Int?
        let resources: [Resource]
    }

    @Published private(set) var isUpdating = false
    @Published private(set) var statusText = "Chưa kiểm tra"
    @Published private(set) var lastCheck: Date?
    @Published private(set) var installedVersions: [String: Int] = [:]

    private let metaKey = "pb.updates.meta"
    private let lastCheckKey = "pb.updates.lastCheck"
    private let maximumSize = 25 * 1024 * 1024
    private let allowedJS = Set([
        "pb_media_detect", "pb_youtube_background", "pb_readability",
        "pb_night_mode", "pb_popup_gesture", "pb_password", "pb_safety"
    ])
    private let allowedRules = Set([
        "easylist", "easylist_cosmetic", "easyprivacy", "ads_core"
    ])
    private let allowedLists = Set(["unsafe_domains"])

    private static let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .short
        formatter.timeStyle = .short
        return formatter
    }()

    init() {
        loadState()
    }

    private func loadState() {
        if let raw = UserDefaults.standard.dictionary(forKey: metaKey) {
            installedVersions = raw.compactMapValues { ($0 as? NSNumber)?.intValue
                ?? ($0 as? Int) }
        }
        if let stamp = UserDefaults.standard.object(forKey: lastCheckKey) as? Double {
            lastCheck = Date(timeIntervalSince1970: stamp)
            statusText = "Lần cuối: \(Self.dateFormatter.string(from: lastCheck!))"
        }
    }

    func check(urlString: String, completion: (() -> Void)? = nil) {
        guard !isUpdating else {
            completion?()
            return
        }
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed),
              url.scheme?.lowercased() == "https" else {
            statusText = "Cần URL HTTPS của manifest"
            completion?()
            return
        }

        isUpdating = true
        statusText = "Đang kiểm tra…"

        URLSession.shared.dataTask(with: url) { [weak self] data, response, error in
            guard let self else { return }
            if let error {
                DispatchQueue.main.async {
                    self.finish("Lỗi: \(error.localizedDescription)", completion: completion)
                }
                return
            }
            guard let data,
                  data.count < 2 * 1024 * 1024,
                  let manifest = try? JSONDecoder().decode(Manifest.self, from: data) else {
                DispatchQueue.main.async {
                    self.finish("Manifest không hợp lệ", completion: completion)
                }
                return
            }

            let candidates = manifest.resources.filter { self.isAllowed($0) }
            let pending = candidates.filter { resource in
                let ext = self.fileExtension(for: resource.type)
                guard ResourceStore.isUpdated(name: resource.name, ext: ext) else { return true }
                return (self.installedVersions[resource.name] ?? 0) < resource.version
            }

            guard !pending.isEmpty else {
                DispatchQueue.main.async {
                    self.finish("Bộ luật và script đã mới nhất", completion: completion)
                }
                return
            }

            let group = DispatchGroup()
            var updated = 0
            var failures = 0
            let lock = NSLock()

            for resource in pending {
                group.enter()
                self.install(resource) { ok in
                    lock.lock()
                    if ok { updated += 1 } else { failures += 1 }
                    lock.unlock()
                    group.leave()
                }
            }

            group.notify(queue: .main) {
                ScriptInjection.invalidateCache()
                if updated > 0 {
                    self.statusText = "Đã cập nhật \(updated) tài nguyên"
                        + (failures > 0 ? " · \(failures) lỗi" : "")
                } else {
                    self.statusText = failures > 0 ? "Cập nhật thất bại" : "Không có thay đổi"
                }
                self.finish(self.statusText, completion: completion)
            }
        }.resume()
    }

    private func isAllowed(_ resource: Manifest.Resource) -> Bool {
        guard resource.name.range(of: "^[A-Za-z0-9_]+$", options: .regularExpression) != nil else {
            return false
        }
        switch resource.type.lowercased() {
        case "js": return allowedJS.contains(resource.name)
        case "rule", "rules", "json": return allowedRules.contains(resource.name)
        case "list", "txt": return allowedLists.contains(resource.name)
        default: return false
        }
    }

    private func fileExtension(for type: String) -> String {
        switch type.lowercased() {
        case "js": return "js"
        case "list", "txt": return "txt"
        default: return "json"
        }
    }

    private func install(_ resource: Manifest.Resource, completion: @escaping (Bool) -> Void) {
        guard let url = URL(string: resource.url),
              url.scheme?.lowercased() == "https" else {
            completion(false)
            return
        }
        let expectedHash = resource.sha256?.lowercased() ?? ""
        if resource.type.lowercased() == "js" && expectedHash.isEmpty {
            completion(false)
            return
        }

        URLSession.shared.dataTask(with: url) { [weak self] data, _, error in
            guard let self, error == nil, let data,
                  !data.isEmpty, data.count <= self.maximumSize else {
                completion(false)
                return
            }
            let hash = ResourceStore.sha256(data)
            if !expectedHash.isEmpty, hash != expectedHash {
                NSLog("[Updater] hash mismatch for \(resource.name)")
                completion(false)
                return
            }
            let ext = self.fileExtension(for: resource.type)
            do {
                try ResourceStore.install(data: data, name: resource.name, ext: ext)
                DispatchQueue.main.async {
                    self.installedVersions[resource.name] = resource.version
                    UserDefaults.standard.set(self.installedVersions, forKey: self.metaKey)
                }
                completion(true)
            } catch {
                NSLog("[Updater] write \(resource.name) failed: \(error.localizedDescription)")
                completion(false)
            }
        }.resume()
    }

    var hasDownloadedResources: Bool {
        allowedJS.contains { ResourceStore.isUpdated(name: $0, ext: "js") }
            || allowedRules.contains { ResourceStore.isUpdated(name: $0, ext: "json") }
            || allowedLists.contains { ResourceStore.isUpdated(name: $0, ext: "txt") }
    }

    /// Removes every downloaded script/rule/list so the next launch uses the
    /// copy shipped in the app bundle.
    func revertAll() {
        for name in allowedJS { ResourceStore.removeUpdate(name: name, ext: "js") }
        for name in allowedRules { ResourceStore.removeUpdate(name: name, ext: "json") }
        for name in allowedLists { ResourceStore.removeUpdate(name: name, ext: "txt") }
        installedVersions.removeAll()
        UserDefaults.standard.removeObject(forKey: metaKey)
        ScriptInjection.invalidateCache()
        statusText = "Đã quay về bản trong app"
    }

    private func finish(_ text: String, completion: (() -> Void)?) {
        isUpdating = false
        statusText = text
        lastCheck = Date()
        UserDefaults.standard.set(lastCheck!.timeIntervalSince1970, forKey: lastCheckKey)
        completion?()
    }
}
