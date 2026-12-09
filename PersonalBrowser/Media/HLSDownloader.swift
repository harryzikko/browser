import Foundation
#if canImport(CommonCrypto)
import CommonCrypto
#endif

/// Minimal HLS downloader: picks a variant, downloads every segment in order,
/// decrypts AES-128 playlists, and concatenates the bytes into one file.
/// If the master playlist declares a separate audio rendition (EXT-X-MEDIA
/// TYPE=AUDIO) the audio playlist is downloaded too and both streams are muxed
/// with AVFoundation. No ffmpeg, no DRM. Anything more exotic fails readably.
final class HLSDownloader {
    enum HLSError: LocalizedError {
        case invalidPlaylist
        case noSegments
        case encrypted(String)
        case http(Int)
        case cancelled
        case writeFailed
        case tooManyRedirects

        var errorDescription: String? {
            switch self {
            case .invalidPlaylist: return "Không đọc được playlist HLS."
            case .noSegments: return "Playlist không có phân đoạn video."
            case .encrypted(let method): return "Playlist dùng mã hoá \(method) chưa hỗ trợ."
            case .http(let code): return "Máy chủ trả về lỗi HTTP \(code)."
            case .cancelled: return "Đã huỷ tải."
            case .writeFailed: return "Không ghi được tệp xuống máy."
            case .tooManyRedirects: return "Playlist lồng quá nhiều tầng."
            }
        }
    }

    enum Stage: Equatable {
        case downloading
        case merging
    }

    struct Output {
        let url: URL
        let warning: String?
    }

    private struct Variant {
        let url: URL
        let height: Int
        let bandwidth: Int
        let audioGroup: String?
    }

    private struct Rendition {
        let groupId: String
        let uri: URL
        let isDefault: Bool
    }

    private struct KeyInfo {
        let method: String
        let uri: URL?
        let iv: Data?
    }

    private struct Playlist {
        let segments: [URL]
        let initSegment: URL?
        let key: KeyInfo?
        let sequence: Int
        /// Separate audio media playlist declared by the master (nil = muxed).
        var audioPlaylist: URL?
    }

    private let headers: [String: String]
    private let maxHeight: Int
    private let autoMerge: Bool
    private let allowsCellularAccess: Bool
    private let session: URLSession
    private let lock = NSLock()
    private var cancelled = false
    private var keyCache: [String: Data] = [:]
    private var muxer: MediaMuxer?

    init(headers: [String: String],
         maxHeight: Int,
         autoMerge: Bool = true,
         allowsCellularAccess: Bool = true) {
        self.headers = headers
        self.maxHeight = maxHeight
        self.autoMerge = autoMerge
        self.allowsCellularAccess = allowsCellularAccess
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 3600
        configuration.httpMaximumConnectionsPerHost = 4
        session = URLSession(configuration: configuration)
    }

    func cancel() {
        lock.lock()
        cancelled = true
        let active = muxer
        lock.unlock()
        active?.cancel()
        session.invalidateAndCancel()
    }

