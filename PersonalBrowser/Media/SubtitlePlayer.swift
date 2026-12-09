import Foundation
import SwiftUI
import AVKit

// MARK: - Cues

struct SubtitleCue: Hashable {
    let start: Double
    let end: Double
    let text: String
}

enum SubtitleParser {
    /// Parses WebVTT or SubRip text. Returns display-ready cue text with
    /// inline markup and entities decoded.
    static func parse(_ raw: String) -> [SubtitleCue] {
        var text = raw
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        text = text.replacingOccurrences(of: "\r\n", with: "\n")
                   .replacingOccurrences(of: "\r", with: "\n")

        var cues: [SubtitleCue] = []
        let blocks = text.components(separatedBy: "\n\n")

        for block in blocks {
            let lines = block
                .split(separator: "\n", omittingEmptySubsequences: false)
                .map(String.init)
            guard !lines.isEmpty else { continue }

            let first = lines[0].trimmingCharacters(in: .whitespaces)
            if first.hasPrefix("WEBVTT") || first.hasPrefix("NOTE") ||
               first.hasPrefix("STYLE") || first.hasPrefix("REGION") {
                continue
            }

            guard let timingIndex = lines.firstIndex(where: { $0.contains("-->") }) else { continue }
            let timing = lines[timingIndex]
            let parts = timing.components(separatedBy: "-->")
            guard parts.count == 2,
                  let start = parseTimestamp(parts[0]),
                  let end = parseTimestamp(parts[1].split(separator: " ").first.map(String.init) ?? parts[1])
            else { continue }

            let body = lines[(timingIndex + 1)...]
                .joined(separator: "\n")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let cleaned = clean(body)
            if cleaned.isEmpty { continue }

            cues.append(SubtitleCue(start: start, end: max(end, start + 0.2), text: cleaned))
        }

        return cues.sorted { $0.start < $1.start }
    }

