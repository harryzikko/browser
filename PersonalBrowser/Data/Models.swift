import Foundation

struct HistoryEntry: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var url: String
    var title: String
    var visitedAt: Date = Date()
}

struct Bookmark: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var url: String
    var title: String
    var createdAt: Date = Date()
}

struct SpeedDial: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var title: String
    var url: String
    var iconURL: String?
    var order: Int = 0
}

struct DownloadedFile: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var title: String
    var fileName: String
    var sourceURL: String
    var sizeBytes: Int64 = 0
    var createdAt: Date = Date()
    var kind: String = "file"

    var localURL: URL {
        AppDatabase.downloadsDirectory.appendingPathComponent(fileName)
    }
}

struct PlaylistTrack: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var title: String
    var url: String
    var referer: String?
    var kind: String = "video"
    var duration: Double = 0
    var addedAt: Date = Date()
}

struct ClosedTabRecord: Identifiable, Hashable {
    let id = UUID()
    let title: String
    let url: String
    let closedAt = Date()
}

struct Suggestion: Identifiable, Hashable {
    enum Kind: Hashable {
        case history
        case bookmark
        case search
    }

    let id = UUID()
    let text: String
    let detail: String?
    let kind: Kind
    let target: String
}
