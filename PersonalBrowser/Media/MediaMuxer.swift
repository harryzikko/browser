import Foundation
import AVFoundation

/// Ghép một tệp hình và một tệp tiếng rời thành một MP4 bằng AVMutableComposition.
/// Không cần ffmpeg: AVFoundation thử remux thẳng (passthrough) trước, nếu codec
/// không hợp container MP4 thì mới chuyển sang re-encode. DRM bị từ chối thẳng.
final class MediaMuxer {
    enum MuxError: LocalizedError {
        case protectedContent
        case unreadable(String)
        case noVideoTrack
        case noAudioTrack
        case compositionFailed
        case exportFailed(String)
        case cancelled

        var errorDescription: String? {
            switch self {
            case .protectedContent: return "Nội dung được bảo vệ (DRM), không ghép được."
            case .unreadable(let what): return "Không đọc được \(what)."
            case .noVideoTrack: return "Luồng tải về không có hình."
            case .noAudioTrack: return "Luồng tải về không có tiếng."
            case .compositionFailed: return "Không tạo được bản ghép."
            case .exportFailed(let reason): return "Không xuất được tệp ghép: \(reason)"
            case .cancelled: return "Đã huỷ ghép."
            }
        }
    }

    private let lock = NSLock()
    private var cancelled = false
    private var session: AVAssetExportSession?
    private var progressSource: DispatchSourceTimer?

    func cancel() {
        lock.lock()
        cancelled = true
        lock.unlock()
        session?.cancelExport()
    }