    private var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelled
    }

    // MARK: Run

    func run(playlistURL: URL,
             outputURL: URL,
             onStage: @escaping (Stage) -> Void = { _ in },
             progress: @escaping (Double) -> Void,
             completion: @escaping (Result<Output, Error>) -> Void) {
        var finished = false
        let finish: (Result<Output, Error>) -> Void = { result in
            guard !finished else { return }
            finished = true
            completion(result)
        }

        loadPlaylist(playlistURL, depth: 0) { result in
            switch result {
            case .failure(let error):
                finish(.failure(error))
            case .success(let videoPlaylist):
                let wantsAudio = self.autoMerge && videoPlaylist.audioPlaylist != nil
                let videoTemp = Self.tempFile(extension: Self.outputExtension(for: videoPlaylist))

                // Fetch the AES-128 key before segments start: the session's
                // callbacks share one serial queue, so it cannot be fetched
                // from inside a segment callback without deadlocking.
                self.prefetchKey(videoPlaylist) {
                    self.downloadSegments(videoPlaylist, tempURL: videoTemp, progress: { fraction in
                        // Last 15% of the bar belongs to the audio download + merge.
                        progress(wantsAudio ? fraction * 0.85 : fraction)
                    }) { outcome in
                        switch outcome {
                        case .failure(let error):
                            finish(.failure(error))

                        case .success(let downloadedVideo):
                            guard wantsAudio, let audioPlaylistURL = videoPlaylist.audioPlaylist else {
                                let warning = videoPlaylist.audioPlaylist != nil
                                    ? "Trang phát tách âm thanh và hình. Bật “Ghép âm thanh và hình khi tải” trong Cài đặt để tải kèm tiếng."
                                    : nil
                                self.finalize(downloadedVideo, as: outputURL) { final in
                                    finish(final.map { Output(url: $0, warning: warning) })
                                }
                                return
                            }
                            self.downloadAudio(audioPlaylistURL,
                                               videoURL: downloadedVideo,
                                               outputURL: outputURL,
                                               onStage: onStage,
                                               progress: progress,
                                               finish: finish)
                        }
                    }
                }
            }
        }
    }

    private func downloadAudio(_ playlistURL: URL,
                               videoURL: URL,
                               outputURL: URL,
                               onStage: @escaping (Stage) -> Void,
                               progress: @escaping (Double) -> Void,
                               finish: @escaping (Result<Output, Error>) -> Void) {
        loadPlaylist(playlistURL, depth: 1) { result in
            switch result {
            case .failure(let error):
                self.deliverVideoOnly(videoURL,
                                      as: outputURL,
                                      warning: "Không tải được âm thanh tách rời: \(error.localizedDescription)",
                                      finish: finish)

            case .success(let audioPlaylist):
                let audioTemp = Self.tempFile(extension: Self.outputExtension(for: audioPlaylist))
                self.prefetchKey(audioPlaylist) {
                    self.downloadSegments(audioPlaylist, tempURL: audioTemp, progress: { fraction in
                        progress(0.85 + fraction * 0.07)
                    }) { outcome in
                        switch outcome {
                        case .failure(let error):
                            try? FileManager.default.removeItem(at: audioTemp)
                            self.deliverVideoOnly(videoURL,
                                                  as: outputURL,
                                                  warning: "Không tải được âm thanh tách rời: \(error.localizedDescription)",
                                                  finish: finish)
                        case .success:
                            self.mux(videoURL: videoURL,
                                     audioURL: audioTemp,
                                     outputURL: outputURL,
                                     onStage: onStage,
                                     progress: progress,
                                     finish: finish)
                        }
                    }
                }
            }
        }
    }

    private func mux(videoURL: URL,
                     audioURL: URL,
                     outputURL: URL,
                     onStage: @escaping (Stage) -> Void,
                     progress: @escaping (Double) -> Void,
                     finish: @escaping (Result<Output, Error>) -> Void) {
        if isCancelled {
            try? FileManager.default.removeItem(at: videoURL)
            try? FileManager.default.removeItem(at: audioURL)
            finish(.failure(HLSError.cancelled))
            return
        }

        onStage(.merging)

        let mergeName = outputURL.deletingPathExtension().lastPathComponent + ".mp4"
        let mergeTarget = TabController.uniqueDestination(in: AppDatabase.downloadsDirectory,
                                                          fileName: mergeName)
        let muxer = MediaMuxer()
        lock.lock()
        self.muxer = muxer
        lock.unlock()

        muxer.merge(videoURL: videoURL,
                    audioURL: audioURL,
                    outputURL: mergeTarget,
                    progress: { fraction in
                        progress(0.92 + fraction * 0.08)
                    },
                    completion: { result in
                        self.lock.lock()
                        self.muxer = nil
                        self.lock.unlock()

                        switch result {
                        case .success(let url):
                            try? FileManager.default.removeItem(at: videoURL)
                            try? FileManager.default.removeItem(at: audioURL)
                            if self.isCancelled {
                                try? FileManager.default.removeItem(at: url)
                                finish(.failure(HLSError.cancelled))
                            } else {
                                finish(.success(Output(url: url, warning: nil)))
                            }

                        case .failure(let error):
                            try? FileManager.default.removeItem(at: audioURL)
                            if self.isCancelled {
                                try? FileManager.default.removeItem(at: videoURL)
                                finish(.failure(HLSError.cancelled))
                            } else {
                                self.deliverVideoOnly(videoURL,
                                                      as: outputURL,
                                                      warning: "Không ghép được âm thanh: \(error.localizedDescription). Chỉ tải được phần hình.",
                                                      finish: finish)
                            }
                        }
                    })
    }

    // MARK: Finalize

    /// Move a finished stream to its download-folder destination, adjusting the
    /// extension when the actual container differs from the requested name.
    private func finalize(_ tempURL: URL,
                          as outputURL: URL,
                          completion: @escaping (Result<URL, Error>) -> Void) {
        let finalURL = outputURL.pathExtension.lowercased() == tempURL.pathExtension.lowercased()
            ? outputURL
            : outputURL.deletingPathExtension().appendingPathExtension(tempURL.pathExtension)
        try? FileManager.default.removeItem(at: finalURL)
        do {
            try FileManager.default.moveItem(at: tempURL, to: finalURL)
            completion(.success(finalURL))
        } catch {
            try? FileManager.default.removeItem(at: tempURL)
            completion(.failure(HLSError.writeFailed))
        }
    }

    private func deliverVideoOnly(_ videoURL: URL,
                                  as outputURL: URL,
                                  warning: String,
                                  finish: @escaping (Result<Output, Error>) -> Void) {
        finalize(videoURL, as: outputURL) { result in
            finish(result.map { Output(url: $0, warning: warning) })
        }
    }

    // MARK: Playlist loading

    private func loadPlaylist(_ url: URL,
                              depth: Int,
                              audioPlaylist: URL? = nil,
                              completion: @escaping (Result<Playlist, Error>) -> Void) {
        guard depth < 4 else {
            completion(.failure(HLSError.tooManyRedirects))
            return
        }
        fetchText(url) { result in
            switch result {
            case .failure(let error):
                completion(.failure(error))
            case .success(let text):
                if text.contains("#EXT-X-STREAM-INF") {
                    let variants = Self.parseVariants(text, base: url)
                    let renditions = Self.parseRenditions(text, base: url)
                    guard let picked = Self.pickVariant(variants, maxHeight: self.maxHeight) else {
                        completion(.failure(HLSError.invalidPlaylist))
                        return
                    }
                    let companion = picked.audioGroup
                        .flatMap { Self.pickRendition(renditions, group: $0)?.uri }
                    self.loadPlaylist(picked.url,
                                      depth: depth + 1,
                                      audioPlaylist: companion,
                                      completion: completion)
                    return
                }

                guard text.contains("#EXTINF") || text.contains("#EXT-X-MAP") else {
                    completion(.failure(HLSError.invalidPlaylist))
                    return
                }

                var parsed = Self.parseMediaPlaylist(text, base: url)
                guard !parsed.segments.isEmpty else {
                    completion(.failure(HLSError.noSegments))
                    return
                }
                if let key = parsed.key, key.method != "NONE", key.method != "AES-128" {
                    completion(.failure(HLSError.encrypted(key.method)))
                    return
                }
                parsed.audioPlaylist = audioPlaylist
                completion(.success(parsed))
            }
        }
    }

    // MARK: Segments

    private func downloadSegments(_ playlist: Playlist,
                                  tempURL: URL,
                                  progress: @escaping (Double) -> Void,
                                  completion: @escaping (Result<URL, Error>) -> Void) {
        try? FileManager.default.removeItem(at: tempURL)
        guard FileManager.default.createFile(atPath: tempURL.path, contents: nil) else {
            completion(.failure(HLSError.writeFailed))
            return
        }
        guard let handle = try? FileHandle(forWritingTo: tempURL) else {
            completion(.failure(HLSError.writeFailed))
            return
        }

        let total = playlist.segments.count + (playlist.initSegment == nil ? 0 : 1)
        var done = 0
        var settled = false

        func finish(_ result: Result<URL, Error>) {
            guard !settled else { return }
            settled = true
            try? handle.close()
            switch result {
            case .success:
                completion(.success(tempURL))
            case .failure:
                try? FileManager.default.removeItem(at: tempURL)
                completion(result)
            }
        }

        func next() {
            if isCancelled {
                finish(.failure(HLSError.cancelled))
                return
            }
            if done >= total {
                progress(1)
                finish(.success(tempURL))
                return
            }

            let index = done
            let segmentURL = playlist.segments[index]
            let sequenceNumber = playlist.sequence + index

            fetchData(segmentURL) { result in
                switch result {
                case .failure(let error):
                    finish(.failure(error))
                case .success(let data):
                    var payload = data
                    if let key = playlist.key, key.method == "AES-128" {
                        guard let decrypted = self.decrypt(data, key: key, sequence: sequenceNumber) else {
                            finish(.failure(HLSError.encrypted("AES-128")))
                            return
                        }
                        payload = decrypted
                    }
                    do {
                        try handle.write(contentsOf: payload)
                    } catch {
                        finish(.failure(HLSError.writeFailed))
                        return
                    }
                    done += 1
                    progress(Double(done) / Double(max(total, 1)))
                    next()
                }
            }
        }

        // Init segment (fMP4) is written before the media segments.
        if let initURL = playlist.initSegment {
            fetchData(initURL) { result in
                switch result {
                case .failure(let error):
                    // Without the init segment the concatenated output is unusable.
                    finish(.failure(error))
                case .success(let data):
                    do {
                        try handle.write(contentsOf: data)
                    } catch {
                        finish(.failure(HLSError.writeFailed))
                        return
                    }
                    done += 1
                    progress(Double(done) / Double(max(total, 1)))
                    next()
                }
            }
        } else {
            next()
        }
    }

    // MARK: Decryption

    /// Load and cache the AES-128 key up front, before any segment callback
    /// runs on the session's serial queue.
    private func prefetchKey(_ playlist: Playlist, completion: @escaping () -> Void) {
        guard let key = playlist.key, key.method == "AES-128", let keyURL = key.uri else {
            completion()
            return
        }
        let cacheKey = keyURL.absoluteString
        if keyCache[cacheKey]?.count == 16 {
            completion()
            return
        }
        fetchData(keyURL) { result in
            if case .success(let data) = result, data.count == 16 {
                self.keyCache[cacheKey] = data
            }
            completion()
        }
    }

    private func decrypt(_ data: Data, key: KeyInfo, sequence: Int) -> Data? {
        guard let keyURL = key.uri,
              let keyBytes = keyCache[keyURL.absoluteString],
              keyBytes.count == 16 else { return nil }

        let iv: Data
        if let explicit = key.iv, explicit.count == 16 {
            iv = explicit
        } else {
            var value = UInt64(sequence).bigEndian
            iv = Data(bytes: &value, count: 8) + Data(repeating: 0, count: 8)
        }

        return Self.aes128Decrypt(data: data, key: keyBytes, iv: iv)
    }

    private static func aes128Decrypt(data: Data, key: Data, iv: Data) -> Data? {
        #if canImport(CommonCrypto)
        guard key.count == 16, iv.count == 16 else { return nil }
        var output = Data(count: data.count + kCCBlockSizeAES128)
        var outputLength: size_t = 0

        let status = output.withUnsafeMutableBytes { outputBytes -> Int32 in
            data.withUnsafeBytes { dataBytes -> Int32 in
                key.withUnsafeBytes { keyBytes -> Int32 in
                    iv.withUnsafeBytes { ivBytes -> Int32 in
                        guard let outputBase = outputBytes.baseAddress,
                              let dataBase = dataBytes.baseAddress,
                              let keyBase = keyBytes.baseAddress,
                              let ivBase = ivBytes.baseAddress else {
                            return Int32(kCCParamError)
                        }
                        return CCCrypt(CCOperation(kCCDecrypt),
                                       CCAlgorithm(kCCAlgorithmAES),
                                       CCOptions(kCCOptionPKCS7Padding),
                                       keyBase, key.count,
                                       ivBase,
                                       dataBase, data.count,
                                       outputBase, outputBytes.count,
                                       &outputLength)
                    }
                }
            }
        }

        guard status == kCCSuccess else { return nil }
        output.removeSubrange(Int(outputLength)..<output.count)
        return output
        #else
        return nil
        #endif
    }

    // MARK: Networking

    private func request(for url: URL) -> URLRequest {
        var request = URLRequest(url: url)
        request.allowsCellularAccess = allowsCellularAccess
        for (key, value) in headers {
            request.setValue(value, forHTTPHeaderField: key)
        }
        return request
    }

    private func fetchText(_ url: URL, completion: @escaping (Result<String, Error>) -> Void) {
        fetchData(url) { result in
            switch result {
            case .failure(let error):
                completion(.failure(error))
            case .success(let data):
                guard let text = String(data: data, encoding: .utf8) else {
                    completion(.failure(HLSError.invalidPlaylist))
                    return
                }
                completion(.success(text))
            }
        }
    }

    private func fetchData(_ url: URL, completion: @escaping (Result<Data, Error>) -> Void) {
        if isCancelled {
            completion(.failure(HLSError.cancelled))
            return
        }
        let task = session.dataTask(with: request(for: url)) { data, response, error in
            if let error {
                completion(.failure(error))
                return
            }
            if let http = response as? HTTPURLResponse, http.statusCode >= 400 {
                completion(.failure(HLSError.http(http.statusCode)))
                return
            }
            guard let data else {
                completion(.failure(HLSError.http(0)))
                return
            }
            completion(.success(data))
        }
        task.resume()
    }

    // MARK: Playlist parsing

    private static func parseVariants(_ text: String, base: URL) -> [Variant] {
        var variants: [Variant] = []
        let lines = text.components(separatedBy: .newlines)
        var pending: [String: String]?

        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("#EXT-X-STREAM-INF:") {
                let payload = String(line.dropFirst("#EXT-X-STREAM-INF:".count))
                pending = parseAttributes(payload)
            } else if !line.isEmpty, !line.hasPrefix("#"), let attributes = pending {
                pending = nil
                guard let url = URL(string: line, relativeTo: base)?.absoluteURL else { continue }
                var height = 0
                if let resolution = attributes["RESOLUTION"],
                   let h = resolution.split(separator: "x").last, let value = Int(h) {
                    height = value
                }
                let bandwidth = Int(attributes["BANDWIDTH"] ?? "") ?? 0
                let audioGroup = attributes["AUDIO"].flatMap { $0.isEmpty ? nil : $0 }
                variants.append(Variant(url: url,
                                        height: height,
                                        bandwidth: bandwidth,
                                        audioGroup: audioGroup))
            }
        }
        return variants
    }

    private static func parseRenditions(_ text: String, base: URL) -> [Rendition] {
        var renditions: [Rendition] = []
        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard line.hasPrefix("#EXT-X-MEDIA:") else { continue }
            let attributes = parseAttributes(String(line.dropFirst("#EXT-X-MEDIA:".count)))
            guard attributes["TYPE"] == "AUDIO",
                  let group = attributes["GROUP-ID"], !group.isEmpty,
                  let uri = attributes["URI"], !uri.isEmpty,
                  let url = URL(string: uri, relativeTo: base)?.absoluteURL else { continue }
            renditions.append(Rendition(groupId: group,
                                        uri: url,
                                        isDefault: attributes["DEFAULT"] == "YES"))
        }
        return renditions
    }

    private static func pickRendition(_ renditions: [Rendition], group: String) -> Rendition? {
        let matching = renditions.filter { $0.groupId == group }
        return matching.first(where: { $0.isDefault }) ?? matching.first
    }

    private static func pickVariant(_ variants: [Variant], maxHeight: Int) -> Variant? {
        guard !variants.isEmpty else { return nil }
        let sorted = variants.sorted { $0.bandwidth > $1.bandwidth }
        let eligible = sorted.filter { $0.height == 0 || $0.height <= maxHeight }
        return eligible.first ?? sorted.min(by: { $0.height < $1.height }) ?? sorted.first
    }

    private static func parseMediaPlaylist(_ text: String, base: URL) -> Playlist {
        var segments: [URL] = []
        var currentKey: KeyInfo?
        var sequence = 0
        var initSegment: URL?

        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("#EXT-X-MEDIA-SEQUENCE:") {
                let value = line.replacingOccurrences(of: "#EXT-X-MEDIA-SEQUENCE:", with: "")
                sequence = Int(value.trimmingCharacters(in: .whitespaces)) ?? 0
            } else if line.hasPrefix("#EXT-X-KEY:") {
                let payload = String(line.dropFirst("#EXT-X-KEY:".count))
                let attributes = parseAttributes(payload)
                let method = attributes["METHOD"] ?? "NONE"
                let uri = attributes["URI"].flatMap { URL(string: $0, relativeTo: base)?.absoluteURL }
                let iv = attributes["IV"].flatMap(parseIV)
                currentKey = KeyInfo(method: method, uri: uri, iv: iv)
            } else if line.hasPrefix("#EXT-X-MAP:") {
                let payload = String(line.dropFirst("#EXT-X-MAP:".count))
                let attributes = parseAttributes(payload)
                if let uri = attributes["URI"], let url = URL(string: uri, relativeTo: base)?.absoluteURL {
                    initSegment = url
                }
            } else if !line.isEmpty, !line.hasPrefix("#") {
                if let url = URL(string: line, relativeTo: base)?.absoluteURL {
                    segments.append(url)
                }
            }
        }

        return Playlist(segments: segments,
                        initSegment: initSegment,
                        key: currentKey,
                        sequence: sequence,
                        audioPlaylist: nil)
    }

    private static func outputExtension(for playlist: Playlist) -> String {
        if playlist.initSegment != nil { return "mp4" }
        let first = playlist.segments.first?.pathExtension.lowercased() ?? ""
        if first == "m4s" || first == "mp4" { return "mp4" }
        if first == "aac" || first == "m4a" { return "aac" }
        return "ts"
    }

    /// Same folder as the final download, so moving the finished file is atomic.
    private static func tempFile(extension ext: String) -> URL {
        AppDatabase.downloadsDirectory
            .appendingPathComponent(".hls-\(UUID().uuidString).\(ext)")
    }

    private static func parseAttributes(_ payload: String) -> [String: String] {
        var result: [String: String] = [:]
        var current = ""
        var inQuotes = false

        for character in payload {
            if character == "\"" {
                inQuotes.toggle()
                current.append(character)
            } else if character == ",", !inQuotes {
                assign(&result, from: current)
                current = ""
            } else {
                current.append(character)
            }
        }
        assign(&result, from: current)
        return result
    }

    private static func assign(_ result: inout [String: String], from chunk: String) {
        let parts = chunk.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
        guard parts.count == 2 else { return }
        let key = String(parts[0]).trimmingCharacters(in: .whitespaces)
        var value = String(parts[1]).trimmingCharacters(in: .whitespaces)
        if value.hasPrefix("\""), value.hasSuffix("\""), value.count >= 2 {
            value = String(value.dropFirst().dropLast())
        }
        result[key] = value
    }

    private static func parseIV(_ text: String) -> Data? {
        var hex = text
        if hex.hasPrefix("0x") || hex.hasPrefix("0X") {
            hex = String(hex.dropFirst(2))
        }
        var data = Data()
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2, limitedBy: hex.endIndex) ?? hex.endIndex
            let byteString = String(hex[index..<next])
            guard let byte = UInt8(byteString, radix: 16) else { return nil }
            data.append(byte)
            index = next
        }
        return data.count == 16 ? data : nil
    }
}
