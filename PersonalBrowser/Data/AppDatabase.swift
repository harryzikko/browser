import Foundation
import Combine

/// Lightweight JSON-backed store. Browser data is small enough that synchronous
/// atomic writes on the main thread are cheap and avoid an async persistence
/// layer that would add failure modes with no benefit here.
final class AppDatabase: ObservableObject {
    @Published private(set) var history: [HistoryEntry] = []
    @Published private(set) var bookmarks: [Bookmark] = []
    @Published private(set) var speedDials: [SpeedDial] = []
    @Published private(set) var downloads: [DownloadedFile] = []
    @Published private(set) var playlist: [PlaylistTrack] = []
    @Published private(set) var videoProgress: [VideoProgress] = []

    private let folder: URL
    private let historyLimit = 600
    private let progressLimit = 300

    static let documentsDirectory: URL = {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    }()

    static let downloadsDirectory: URL = {
        let url = documentsDirectory.appendingPathComponent("Downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        folder = base.appendingPathComponent("PersonalBrowser", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

        history = load("history.json", as: [HistoryEntry].self) ?? []
        bookmarks = load("bookmarks.json", as: [Bookmark].self) ?? []
        speedDials = load("speeddials.json", as: [SpeedDial].self) ?? []
        downloads = load("downloads.json", as: [DownloadedFile].self) ?? []
        playlist = load("playlist.json", as: [PlaylistTrack].self) ?? []
        videoProgress = load("progress.json", as: [VideoProgress].self) ?? []

        if speedDials.isEmpty {
            speedDials = Self.defaultSpeedDials()
            save(speedDials, "speeddials.json")
        }
        pruneMissingDownloads()
    }

    // MARK: History

    func recordVisit(url: String, title: String) {
        guard !url.isEmpty, !url.hasPrefix("about:"), !url.hasPrefix("data:") else { return }
        if let first = history.first, first.url == url {
            return
        }
        var entries = history
        entries.removeAll { $0.url == url }
        entries.insert(HistoryEntry(url: url, title: title.isEmpty ? url : title), at: 0)
        if entries.count > historyLimit { entries.removeLast(entries.count - historyLimit) }
        history = entries
        save(entries, "history.json")
    }

    func clearHistory() {
        history = []
        save(history, "history.json")
    }

    func removeHistory(_ entry: HistoryEntry) {
        history.removeAll { $0.id == entry.id }
        save(history, "history.json")
    }

    // MARK: Bookmarks

    func isBookmarked(url: String) -> Bool {
        bookmarks.contains { $0.url == url }
    }

    func toggleBookmark(url: String, title: String) {
        if let index = bookmarks.firstIndex(where: { $0.url == url }) {
            bookmarks.remove(at: index)
        } else if !url.isEmpty {
            bookmarks.insert(Bookmark(url: url, title: title.isEmpty ? url : title), at: 0)
        }
        save(bookmarks, "bookmarks.json")
    }

    func removeBookmark(_ bookmark: Bookmark) {
        bookmarks.removeAll { $0.id == bookmark.id }
        save(bookmarks, "bookmarks.json")
    }

    /// Merges an imported bookmark file; existing URLs are left untouched.
    @discardableResult
    func importBookmarks(_ items: [BookmarkImporter.Item]) -> (added: Int, skipped: Int) {
        var seen = Set(bookmarks.map(\.url))
        var added = 0
        var skipped = 0
        for item in items {
            guard let scheme = URL(string: item.url)?.scheme?.lowercased(),
                  scheme == "http" || scheme == "https" else {
                skipped += 1
                continue
            }
            if seen.contains(item.url) {
                skipped += 1
                continue
            }
            seen.insert(item.url)
            bookmarks.append(Bookmark(url: item.url,
                                      title: item.title.isEmpty ? item.url : item.title))
            added += 1
        }
        if added > 0 { save(bookmarks, "bookmarks.json") }
        return (added, skipped)
    }

    // MARK: Speed dials

    func addSpeedDial(title: String, url: String) {
        let nextOrder = (speedDials.map(\.order).max() ?? 0) + 1
        speedDials.append(SpeedDial(title: title, url: url, iconURL: Self.faviconURL(for: url), order: nextOrder))
        reorderSpeedDials()
    }

    func updateSpeedDial(_ dial: SpeedDial) {
        guard let index = speedDials.firstIndex(where: { $0.id == dial.id }) else { return }
        speedDials[index] = dial
        save(speedDials, "speeddials.json")
    }

    func removeSpeedDial(_ dial: SpeedDial) {
        speedDials.removeAll { $0.id == dial.id }
        save(speedDials, "speeddials.json")
    }

    private func reorderSpeedDials() {
        for index in speedDials.indices {
            speedDials[index].order = index
        }
        save(speedDials, "speeddials.json")
    }

    // MARK: Downloads

    func addDownload(_ file: DownloadedFile) {
        downloads.insert(file, at: 0)
        save(downloads, "downloads.json")
    }

    func removeDownload(_ file: DownloadedFile) {
        try? FileManager.default.removeItem(at: file.localURL)
        downloads.removeAll { $0.id == file.id }
        save(downloads, "downloads.json")
    }

    private func pruneMissingDownloads() {
        let existing = downloads.filter { FileManager.default.fileExists(atPath: $0.localURL.path) }
        if existing.count != downloads.count {
            downloads = existing
            save(downloads, "downloads.json")
        }
    }

    // MARK: Playlist

    func addToPlaylist(title: String, url: String, referer: String?, kind: String, duration: Double) {
        if playlist.contains(where: { $0.url == url }) { return }
        playlist.insert(PlaylistTrack(title: title, url: url, referer: referer, kind: kind, duration: duration), at: 0)
        save(playlist, "playlist.json")
    }

    func removeFromPlaylist(_ track: PlaylistTrack) {
        playlist.removeAll { $0.id == track.id }
        save(playlist, "playlist.json")
    }

    // MARK: Video progress

    func recordVideoProgress(url: String, pageURL: String, title: String,
                             time: Double, duration: Double) {
        guard !url.isEmpty, duration > 20, time > 3, time < duration - 4 else { return }
        var entries = videoProgress
        entries.removeAll { $0.url == url }
        entries.insert(VideoProgress(url: url, pageURL: pageURL, title: title,
                                     time: time, duration: duration), at: 0)
        if entries.count > progressLimit { entries.removeLast(entries.count - progressLimit) }
        videoProgress = entries
        save(entries, "progress.json")
    }

    func progress(forSource url: String) -> VideoProgress? {
        videoProgress.first { $0.url == url }
    }

    /// Most recent progress recorded for any video on a page.
    func progress(forPage pageURL: String) -> VideoProgress? {
        videoProgress.first { $0.pageURL == pageURL }
    }

    func clearVideoProgress() {
        videoProgress = []
        save(videoProgress, "progress.json")
    }

    // MARK: Helpers

    static func faviconURL(for urlString: String) -> String? {
        guard let host = URL(string: urlString)?.host, !host.isEmpty else { return nil }
        return "https://icons.duckduckgo.com/ip3/\(host).ico"
    }

    private func load<T: Decodable>(_ fileName: String, as type: T.Type) -> T? {
        let url = folder.appendingPathComponent(fileName)
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    private func save<T: Encodable>(_ value: T, _ fileName: String) {
        let url = folder.appendingPathComponent(fileName)
        guard let data = try? JSONEncoder().encode(value) else { return }
        try? data.write(to: url, options: [.atomic])
    }

    static func defaultSpeedDials() -> [SpeedDial] {
        let seeds: [(String, String)] = [
            ("YouTube", "https://m.youtube.com"),
            ("Facebook", "https://m.facebook.com"),
            ("Cốc Cốc", "https://coccoc.com"),
            ("VnExpress", "https://vnexpress.net"),
            ("Thanh Niên", "https://thanhnien.vn"),
            ("24h", "https://www.24h.com.vn"),
            ("Instagram", "https://www.instagram.com"),
            ("Google", "https://www.google.com")
        ]
        return seeds.enumerated().map { index, item in
            SpeedDial(title: item.0, url: item.1, iconURL: faviconURL(for: item.1), order: index)
        }
    }
}
