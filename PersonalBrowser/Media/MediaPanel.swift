import SwiftUI
import UIKit
import AVKit

struct MediaPanel: View {
    @ObservedObject var tab: Tab
    @ObservedObject var media: MediaStore
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss

    @ObservedObject private var downloads = AppServices.shared.downloads
    @ObservedObject private var database = AppServices.shared.database

    @State private var playing: PlayTarget?

    init(tab: Tab) {
        _tab = ObservedObject(wrappedValue: tab)
        _media = ObservedObject(wrappedValue: tab.media)
    }

    var body: some View {
        NavigationStack {
            Group {
                if media.items.isEmpty {
                    emptyState
                } else {
                    List {
                        if !activeDownloads.isEmpty {
                            Section("Đang tải") {
                                ForEach(activeDownloads) { item in
                                    DownloadRow(item: item, onCancel: { downloads.cancel(item) })
                                }
                            }
                        }

                        Section {
                            ForEach(media.items) { item in
                                MediaItemRow(item: item,
                                             privateMode: tab.isPrivate,
                                             downloads: downloads,
                                             database: database,
                                             onPlay: { source in
                                                 if let url = URL(string: source.url) {
                                                     playing = PlayTarget(url: url, title: item.title)
                                                 }
                                             })
                            }
                        } header: {
                            Text("Tìm thấy \(media.items.count) nguồn phát")
                        } footer: {
                            Text("Một số trang cần gửi kèm Referer — app tự thêm. Video có âm thanh tách rời được ghép tự động khi tải.")
                                .font(.caption2)
                        }
                    }
                }
            }
            .navigationTitle("Phương tiện")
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

    private var activeDownloads: [MediaDownload] {
        downloads.items.filter {
            $0.state == .downloading || $0.state == .queued || $0.state == .merging || $0.state == .failed
                || ($0.state == .finished && $0.warningText != nil)
        }
    }

    private var emptyState: some View {
        VStack(spacing: 14) {
            Image(systemName: "play.slash")
                .font(.system(size: 40))
                .foregroundStyle(.secondary)
            Text("Chưa thấy video hoặc âm thanh nào")
                .font(.headline)
            Text("Phát video trên trang vài giây rồi mở lại bảng này.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 40)
            Button("Tải lại danh sách") {
                media.reset()
                dismiss()
            }
            .buttonStyle(.bordered)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct PlayTarget: Identifiable {
    let id = UUID()
    let url: URL
    let title: String
}

private struct MediaItemRow: View {
    let item: MediaItem
    let privateMode: Bool
    let downloads: DownloadCenter
    let database: AppDatabase
    let onPlay: (MediaSource) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: item.isAudio ? "waveform" : "play.rectangle.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(Theme.accent)
                    .frame(width: 24)

                VStack(alignment: .leading, spacing: 3) {
                    Text(item.title)
                        .font(.system(size: 14, weight: .medium))
                        .lineLimit(2)
                    HStack(spacing: 6) {
                        Text(item.domain)
                            .lineLimit(1)
                        if item.duration > 0 {
                            Text("· \(durationText(item.duration))")
                        }
                        Text("· \(item.sources.count) nguồn")
                    }
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                }

                Spacer(minLength: 0)

                if let best = item.bestSource {
                    Button {
                        database.addToPlaylist(title: item.title,
                                               url: best.url,
                                               referer: item.referer,
                                               kind: item.type,
                                               duration: item.duration)
                    } label: {
                        Image(systemName: "text.badge.plus")
                            .font(.system(size: 15))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Thêm vào danh sách phát")
                }
            }

            if item.sources.isEmpty {
                Text("Không tìm thấy liên kết tải trực tiếp.")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            } else {
                ForEach(item.sources) { source in
                    sourceRow(source)
                }
            }
        }
        .padding(.vertical, 4)
    }

    private func sourceRow(_ source: MediaSource) -> some View {
        HStack(spacing: 8) {
            Text(source.displayTitle)
                .font(.system(size: 11, weight: .semibold))
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .background(Color(uiColor: .tertiarySystemFill), in: Capsule())

            if source.audioUrl != nil {
                Image(systemName: "waveform")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("Có âm thanh tách rời, sẽ ghép khi tải")
            }

            Spacer(minLength: 0)

            Button {
                onPlay(source)
            } label: {
                Image(systemName: "play.fill")
                    .font(.system(size: 13))
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Phát")

            Button {
                PageShare.copyToClipboard(source.url)
            } label: {
                Image(systemName: "doc.on.doc")
                    .font(.system(size: 13))
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Chép liên kết")

            Button {
                if let best = item.sources.first(where: { $0.id == source.id }) ?? item.bestSource {
                    downloads.download(source: best,
                                       title: item.title,
                                       referer: item.referer,
                                       privateMode: privateMode)
                }
            } label: {
                Image(systemName: "arrow.down.circle.fill")
                    .font(.system(size: 15))
            }
            .buttonStyle(.borderless)
            .disabled(downloads.isActive(for: source.url))
            .accessibilityLabel("Tải xuống")
        }
    }

    private func durationText(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds > 0 else { return "" }
        let total = Int(seconds)
        let h = total / 3600
        let m = (total % 3600) / 60
        let s = total % 60
        if h > 0 { return String(format: "%d:%02d:%02d", h, m, s) }
        return String(format: "%d:%02d", m, s)
    }
}

struct DownloadRow: View {
    @ObservedObject var item: MediaDownload
    let onCancel: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(item.title)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                Spacer()
                Text(item.state.label)
                    .font(.system(size: 11))
                    .foregroundStyle(stateColor)
            }
            if item.state == .downloading || item.state == .queued || item.state == .merging {
                ProgressView(value: item.progress)
                    .progressViewStyle(.linear)
                    .tint(Theme.accent)
            }
            if let warning = item.warningText {
                Text(warning)
                    .font(.system(size: 10))
                    .foregroundStyle(.orange)
                    .lineLimit(2)
            }
            if let error = item.errorText {
                Text(error)
                    .font(.system(size: 10))
                    .foregroundStyle(.red)
                    .lineLimit(2)
            }
            if item.state == .downloading || item.state == .merging {
                Button("Huỷ", role: .destructive, action: onCancel)
                    .font(.system(size: 11))
            }
        }
        .padding(.vertical, 2)
    }

    private var stateColor: Color {
        switch item.state {
        case .finished: return .green
        case .failed: return .red
        case .cancelled: return .secondary
        default: return .secondary
        }
    }
}

struct PlayerSheet: View {
    let url: URL
    let title: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PlayerRepresentable(url: url)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Đóng") { dismiss() }
                    }
                }
        }
    }
}

private struct PlayerRepresentable: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        let player = AVPlayer(url: url)
        controller.player = player
        controller.allowsPictureInPicturePlayback = true
        player.play()
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {}
}
