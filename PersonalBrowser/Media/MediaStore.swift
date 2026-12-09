import Foundation
import Combine

/// Receives the payloads posted by `pb_media_detect.js` and keeps a
/// deduplicated list of playable/downloadable media for one tab.
struct ProgressEvent {
    let url: String
    let pageURL: String
    let title: String
    let time: Double
    let duration: Double
}

final class MediaStore: ObservableObject {
    @Published private(set) var items: [MediaItem] = []
    @Published private(set) var lastEvent: String = ""

    /// Raised for "progress" messages from `pb_media_detect.js`.
    var onProgress: ((ProgressEvent) -> Void)?
    /// Raised for "youtube_resolve": the page could not expose direct URLs.
    var onYouTubeResolve: ((String) -> Void)?

    private let limit = 40

    var isEmpty: Bool { items.isEmpty }
    var hasDownloadable: Bool { items.contains { !$0.sources.isEmpty } }

    func reset() {
        if !items.isEmpty {
            items = []
        }
    }

    /// `body` is the JSON string posted from JS.
    func ingest(_ body: Any) {
        guard let text = body as? String,
              let data = text.data(using: .utf8),
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }

        let type = payload["type"] as? String ?? ""
        lastEvent = type

        switch type {
        case "items":
            let rawItems = payload["items"] as? [[String: Any]] ?? []
            merge(rawItems, frameUrl: payload["frameUrl"] as? String ?? "",
                  frameTitle: payload["frameTitle"] as? String ?? "",
                  frameId: payload["frameId"] as? String ?? "")
        case "media_item_removed":
            if let elementId = payload["elementId"] as? String {
                items.removeAll { $0.elementId == elementId }
            }
        case "progress":
            guard let url = payload["url"] as? String, !url.isEmpty else { return }
            onProgress?(ProgressEvent(
                url: url,
                pageURL: payload["pageUrl"] as? String ?? "",
                title: payload["title"] as? String ?? "",
                time: doubleValue(payload["time"]),
                duration: doubleValue(payload["duration"])
            ))
        case "youtube_resolve":
            if let videoID = payload["videoId"] as? String, !videoID.isEmpty {
                onYouTubeResolve?(videoID)
            }
        default:
            break
        }
    }

    private func merge(_ rawItems: [[String: Any]],
                       frameUrl: String,
                       frameTitle: String,
                       frameId: String) {
        guard !rawItems.isEmpty else { return }

        var working = items
        var changed = false

        for raw in rawItems {
            let sources = parseSources(raw["sources"])
            let elementId = raw["elementId"] as? String ?? ""
            let primaryURL = sources.first?.url ?? (raw["url"] as? String) ?? ""
            guard !primaryURL.isEmpty || !elementId.isEmpty else { continue }

            let itemId = elementId.isEmpty ? Self.stableID(primaryURL) : elementId
            let referer = (raw["referer"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? frameUrl

            let item = MediaItem(
                id: itemId,
                elementId: elementId,
                type: (raw["type"] as? String) ?? "video",
                title: cleanTitle((raw["title"] as? String) ?? frameTitle, fallback: primaryURL),
                pageURL: (raw["frameUrl"] as? String) ?? frameUrl,
                frameId: (raw["frameId"] as? String) ?? frameId,
                frameTitle: frameTitle,
                referer: referer,
                duration: doubleValue(raw["duration"]),
                time: doubleValue(raw["time"]),
                poster: (raw["poster"] as? String) ?? "",
                subtitles: parseSubtitles(raw["subtitles"]),
                sources: sources,
                updatedAt: Date()
            )

            if let index = working.firstIndex(where: { $0.id == itemId }) {
                // Newer payload for the same element: refresh sources when present.
                if !sources.isEmpty || working[index].sources.isEmpty {
                    working[index] = item
                    changed = true
                }
            } else {
                working.append(item)
                changed = true
            }
        }

        if changed {
            working.sort { lhs, rhs in
                let lhsOK = !lhs.sources.isEmpty
                let rhsOK = !rhs.sources.isEmpty
                if lhsOK != rhsOK { return lhsOK }
                if lhs.type != rhs.type { return lhs.type == "video" }
                return lhs.updatedAt > rhs.updatedAt
            }
            if working.count > limit {
                working.removeLast(working.count - limit)
            }
            items = working
        }
    }

    /// Replaces the YouTube item with sources resolved by `YouTubeResolver`
    /// (InnerTube IOS/ANDROID clients). The JS adapter still contributes the
    /// item when it can, but SABR pages expose no direct URLs.
    func ingestYouTube(_ result: YouTubeResolver.Result, referer: String) {
        guard !result.sources.isEmpty else { return }
        let itemID = "site-yt-\(result.videoID)"
        let item = MediaItem(
            id: itemID,
            elementId: itemID,
            type: "video",
            title: result.title.isEmpty ? "YouTube" : result.title,
            pageURL: referer,
            frameId: "yt-native",
            frameTitle: "",
            referer: referer,
            duration: result.duration,
            time: 0,
            poster: result.poster,
            subtitles: result.subtitles,
            sources: result.sources,
            updatedAt: Date()
        )

        var working = items
        if let index = working.firstIndex(where: { $0.id == itemID || $0.elementId == itemID }) {
            working[index] = item
        } else {
            working.append(item)
        }
        working.sort { lhs, rhs in
            let lhsOK = !lhs.sources.isEmpty
            let rhsOK = !rhs.sources.isEmpty
            if lhsOK != rhsOK { return lhsOK }
            if lhs.type != rhs.type { return lhs.type == "video" }
            return lhs.updatedAt > rhs.updatedAt
        }
        if working.count > limit {
            working.removeLast(working.count - limit)
        }
        items = working
    }

    private func parseSources(_ value: Any?) -> [MediaSource] {
        guard let array = value as? [[String: Any]] else { return [] }
        var seen = Set<String>()
        var result: [MediaSource] = []

        for raw in array {
            guard let url = raw["url"] as? String, !url.isEmpty else { continue }
            let lowered = url.lowercased()
            if lowered.hasPrefix("blob:") || lowered.hasPrefix("data:video") { continue }
            if seen.contains(url) { continue }
            seen.insert(url)

            result.append(MediaSource(
                url: url,
                title: (raw["title"] as? String) ?? "",
                type: (raw["type"] as? String) ?? "video",
                mimeType: (raw["mimeType"] as? String) ?? "",
                quality: (raw["quality"] as? String) ?? "",
                audioUrl: (raw["audioUrl"] as? String).flatMap { $0.isEmpty ? nil : $0 },
                preferHlsAssembly: boolValue(raw["preferHlsAssembly"])
            ))
        }
        return result
    }

    private func parseSubtitles(_ value: Any?) -> [MediaSubtitle] {
        guard let array = value as? [[String: Any]] else { return [] }
        var seen = Set<String>()
        var result: [MediaSubtitle] = []
        for raw in array {
            guard let url = raw["url"] as? String, !url.isEmpty, !seen.contains(url) else { continue }
            seen.insert(url)
            result.append(MediaSubtitle(
                url: url,
                label: (raw["label"] as? String) ?? "Phụ đề",
                lang: (raw["lang"] as? String) ?? "",
                format: (raw["format"] as? String) ?? "vtt"
            ))
        }
        return result
    }

    private func cleanTitle(_ title: String, fallback: String) -> String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        return URL(string: fallback)?.host ?? "Phương tiện"
    }

    private func doubleValue(_ value: Any?) -> Double {
        if let number = value as? NSNumber { return number.doubleValue }
        if let string = value as? String { return Double(string) ?? 0 }
        return 0
    }

    private func boolValue(_ value: Any?) -> Bool {
        if let boolean = value as? Bool { return boolean }
        if let number = value as? NSNumber { return number.boolValue }
        return false
    }

    private static func stableID(_ url: String) -> String {
        var hash: UInt32 = 5381
        for byte in url.utf8 {
            hash = ((hash << 5) &+ hash) &+ UInt32(byte)
        }
        return "pb-\(String(hash, radix: 36))"
    }
}
