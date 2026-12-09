import Foundation

struct MediaSubtitle: Identifiable, Codable, Hashable {
    var id: String { url }
    var url: String
    var label: String = "Phụ đề"
    var lang: String = ""
    var format: String = "vtt"
}

struct MediaSource: Identifiable, Codable, Hashable {
    var id: String { url }
    var url: String
    var title: String = ""
    var type: String = "video"
    var mimeType: String = ""
    var quality: String = ""
    var audioUrl: String?
    var preferHlsAssembly: Bool = false

    var isHLS: Bool {
        let lowered = url.lowercased()
        return lowered.contains(".m3u8") || mimeType.lowercased().contains("mpegurl") || preferHlsAssembly
    }

    var displayTitle: String {
        if !title.isEmpty { return title }
        if !quality.isEmpty { return quality }
        if isHLS { return "HLS" }
        let ext = (url as NSString).pathExtension.uppercased()
        return ext.isEmpty ? "Nguồn" : ext
    }
}

struct MediaItem: Identifiable, Codable, Hashable {
    var id: String
    var elementId: String
    var type: String
    var title: String
    var pageURL: String
    var frameId: String
    var frameTitle: String
    var referer: String
    var duration: Double
    var time: Double
    var poster: String = ""
    var subtitles: [MediaSubtitle] = []
    var sources: [MediaSource]
    var updatedAt: Date

    var isAudio: Bool { type == "audio" }

    var bestSource: MediaSource? {
        sources.first { !$0.isHLS } ?? sources.first
    }

    var domain: String {
        URL(string: pageURL)?.host?.replacingOccurrences(of: "www.", with: "") ?? pageURL
    }
}
