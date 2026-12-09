import SwiftUI

struct HistoryView: View {
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var database = AppServices.shared.database

    @State private var query = ""
    @State private var confirmClear = false

    private var entries: [HistoryEntry] {
        let history = database.history
        guard !query.isEmpty else { return history }
        let lowered = query.lowercased()
        return history.filter {
            $0.title.lowercased().contains(lowered) || $0.url.lowercased().contains(lowered)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if entries.isEmpty {
                    emptyState
                } else {
                    List {
                        ForEach(entries) { entry in
                            Button {
                                open(entry.url)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(entry.title.isEmpty ? entry.url : entry.title)
                                        .font(.system(size: 14))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Text(entry.url)
                                        .font(.system(size: 11))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    database.removeHistory(entry)
                                } label: {
                                    Label("Xoá", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Lịch sử")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, prompt: "Tìm trong lịch sử")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
                ToolbarItem(placement: .topBarLeading) {
                    Button(role: .destructive) {
                        confirmClear = true
                    } label: {
                        Image(systemName: "trash")
                    }
                    .disabled(database.history.isEmpty)
                }
            }
            .confirmationDialog("Xoá toàn bộ lịch sử?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Xoá tất cả", role: .destructive) {
                    database.clearHistory()
                }
                Button("Huỷ", role: .cancel) {}
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            Image(systemName: "clock")
                .font(.system(size: 36))
                .foregroundStyle(.secondary)
            Text("Chưa có lịch sử")
                .font(.headline)
            Text("Các trang bạn mở sẽ xuất hiện ở đây.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func open(_ url: String) {
        browser.openInNewTab(url, privateMode: false, select: true)
        dismiss()
    }
}

struct BookmarksView: View {
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var database = AppServices.shared.database
    @State private var query = ""

    private var bookmarks: [Bookmark] {
        guard !query.isEmpty else { return database.bookmarks }
        let lowered = query.lowercased()
        return database.bookmarks.filter {
            $0.title.lowercased().contains(lowered) || $0.url.lowercased().contains(lowered)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if bookmarks.isEmpty {
                    VStack(spacing: 10) {
                        Image(systemName: "bookmark")
                            .font(.system(size: 36))
                            .foregroundStyle(.secondary)
                        Text("Chưa có dấu trang")
                            .font(.headline)
                        Text("Mở menu của trang và chọn “Thêm dấu trang”.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    List {
                        ForEach(bookmarks) { bookmark in
                            Button {
                                browser.openInNewTab(bookmark.url, privateMode: false, select: true)
                                dismiss()
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(bookmark.title.isEmpty ? bookmark.url : bookmark.title)
                                        .font(.system(size: 14))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Text(bookmark.url)
                                        .font(.system(size: 11))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    database.removeBookmark(bookmark)
                                } label: {
                                    Label("Xoá", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Dấu trang")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $query, prompt: "Tìm dấu trang")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
        }
    }
}

struct DownloadsView: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var database = AppServices.shared.database
    @ObservedObject private var downloads = AppServices.shared.downloads

    var body: some View {
        NavigationStack {
            List {
                if !visibleDownloads.isEmpty {
                    Section("Đang xử lý") {
                        ForEach(visibleDownloads) { item in
                            DownloadRow(item: item) {
                                downloads.cancel(item)
                            }
                        }
                    }
                }

                Section("Đã tải") {
                    if database.downloads.isEmpty {
                        Text("Chưa có tệp nào. Mở bảng Phương tiện trên trang có video để tải.")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(database.downloads) { file in
                            HStack(spacing: 10) {
                                Image(systemName: icon(for: file))
                                    .font(.system(size: 17))
                                    .foregroundStyle(Theme.accent)
                                    .frame(width: 24)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(file.title)
                                        .font(.system(size: 13, weight: .medium))
                                        .lineLimit(1)
                                    Text("\(formattedSize(file.sizeBytes)) · \(file.kind.uppercased())")
                                        .font(.system(size: 10))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                ShareLink(item: file.localURL) {
                                    Image(systemName: "square.and.arrow.up")
                                }
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    database.removeDownload(file)
                                } label: {
                                    Label("Xoá", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Tải xuống")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
        }
    }

    /// Active downloads plus finished ones that carry a warning (e.g. the
    /// sound could not be joined), so the caveat stays readable after the fact.
    private var visibleDownloads: [MediaDownload] {
        downloads.items.filter { item in
            if item.state == .finished { return item.warningText != nil }
            return item.state != .cancelled
        }
    }

    private func icon(for file: DownloadedFile) -> String {
        switch file.kind.lowercased() {
        case "mp4", "ts", "mov": return "film"
        case "mp3", "aac", "m4a": return "music.note"
        default: return "doc"
        }
    }

    private func formattedSize(_ bytes: Int64) -> String {
        let formatter = ByteCountFormatter()
        formatter.countStyle = .file
        return formatter.string(fromByteCount: bytes)
    }
}

struct PlaylistView: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var database = AppServices.shared.database
    @State private var playing: PlayTarget?

    var body: some View {
        NavigationStack {
            Group {
                if database.playlist.isEmpty {
                    VStack(spacing: 10) {
                        Image(systemName: "music.note.list")
                            .font(.system(size: 36))
                            .foregroundStyle(.secondary)
                        Text("Danh sách phát trống")
                            .font(.headline)
                        Text("Mở bảng Phương tiện trên trang có video và thêm vào danh sách.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 40)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    List {
                        ForEach(database.playlist) { track in
                            Button {
                                if let url = URL(string: track.url) {
                                    playing = PlayTarget(url: url, title: track.title)
                                }
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: track.kind == "audio" ? "waveform" : "play.rectangle.fill")
                                        .font(.system(size: 16))
                                        .foregroundStyle(Theme.accent)
                                        .frame(width: 24)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(track.title)
                                            .font(.system(size: 14))
                                            .foregroundStyle(.primary)
                                            .lineLimit(1)
                                        Text(track.url)
                                            .font(.system(size: 10))
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                    }
                                }
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    database.removeFromPlaylist(track)
                                } label: {
                                    Label("Xoá", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Danh sách phát")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
            .sheet(item: $playing) { target in
                PlayerSheet(url: target.url, title: target.title)
            }
        }
    }
}
