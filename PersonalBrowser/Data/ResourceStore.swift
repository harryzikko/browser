import Foundation
import CryptoKit

/// Resolves bundled resources (JS helpers, content-rule JSON) with an optional
/// newer copy downloaded by `ResourceUpdater` into Application Support.
///
/// Lookup order: updated copy -> bundled copy. Scripts and rules therefore keep
/// working after a failed or partial update.
enum ResourceStore {
    static let updatesDirectory: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base
            .appendingPathComponent("PersonalBrowser", isDirectory: true)
            .appendingPathComponent("updates", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()

    static func url(name: String, ext: String, bundleSubdir: String? = nil) -> URL? {
        let updated = updatesDirectory.appendingPathComponent("\(name).\(ext)")
        if FileManager.default.fileExists(atPath: updated.path) {
            return updated
        }
        return Bundle.main.url(forResource: name, withExtension: ext, subdirectory: bundleSubdir)
    }

    static func data(name: String, ext: String, bundleSubdir: String? = nil) -> Data? {
        guard let url = url(name: name, ext: ext, bundleSubdir: bundleSubdir) else { return nil }
        return try? Data(contentsOf: url)
    }

    static func text(name: String, ext: String, bundleSubdir: String? = nil) -> String? {
        guard let data = data(name: name, ext: ext, bundleSubdir: bundleSubdir) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func isUpdated(name: String, ext: String) -> Bool {
        FileManager.default.fileExists(
            atPath: updatesDirectory.appendingPathComponent("\(name).\(ext)").path)
    }

    /// Writes atomically so a half-downloaded script can never be injected.
    @discardableResult
    static func install(data: Data, name: String, ext: String) throws -> URL {
        let destination = updatesDirectory.appendingPathComponent("\(name).\(ext)")
        let temporary = updatesDirectory.appendingPathComponent(".\(name).\(ext).tmp")
        try data.write(to: temporary, options: [.atomic])
        if FileManager.default.fileExists(atPath: destination.path) {
            try FileManager.default.removeItem(at: destination)
        }
        try FileManager.default.moveItem(at: temporary, to: destination)
        return destination
    }

    static func removeUpdate(name: String, ext: String) {
        try? FileManager.default.removeItem(
            at: updatesDirectory.appendingPathComponent("\(name).\(ext)"))
    }

    static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
