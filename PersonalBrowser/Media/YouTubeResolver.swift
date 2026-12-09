import Foundation

/// Resolves YouTube media through the InnerTube player API.
///
/// The web page now uses SABR: `streamingData.adaptiveFormats` comes back with
/// no `url` at all, and only the muxed 360p format carries a
/// `signatureCipher` — which the old page-scraping adapter cannot use. The
/// IOS (and ANDROID) InnerTube clients still return direct googlevideo URLs
/// with no signature cipher and no `n` throttling, so the app asks the player
/// API itself instead of reading the page response.
///
/// If YouTube changes this again, the fallback is the HLS manifest that the
/// IOS client also returns; it goes through HLSDownloader like any other HLS.
final class YouTubeResolver {
    struct Result {
        let videoID: String
        let title: String
        let poster: String
        let duration: Double
        let sources: [MediaSource]
        let subtitles: [MediaSubtitle]
    }

    private struct Client {
        let name: String
        let version: String
        let number: Int
        let userAgent: String
        let extra: [String: Any]
    }

    private struct CacheEntry {
        let result: Result
        let at: Date
    }

    private let clients: [Client] = [
        Client(name: "IOS",
               version: "20.10.4",
               number: 5,
               userAgent: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
               extra: [
                "deviceMake": "Apple",
                "deviceModel": "iPhone16,2",
                "osName": "iPhone",
                "osVersion": "18.3.2.22D82"
               ]),
        Client(name: "ANDROID",
               version: "20.10.38",
               number: 3,
               userAgent: "com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US) gzip",
               extra: [
                "androidSdkVersion": 34,
                "osName": "Android",
                "osVersion": "14"
               ])
    ]

    private var cache: [String: CacheEntry] = [:]
    private var pending: [String: [(Result?) -> Void]] = [:]
    private let cacheLifetime: TimeInterval = 20 * 60

    /// Call from the main thread. Completion is delivered on the main queue.
    func resolve(videoID: String, completion: @escaping (Result?) -> Void) {
        let id = videoID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else {
            completion(nil)
            return
        }
        if let entry = cache[id], Date().timeIntervalSince(entry.at) < cacheLifetime {
            completion(entry.result)
            return
        }
        if pending[id] != nil {
            pending[id]?.append(completion)
            return
        }
        pending[id] = [completion]
        attempt(id: id, clientIndex: 0)
    }

    // MARK: Clients

    private func attempt(id: String, clientIndex: Int) {
        guard clientIndex < clients.count else {
            finish(id, nil)
            return
        }
        request(id: id, client: clients[clientIndex]) { [weak self] result in
            guard let self else { return }
            if let result {
                self.cache[id] = CacheEntry(result: result, at: Date())
                self.finish(id, result)
            } else {
                self.attempt(id: id, clientIndex: clientIndex + 1)
            }
        }
    }

    private func finish(_ id: String, _ result: Result?) {
        let callbacks = pending.removeValue(forKey: id) ?? []
        callbacks.forEach { $0(result) }
    }

