import Foundation
import Combine

/// Local warning list for phishing/malware hosts, modelled on CocCoc's
/// safe/unsafe domain lists. It is a warning, not a hard block: the user can
/// continue to the site for the current session.
///
/// The bundled list is a dated sample of the public Phishing Army blocklist
/// and can be replaced by `ResourceUpdater` (type "list", name
/// "unsafe_domains") without a rebuild.
final class SafeBrowsing: ObservableObject {
    @Published private(set) var domainCount = 0

    private var unsafeDomains: Set<String> = []
    private var sessionAllowed: Set<String> = []

    init() {
        reload()
    }

    func reload() {
        var set = Set<String>()
        if let text = ResourceStore.text(name: "unsafe_domains", ext: "txt", bundleSubdir: "rules") {
            for line in text.split(separator: "\n") {
                let host = line.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                guard !host.isEmpty, !host.hasPrefix("#") else { continue }
                set.insert(host)
            }
        }
        unsafeDomains = set
        domainCount = set.count
    }

    func isUnsafe(host rawHost: String) -> Bool {
        let host = normalize(rawHost)
        guard !host.isEmpty else { return false }
        if sessionAllowed.contains(host) { return false }

        var labels = host.split(separator: ".")
        while labels.count >= 2 {
            let candidate = labels.joined(separator: ".")
            if unsafeDomains.contains(candidate) { return true }
            labels.removeFirst()
        }
        return false
    }

    func allowForSession(_ host: String) {
        let value = normalize(host)
        if !value.isEmpty { sessionAllowed.insert(value) }
    }

    private func normalize(_ host: String) -> String {
        var value = host.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        if value.hasPrefix("www.") { value.removeFirst(4) }
        if let colon = value.firstIndex(of: ":") {
            value = String(value[..<colon])
        }
        return value
    }
}