    private var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelled
    }

    // MARK: Public

    /// Ghép `videoURL` + `audioURL` thành một tệp tại `outputURL` (đuôi .mp4/.mov
    /// tuỳ khả năng của máy). Callback luôn chạy trên main queue.
    func merge(videoURL: URL,
               audioURL: URL,
               outputURL: URL,
               progress: @escaping (Double) -> Void,
               completion: @escaping (Result<URL, Error>) -> Void) {
        Task {
            do {
                let url = try await performMerge(videoURL: videoURL,
                                                 audioURL: audioURL,
                                                 outputURL: outputURL,
                                                 progress: progress)
                await MainActor.run { completion(.success(url)) }
            } catch {
                await MainActor.run { completion(.failure(error)) }
            }
        }
    }

    // MARK: Composition

    private func performMerge(videoURL: URL,
                              audioURL: URL,
                              outputURL: URL,
                              progress: @escaping (Double) -> Void) async throws -> URL {
        let videoAsset = AVURLAsset(url: videoURL)
        let audioAsset = AVURLAsset(url: audioURL)

        let videoProtected = try await videoAsset.load(.hasProtectedContent)
        let audioProtected = try await audioAsset.load(.hasProtectedContent)
        if videoProtected || audioProtected {
            throw MuxError.protectedContent
        }

        let videoDuration = try await videoAsset.load(.duration)
        guard videoDuration.isValid, !videoDuration.isIndefinite else {
            throw MuxError.unreadable("thời lượng video")
        }

        let audioDuration = try await audioAsset.load(.duration)

        guard let sourceVideo = try await videoAsset.loadTracks(withMediaType: .video).first else {
            throw MuxError.noVideoTrack
        }
        guard let sourceAudio = try await audioAsset.loadTracks(withMediaType: .audio).first else {
            throw MuxError.noAudioTrack
        }

        let composition = AVMutableComposition()
        guard let videoTrack = composition.addMutableTrack(withMediaType: .video,
                                                           preferredTrackID: kCMPersistentTrackID_Invalid),
              let audioTrack = composition.addMutableTrack(withMediaType: .audio,
                                                           preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw MuxError.compositionFailed
        }

        let transform = try await sourceVideo.load(.preferredTransform)
        try videoTrack.insertTimeRange(CMTimeRange(start: .zero, duration: videoDuration),
                                       of: sourceVideo,
                                       at: .zero)
        // Giữ metadata xoay của điện thoại, nếu không video quay dọc bị nằm ngang.
        videoTrack.preferredTransform = transform

        // Tiếng có thể ngắn hơn hình một chút; cắt theo hình để không có đuôi lặng.
        let audioLength = (audioDuration.isValid && !audioDuration.isIndefinite
                           && CMTimeCompare(audioDuration, videoDuration) < 0)
            ? audioDuration
            : videoDuration
        try audioTrack.insertTimeRange(CMTimeRange(start: .zero, duration: audioLength),
                                       of: sourceAudio,
                                       at: .zero)

        if isCancelled { throw MuxError.cancelled }
        return try await export(composition, outputURL: outputURL, progress: progress)
    }

    // MARK: Export

    private func export(_ composition: AVComposition,
                        outputURL: URL,
                        progress: @escaping (Double) -> Void) async throws -> URL {
        var lastError: Error?

        // Passthrough trước (nhanh, không mất chất); hỏng thì re-encode.
        for preset in [AVAssetExportPresetPassthrough, AVAssetExportPresetHighestQuality] {
            if isCancelled { throw MuxError.cancelled }
            guard let exportSession = AVAssetExportSession(asset: composition, presetName: preset),
                  let fileType = preferredFileType(for: exportSession) else {
                continue
            }

            let finalURL = uniqueURL(adjustedURL(outputURL, for: fileType))

            exportSession.outputURL = finalURL
            exportSession.outputFileType = fileType
            exportSession.shouldOptimizeForNetworkUse = false
            session = exportSession
            startProgress(exportSession, handler: progress)

            await runExport(exportSession)
            stopProgress()

            switch exportSession.status {
            case .completed:
                return finalURL
            case .cancelled:
                try? FileManager.default.removeItem(at: finalURL)
                throw isCancelled ? MuxError.cancelled : MuxError.exportFailed("bị huỷ")
            default:
                try? FileManager.default.removeItem(at: finalURL)
                lastError = exportSession.error
            }
        }

        if isCancelled { throw MuxError.cancelled }
        throw MuxError.exportFailed(lastError?.localizedDescription ?? "AVFoundation không xuất được tệp.")
    }

    private func runExport(_ exportSession: AVAssetExportSession) async {
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            exportSession.exportAsynchronously {
                continuation.resume()
            }
        }
    }

    private func preferredFileType(for exportSession: AVAssetExportSession) -> AVFileType? {
        let preferred: [AVFileType] = [.mp4, .mov, .m4v]
        for type in preferred where exportSession.supportedFileTypes.contains(type) {
            return type
        }
        return exportSession.supportedFileTypes.first
    }

    private func adjustedURL(_ url: URL, for fileType: AVFileType) -> URL {
        let ext: String
        switch fileType {
        case .mov: ext = "mov"
        case .m4v: ext = "m4v"
        default: ext = "mp4"
        }
        return url.deletingPathExtension().appendingPathExtension(ext)
    }

    /// Never overwrite an existing download: append " 2", " 3", … until free.
    private func uniqueURL(_ url: URL) -> URL {
        let manager = FileManager.default
        guard manager.fileExists(atPath: url.path) else { return url }
        let directory = url.deletingLastPathComponent()
        let base = url.deletingPathExtension().lastPathComponent
        let ext = url.pathExtension
        var index = 2
        while index < 10_000 {
            let candidate = directory
                .appendingPathComponent("\(base) \(index)")
                .appendingPathExtension(ext)
            if !manager.fileExists(atPath: candidate.path) { return candidate }
            index += 1
        }
        return url
    }

    // MARK: Progress

    private func startProgress(_ exportSession: AVAssetExportSession,
                               handler: @escaping (Double) -> Void) {
        stopProgress()
        let source = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "pb.mux.progress"))
        source.schedule(deadline: .now() + .milliseconds(250), repeating: .milliseconds(250))
        source.setEventHandler { [weak exportSession] in
            guard let exportSession else { return }
            handler(Double(exportSession.progress))
        }
        source.resume()
        progressSource = source
    }

    private func stopProgress() {
        progressSource?.cancel()
        progressSource = nil
    }
}