    private func request(id: String, client: Client, completion: @escaping (Result?) -> Void) {
        guard let url = URL(string: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false") else {
            completion(nil)
            return
        }
        var clientContext: [String: Any] = [
            "clientName": client.name,
            "clientVersion": client.version,
            "hl": "vi",
            "gl": "VN"
        ]
        for (key, value) in client.extra { clientContext[key] = value }

        let body: [String: Any] = [
            "context": ["client": clientContext],
            "videoId": id,
            "contentCheckOk": true,
            "racyCheckOk": true
        ]
        guard let payload = try? JSONSerialization.data(withJSONObject: body) else {
            completion(nil)
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = payload
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(client.userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue(String(client.number), forHTTPHeaderField: "X-YouTube-Client-Name")
        request.setValue(client.version, forHTTPHeaderField: "X-YouTube-Client-Version")
        request.setValue("vi-VN,vi;q=0.9,en;q=0.8", forHTTPHeaderField: "Accept-Language")

        URLSession.shared.dataTask(with: request) { [weak self] data, _, error in
            guard let self else { return }
            var result: Result?
            if error == nil,
               let data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                result = self.parse(id: id, response: json)
            }
            DispatchQueue.main.async { completion(result) }
        }.resume()
    }

    // MARK: Parsing

    private func parse(id: String, response: [String: Any]) -> Result? {
        let playability = response["playabilityStatus"] as? [String: Any]
        guard (playability?["status"] as? String) == "OK" else { return nil }

        let details = response["videoDetails"] as? [String: Any] ?? [:]
        let title = (details["title"] as? String) ?? ""
        var duration = Double((details["lengthSeconds"] as? String) ?? "") ?? 0
        let poster = bestThumbnail(details)

        let streaming = response["streamingData"] as? [String: Any] ?? [:]
        let muxed = streaming["formats"] as? [[String: Any]] ?? []
        let adaptive = streaming["adaptiveFormats"] as? [[String: Any]] ?? []

        var bestAudioURL = ""
        var bestAudioBitrate = 0
        for format in adaptive {
            guard let mime = format["mimeType"] as? String, mime.hasPrefix("audio/mp4"),
                  let url = format["url"] as? String, !url.isEmpty else { continue }
            let bitrate = intValue(format["bitrate"])
            if bitrate > bestAudioBitrate {
                bestAudioBitrate = bitrate
                bestAudioURL = url
            }
        }

        var sources: [MediaSource] = []
        var seen = Set<String>()

        func add(url: String, mime: String, quality: String, audio: String?) {
            guard !url.isEmpty, !seen.contains(url) else { return }
            seen.insert(url)
            sources.append(MediaSource(url: url,
                                       type: "video",
                                       mimeType: mime,
                                       quality: quality,
                                       audioUrl: audio?.isEmpty == true ? nil : audio,
                                       preferHlsAssembly: false))
        }

        for format in muxed {
            guard let mime = format["mimeType"] as? String,
                  let base = mime.split(separator: ";").first.map(String.init),
                  base.hasPrefix("video/mp4"),
                  let url = format["url"] as? String else { continue }
            let quality = (format["qualityLabel"] as? String) ?? "MP4"
            add(url: url, mime: base, quality: quality + " · có tiếng", audio: nil)
            if duration == 0 {
                duration = doubleValue(format["approxDurationMs"]) / 1000
            }
        }

        let videos = adaptive
            .filter { format in
                guard let mime = format["mimeType"] as? String,
                      mime.hasPrefix("video/mp4"),
                      let url = format["url"] as? String, !url.isEmpty else { return false }
                // AVFoundation/AVAssetExportSession handle H.264 and HEVC;
                // AV1/VP9 in MP4 are skipped because muxing them is unreliable.
                let lowered = mime.lowercased()
                return !lowered.contains("av01") && !lowered.contains("vp09")
            }
            .sorted { intValue($0["height"]) > intValue($1["height"]) }

        for format in videos {
            guard let mime = format["mimeType"] as? String,
                  let base = mime.split(separator: ";").first.map(String.init),
                  let url = format["url"] as? String else { continue }
            let quality = (format["qualityLabel"] as? String) ?? "Video"
            add(url: url, mime: base, quality: quality, audio: bestAudioURL)
            if duration == 0 {
                duration = doubleValue(format["approxDurationMs"]) / 1000
            }
        }

        if let hls = streaming["hlsManifestUrl"] as? String, !hls.isEmpty {
            sources.append(MediaSource(url: hls,
                                       type: "video",
                                       mimeType: "application/vnd.apple.mpegurl",
                                       quality: "HLS (dự phòng)",
                                       audioUrl: nil,
                                       preferHlsAssembly: true))
        }

        guard !sources.isEmpty else { return nil }

        return Result(videoID: id,
                      title: title,
                      poster: poster,
                      duration: duration,
                      sources: sources,
                      subtitles: parseSubtitles(response))
    }

    private func parseSubtitles(_ response: [String: Any]) -> [MediaSubtitle] {
        guard let captions = response["captions"] as? [String: Any],
              let renderer = captions["playerCaptionsTracklistRenderer"] as? [String: Any],
              let tracks = renderer["captionTracks"] as? [[String: Any]] else {
            return []
        }
        var result: [MediaSubtitle] = []
        for track in tracks {
            guard let base = track["baseUrl"] as? String, !base.isEmpty else { continue }
            let language = (track["languageCode"] as? String) ?? ""
            var label = language.isEmpty ? "Phụ đề" : language
            if let name = track["name"] as? [String: Any],
               let simple = name["simpleText"] as? String, !simple.isEmpty {
                label = simple
            }
            result.append(MediaSubtitle(url: vttURL(base), label: label, lang: language, format: "vtt"))
        }
        return result
    }

    private func vttURL(_ base: String) -> String {
        var value = base
        if let range = value.range(of: "[&?]fmt=[^&]*", options: .regularExpression) {
            value.removeSubrange(range)
        }
        return value + (value.contains("?") ? "&" : "?") + "fmt=vtt"
    }

    private func bestThumbnail(_ details: [String: Any]) -> String {
        guard let thumb = details["thumbnail"] as? [String: Any],
              let list = thumb["thumbnails"] as? [[String: Any]] else { return "" }
        let best = list.max { intValue($0["width"]) < intValue($1["width"]) }
        return (best?["url"] as? String) ?? ""
    }

    private func intValue(_ value: Any?) -> Int {
        if let number = value as? NSNumber { return number.intValue }
        if let string = value as? String { return Int(string) ?? 0 }
        return 0
    }

    private func doubleValue(_ value: Any?) -> Double {
        if let number = value as? NSNumber { return number.doubleValue }
        if let string = value as? String { return Double(string) ?? 0 }
        return 0
    }
}