    static func parseTimestamp(_ raw: String) -> Double? {
        let value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: ",", with: ".")
        let parts = value.split(separator: ":")
        guard parts.count == 2 || parts.count == 3 else { return nil }
        var seconds = 0.0
        for part in parts {
            guard let number = Double(part) else { return nil }
            seconds = seconds * 60 + number
        }
        return seconds
    }

    private static func clean(_ text: String) -> String {
        var result = text.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
        let entities: [(String, String)] = [
            ("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"),
            ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"),
            ("&nbsp;", " "), ("&lrm;", ""), ("&rlm;", "")
        ]
        for (needle, replacement) in entities {
            result = result.replacingOccurrences(of: needle, with: replacement)
        }
        result = result.replacingOccurrences(of: "&#(\\d+);", with: "", options: .regularExpression)
        return result.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

enum SubtitleFetcher {
    static func load(_ subtitle: MediaSubtitle,
                     referer: String?,
                     completion: @escaping (Result<[SubtitleCue], Error>) -> Void) {
        guard let url = URL(string: subtitle.url) else {
            completion(.failure(URLError(.badURL)))
            return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        request.setValue(CookieBridge.desktopUA, forHTTPHeaderField: "User-Agent")
        if let referer, !referer.isEmpty {
            request.setValue(referer, forHTTPHeaderField: "Referer")
        }
        URLSession.shared.dataTask(with: request) { data, _, error in
            let result: Result<[SubtitleCue], Error>
            if let error {
                result = .failure(error)
            } else if let data, let text = String(data: data, encoding: .utf8) {
                let cues = SubtitleParser.parse(text)
                result = cues.isEmpty ? .failure(URLError(.cannotDecodeContentData)) : .success(cues)
            } else {
                result = .failure(URLError(.cannotDecodeContentData))
            }
            DispatchQueue.main.async { completion(result) }
        }.resume()
    }
}

// MARK: - Player with subtitle overlay

struct SubtitlePlayerView: UIViewControllerRepresentable {
    let url: URL
    let referer: String?
    let cues: [SubtitleCue]
    let showSubtitles: Bool
    let resumeTime: Double
    let onTime: (Double, Double) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        var options: [String: Any] = [:]
        if let referer, !referer.isEmpty {
            options["AVURLAssetHTTPHeaderFieldsKey"] = [
                "Referer": referer,
                "User-Agent": CookieBridge.desktopUA
            ]
        }
        let asset = AVURLAsset(url: url, options: options)
        let player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
        controller.player = player
        controller.allowsPictureInPicturePlayback = true
        controller.updatesNowPlayingInfoCenter = false

        context.coordinator.attach(controller: controller,
                                   player: player,
                                   cues: cues,
                                   showSubtitles: showSubtitles,
                                   onTime: onTime)

        if resumeTime > 3 {
            let time = CMTime(seconds: resumeTime, preferredTimescale: 600)
            player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero)
        }
        player.play()
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        context.coordinator.cues = cues
        context.coordinator.showSubtitles = showSubtitles
        if !showSubtitles {
            context.coordinator.overlayLabel?.text = nil
        }
    }

    static func dismantleUIViewController(_ controller: AVPlayerViewController, coordinator: Coordinator) {
        coordinator.detach()
    }

    final class Coordinator {
        private weak var player: AVPlayer?
        private weak var controller: AVPlayerViewController?
        private var timeObserver: Any?
        private var bubble: UIView?
        var overlayLabel: UILabel?
        var cues: [SubtitleCue] = []
        var showSubtitles = true
        private var onTime: ((Double, Double) -> Void)?
        private var lastReportAt: Double = -10

        func attach(controller: AVPlayerViewController,
                    player: AVPlayer,
                    cues: [SubtitleCue],
                    showSubtitles: Bool,
                    onTime: @escaping (Double, Double) -> Void) {
            self.player = player
            self.controller = controller
            self.cues = cues
            self.showSubtitles = showSubtitles
            self.onTime = onTime

            DispatchQueue.main.async { [weak self] in
                self?.installOverlay(on: controller)
            }

            let interval = CMTime(seconds: 0.25, preferredTimescale: 600)
            timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
                guard let self else { return }
                let seconds = time.seconds
                self.updateOverlay(at: seconds)
                guard let duration = player.currentItem?.duration.seconds,
                      duration.isFinite, duration > 0 else { return }
                if seconds - self.lastReportAt >= 5, seconds > 3 {
                    self.lastReportAt = seconds
                    self.onTime?(seconds, duration)
                }
            }
        }

        func detach() {
            if let timeObserver, let player {
                player.removeTimeObserver(timeObserver)
            }
            timeObserver = nil
            if let player, let duration = player.currentItem?.duration.seconds,
               duration.isFinite, duration > 0 {
                onTime?(player.currentTime().seconds, duration)
            }
            player?.pause()
            onTime = nil
        }

        private func installOverlay(on controller: AVPlayerViewController) {
            guard bubble == nil, let overlay = controller.contentOverlayView else { return }
            let bubble = UIView()
            bubble.translatesAutoresizingMaskIntoConstraints = false
            bubble.backgroundColor = UIColor.black.withAlphaComponent(0.62)
            bubble.layer.cornerRadius = 9
            bubble.clipsToBounds = true
            bubble.isUserInteractionEnabled = false

            let label = UILabel()
            label.translatesAutoresizingMaskIntoConstraints = false
            label.numberOfLines = 0
            label.textAlignment = .center
            label.font = .systemFont(ofSize: 16, weight: .semibold)
            label.textColor = .white

            bubble.addSubview(label)
            overlay.addSubview(bubble)

            NSLayoutConstraint.activate([
                label.leadingAnchor.constraint(equalTo: bubble.leadingAnchor, constant: 10),
                label.trailingAnchor.constraint(equalTo: bubble.trailingAnchor, constant: -10),
                label.topAnchor.constraint(equalTo: bubble.topAnchor, constant: 6),
                label.bottomAnchor.constraint(equalTo: bubble.bottomAnchor, constant: -6),
                bubble.leadingAnchor.constraint(greaterThanOrEqualTo: overlay.leadingAnchor, constant: 20),
                bubble.trailingAnchor.constraint(lessThanOrEqualTo: overlay.trailingAnchor, constant: -20),
                bubble.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
                bubble.bottomAnchor.constraint(equalTo: overlay.safeAreaLayoutGuide.bottomAnchor, constant: -30)
            ])

            self.bubble = bubble
            self.overlayLabel = label
        }

        private func updateOverlay(at seconds: Double) {
            guard showSubtitles else {
                overlayLabel?.text = nil
                return
            }
            let cue = cues.first { seconds >= $0.start && seconds <= $0.end }
            if let cue {
                overlayLabel?.text = cue.text
            } else {
                overlayLabel?.text = nil
            }
        }
    }
}
