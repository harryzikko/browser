import Foundation
import WebKit
import Combine

final class MediaDownload: ObservableObject, Identifiable {
    enum State: Equatable {
        case queued
        case downloading
        case merging
        case finished
        case failed
        case cancelled

        var label: String {
            switch self {
            case .queued: return "Đang chờ"
            case .downloading: return "Đang tải"
            case .merging: return "Đang ghép"
            case .finished: return "Hoàn tất"
            case .failed: return "Lỗi"
            case .cancelled: return "Đã huỷ"
            }
        }
    }

    let id = UUID()
    let title: String
    let sourceURL: String
    /// Audio stream that accompanies `sourceURL` on sites that split picture and sound.
    let audioURL: String?
    let referer: String
    let kind: String
    let isHLS: Bool

    @Published var progress: Double = 0
    @Published var state: State = .queued
    @Published var errorText: String?
    /// Set when the download finished but something secondary failed (e.g. muxing).
    @Published var warningText: String?
    @Published var localURL: URL?

    init(title: String,
         sourceURL: String,
         audioURL: String? = nil,
         referer: String,
         kind: String,
         isHLS: Bool) {
        self.title = title
        self.sourceURL = sourceURL
        self.audioURL = audioURL
        self.referer = referer
        self.kind = kind
        self.isHLS = isHLS
    }

    var hasCompanionAudio: Bool {
        guard let audioURL else { return false }
        return !audioURL.isEmpty && audioURL != sourceURL
    }

    var fileName: String {
        let cleaned = TabController.sanitizedFileName(title)
        let base = (cleaned as NSString).deletingPathExtension
        if hasCompanionAudio { return "\(base).mp4" }
        if isHLS { return "\(base).ts" }
        var ext = "mp4"
        if let url = URL(string: sourceURL), !url.pathExtension.isEmpty {
            ext = url.pathExtension
        }
        return "\(base).\(ext.lowercased())"
    }
}

final class DownloadCenter: NSObject, ObservableObject {
    @Published private(set) var items: [MediaDownload] = []

    private enum TaskRole {
        case direct
        case mergeVideo
        case mergeAudio
    }

    /// Two parallel downloads (picture + sound) that get muxed when both land.
    private final class MergeJob {
        let item: MediaDownload
        let destination: URL
        let videoTemp: URL
        let audioTemp: URL
        var videoReady = false
        var audioReady = false
        var videoWritten: Int64 = 0
        var audioWritten: Int64 = 0
        var videoExpected: Int64 = 0
        var audioExpected: Int64 = 0
        var mergeStarted = false

        init(item: MediaDownload, destination: URL, videoTemp: URL, audioTemp: URL) {
            self.item = item
            self.destination = destination
            self.videoTemp = videoTemp
            self.audioTemp = audioTemp
        }

        /// Download phase covers 85% of the bar (70% picture, 15% sound).
        var progress: Double {
            let videoFraction = videoExpected > 0
                ? min(1, Double(videoWritten) / Double(videoExpected))
                : (videoReady ? 1 : 0)
            let audioFraction = audioExpected > 0
                ? min(1, Double(audioWritten) / Double(audioExpected))
                : (audioReady ? 1 : 0)
            return 0.70 * videoFraction + 0.15 * audioFraction
        }
    }

    private var session: URLSession!
    private var directItems: [Int: MediaDownload] = [:]
    private var taskItem: [Int: UUID] = [:]
    private var roles: [Int: TaskRole] = [:]
    private var tasksByItem: [UUID: [URLSessionDownloadTask]] = [:]
    private var hlsJobs: [UUID: HLSDownloader] = [:]
    private var muxers: [UUID: MediaMuxer] = [:]
    private var mergeJobs: [UUID: MergeJob] = [:]

    private var settings: SettingsStore { AppServices.shared.settings }

    override init() {
        super.init()
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 3600
        configuration.httpMaximumConnectionsPerHost = 4
        // Delegate callbacks on main: all bookkeeping below stays single-threaded
        // and can touch the published download objects directly.
        let queue = OperationQueue.main
        queue.maxConcurrentOperationCount = 1
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
    }

    func isActive(for sourceURL: String) -> Bool {
        items.contains {
            $0.sourceURL == sourceURL
                && ($0.state == .queued || $0.state == .downloading || $0.state == .merging)
        }
    }

    func cancel(_ item: MediaDownload) {
        if let job = mergeJobs.removeValue(forKey: item.id) {
            muxers.removeValue(forKey: item.id)?.cancel()
            cleanTemps(job)
        }
        if let tasks = tasksByItem.removeValue(forKey: item.id) {
            for task in tasks {
                directItems.removeValue(forKey: task.taskIdentifier)
                roles.removeValue(forKey: task.taskIdentifier)
                taskItem.removeValue(forKey: task.taskIdentifier)
                task.cancel()
            }
        }
        if let job = hlsJobs.removeValue(forKey: item.id) {
            job.cancel()
        }
        muxers.removeValue(forKey: item.id)?.cancel()
        item.state = .cancelled
    }

    // MARK: Entry point

    func download(source: MediaSource,
                  title: String,
                  referer: String,
                  privateMode: Bool) {
        guard let url = URL(string: source.url) else { return }
        if isActive(for: source.url) { return }

        let item = MediaDownload(title: title.isEmpty ? source.displayTitle : title,
                                 sourceURL: source.url,
                                 audioURL: source.audioUrl,
                                 referer: referer,
                                 kind: source.type,
                                 isHLS: source.isHLS)
        items.insert(item, at: 0)

        CookieBridge.cookies(for: url, privateMode: privateMode) { cookies in
            var headers: [String: String] = [
                "User-Agent": CookieBridge.desktopUA,
                "Accept": "*/*"
            ]
            if !referer.isEmpty { headers["Referer"] = referer }
            if !cookies.isEmpty {
                headers["Cookie"] = cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
            }

            if source.isHLS {
                self.startHLS(item: item, url: url, headers: headers)
            } else if self.settings.autoMerge,
                      item.hasCompanionAudio,
                      let audioString = source.audioUrl,
                      let audioURL = URL(string: audioString) {
                self.startMergedDirect(item: item, videoURL: url, audioURL: audioURL, headers: headers)
            } else {
                self.startDirect(item: item, url: url, headers: headers)
            }
        }
    }

    // MARK: Subtitles

    /// Downloads a .vtt/.srt sidecar into the Downloads folder. Subtitle files
    /// are small, so this bypasses the download task bookkeeping.
    func downloadSubtitle(_ subtitle: MediaSubtitle,
                          title: String,
                          referer: String,
                          privateMode: Bool) {
        guard let url = URL(string: subtitle.url) else { return }
        CookieBridge.cookies(for: url, privateMode: privateMode) { cookies in
            var request = URLRequest(url: url)
            request.timeoutInterval = 30
            request.setValue(CookieBridge.desktopUA, forHTTPHeaderField: "User-Agent")
            if !referer.isEmpty { request.setValue(referer, forHTTPHeaderField: "Referer") }
            if !cookies.isEmpty {
                request.setValue(cookies.map { "\($0.name)=\($0.value)" }.joined(separator: "; "),
                                 forHTTPHeaderField: "Cookie")
            }
            URLSession.shared.dataTask(with: request) { data, _, error in
                guard let data, data.isEmpty == false, error == nil else {
                    if let error {
                        NSLog("[Subtitle] download failed: \(error.localizedDescription)")
                    }
                    return
                }
                let ext = subtitle.format.isEmpty ? "vtt" : subtitle.format.lowercased()
                let base = TabController.sanitizedFileName(title.isEmpty ? "phu-de" : title)
                let destination = TabController.uniqueDestination(
                    in: AppDatabase.downloadsDirectory,
                    fileName: "\(base).\(ext)")
                do {
                    try data.write(to: destination, options: .atomic)
                    DispatchQueue.main.async {
                        AppServices.shared.database.addDownload(DownloadedFile(
                            title: "\(title) — \(subtitle.label)",
                            fileName: destination.lastPathComponent,
                            sourceURL: subtitle.url,
                            sizeBytes: Int64(data.count),
                            kind: ext))
                    }
                } catch {
                    NSLog("[Subtitle] write failed: \(error.localizedDescription)")
                }
            }.resume()
        }
    }

    // MARK: Direct

    private func startDirect(item: MediaDownload, url: URL, headers: [String: String]) {
        let task = makeTask(url, headers: headers)
        roles[task.taskIdentifier] = .direct
        directItems[task.taskIdentifier] = item
        register(task, for: item)
        item.state = .downloading
        task.resume()
    }

    private func startMergedDirect(item: MediaDownload,
                                   videoURL: URL,
                                   audioURL: URL,
                                   headers: [String: String]) {
        let base = (TabController.sanitizedFileName(item.title) as NSString).deletingPathExtension
        let destination = TabController.uniqueDestination(in: AppDatabase.downloadsDirectory,
                                                          fileName: "\(base).mp4")
        let job = MergeJob(item: item,
                           destination: destination,
                           videoTemp: Self.tempFile(extension: Self.fileExtension(for: videoURL, fallback: "mp4")),
                           audioTemp: Self.tempFile(extension: Self.fileExtension(for: audioURL, fallback: "m4a")))
        mergeJobs[item.id] = job
        item.state = .downloading

        let videoTask = makeTask(videoURL, headers: headers)
        roles[videoTask.taskIdentifier] = .mergeVideo
        register(videoTask, for: item)

        let audioTask = makeTask(audioURL, headers: headers)
        roles[audioTask.taskIdentifier] = .mergeAudio
        register(audioTask, for: item)

        videoTask.resume()
        audioTask.resume()
    }

    private func makeTask(_ url: URL, headers: [String: String]) -> URLSessionDownloadTask {
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.allowsCellularAccess = settings.downloadOnCellular
        for (key, value) in headers {
            request.setValue(value, forHTTPHeaderField: key)
        }
        return session.downloadTask(with: request)
    }

    private func register(_ task: URLSessionDownloadTask, for item: MediaDownload) {
        taskItem[task.taskIdentifier] = item.id
        tasksByItem[item.id, default: []].append(task)
    }

    // MARK: HLS

    private func startHLS(item: MediaDownload, url: URL, headers: [String: String]) {
        let downloader = HLSDownloader(headers: headers,
                                       maxHeight: settings.hlsMaxHeight,
                                       autoMerge: settings.autoMerge,
                                       allowsCellularAccess: settings.downloadOnCellular)
        hlsJobs[item.id] = downloader
        item.state = .downloading

        let destination = TabController.uniqueDestination(in: AppDatabase.downloadsDirectory,
                                                          fileName: item.fileName)

        downloader.run(playlistURL: url, outputURL: destination, onStage: { stage in
            guard stage == .merging else { return }
            DispatchQueue.main.async {
                if item.state != .cancelled { item.state = .merging }
            }
        }, progress: { fraction in
            DispatchQueue.main.async {
                item.progress = fraction
            }
        }, completion: { result in
            DispatchQueue.main.async {
                self.hlsJobs.removeValue(forKey: item.id)
                switch result {
                case .success(let output):
                    // A cancel that landed while the last bytes were copying wins.
                    guard item.state != .cancelled else {
                        try? FileManager.default.removeItem(at: output.url)
                        return
                    }
                    item.progress = 1
                    item.state = .finished
                    item.localURL = output.url
                    item.warningText = output.warning
                    self.record(item, at: output.url)
                case .failure(let error):
                    if item.state == .cancelled { return }
                    item.state = .failed
                    item.errorText = error.localizedDescription
                }
            }
        })
    }

    // MARK: Merge

    private func startMerge(_ job: MergeJob) {
        guard !job.mergeStarted else { return }
        job.mergeStarted = true

        let item = job.item
        item.state = .merging
        item.progress = max(item.progress, 0.85)

        let muxer = MediaMuxer()
        muxers[item.id] = muxer
        muxer.merge(videoURL: job.videoTemp,
                    audioURL: job.audioTemp,
                    outputURL: job.destination,
                    progress: { fraction in
                        DispatchQueue.main.async {
                            item.progress = 0.85 + 0.15 * fraction
                        }
                    },
                    completion: { result in
                        // MediaMuxer calls back on the main queue.
                        self.muxers.removeValue(forKey: item.id)
                        self.mergeJobs.removeValue(forKey: item.id)
                        self.tasksByItem.removeValue(forKey: item.id)

                        if item.state == .cancelled {
                            self.cleanTemps(job)
                            return
                        }

                        switch result {
                        case .success(let url):
                            self.cleanTemps(job)
                            item.progress = 1
                            item.state = .finished
                            item.localURL = url
                            self.record(item, at: url)

                        case .failure(let error):
                            // Keep the picture even when the sound cannot be joined.
                            try? FileManager.default.removeItem(at: job.audioTemp)
                            let fallback = self.videoFallbackDestination(for: job)
                            do {
                                try FileManager.default.moveItem(at: job.videoTemp, to: fallback)
                            } catch {
                                try? FileManager.default.removeItem(at: job.videoTemp)
                                item.state = .failed
                                item.errorText = error.localizedDescription
                                return
                            }
                            item.progress = 1
                            item.state = .finished
                            item.localURL = fallback
                            item.warningText = "Không ghép được âm thanh: \(error.localizedDescription). Chỉ tải được phần hình."
                            self.record(item, at: fallback)
                        }
                    })
    }

    private func videoFallbackDestination(for job: MergeJob) -> URL {
        let base = (job.destination.lastPathComponent as NSString).deletingPathExtension
        let name = "\(base).\(job.videoTemp.pathExtension)"
        return TabController.uniqueDestination(in: AppDatabase.downloadsDirectory, fileName: name)
    }

    private func abortMergeTasks(_ itemID: UUID) {
        guard let tasks = tasksByItem.removeValue(forKey: itemID) else { return }
        for task in tasks {
            roles.removeValue(forKey: task.taskIdentifier)
            taskItem.removeValue(forKey: task.taskIdentifier)
            task.cancel()
        }
    }

    private func cleanTemps(_ job: MergeJob) {
        try? FileManager.default.removeItem(at: job.videoTemp)
        try? FileManager.default.removeItem(at: job.audioTemp)
    }

    // MARK: Recording

    private func record(_ item: MediaDownload, at url: URL) {
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        let size = (attributes?[.size] as? NSNumber)?.int64Value ?? 0
        let kind = url.pathExtension.isEmpty ? item.kind : url.pathExtension.lowercased()
        let file = DownloadedFile(title: item.title,
                                  fileName: url.lastPathComponent,
                                  sourceURL: item.sourceURL,
                                  sizeBytes: size,
                                  kind: kind)
        AppServices.shared.database.addDownload(file)
    }

    // MARK: File helpers

    private static func tempFile(extension ext: String) -> URL {
        AppDatabase.downloadsDirectory
            .appendingPathComponent(".pb-\(UUID().uuidString).\(ext)")
    }

    private static func fileExtension(for url: URL, fallback: String) -> String {
        let ext = url.pathExtension.lowercased()
        let known: Set<String> = ["mp4", "m4v", "mov", "ts", "aac", "m4a", "mp3"]
        return known.contains(ext) ? ext : fallback
    }
}

extension DownloadCenter: URLSessionDownloadDelegate {
    func urlSession(_ session: URLSession,
                    downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64,
                    totalBytesExpectedToWrite: Int64) {
        let taskID = downloadTask.taskIdentifier
        guard let role = roles[taskID] else { return }

        let expected = totalBytesExpectedToWrite > 0
            ? totalBytesExpectedToWrite
            : max(0, downloadTask.response?.expectedContentLength ?? -1)

        switch role {
        case .direct:
            guard let item = directItems[taskID] else { return }
            guard expected > 0 else { return }
            item.progress = min(1, Double(totalBytesWritten) / Double(expected))

        case .mergeVideo, .mergeAudio:
            guard let itemID = taskItem[taskID], let job = mergeJobs[itemID] else { return }
            if role == .mergeVideo {
                job.videoWritten = totalBytesWritten
                job.videoExpected = max(job.videoExpected, expected)
            } else {
                job.audioWritten = totalBytesWritten
                job.audioExpected = max(job.audioExpected, expected)
            }
            job.item.progress = job.progress
        }
    }

    func urlSession(_ session: URLSession,
                    downloadTask: URLSessionDownloadTask,
                    didFinishDownloadingTo location: URL) {
        let taskID = downloadTask.taskIdentifier
        guard let role = roles.removeValue(forKey: taskID),
              let itemID = taskItem.removeValue(forKey: taskID) else { return }

        switch role {
        case .direct:
            guard let item = directItems.removeValue(forKey: taskID) else { return }
            tasksByItem[item.id]?.removeAll { $0.taskIdentifier == taskID }
            let suggested = downloadTask.response?.suggestedFilename ?? item.fileName
            let destination = TabController.uniqueDestination(in: AppDatabase.downloadsDirectory,
                                                              fileName: suggested)
            do {
                try FileManager.default.moveItem(at: location, to: destination)
            } catch {
                item.state = .failed
                item.errorText = error.localizedDescription
                return
            }
            tasksByItem.removeValue(forKey: item.id)
            item.progress = 1
            item.state = .finished
            item.localURL = destination
            record(item, at: destination)

        case .mergeVideo, .mergeAudio:
            guard let job = mergeJobs[itemID] else { return }
            let temp = role == .mergeVideo ? job.videoTemp : job.audioTemp
            try? FileManager.default.removeItem(at: temp)
            do {
                try FileManager.default.moveItem(at: location, to: temp)
            } catch {
                try? FileManager.default.removeItem(at: temp)
                mergeJobs.removeValue(forKey: itemID)
                abortMergeTasks(itemID)
                job.item.state = .failed
                job.item.errorText = error.localizedDescription
                return
            }
            if role == .mergeVideo {
                job.videoReady = true
            } else {
                job.audioReady = true
            }
            if job.videoReady && job.audioReady {
                startMerge(job)
            }
        }
    }

    func urlSession(_ session: URLSession,
                    task: URLSessionTask,
                    didCompleteWithError error: Error?) {
        guard let error else { return }
        let taskID = task.taskIdentifier
        guard let role = roles[taskID], let itemID = taskItem[taskID] else { return }
        roles.removeValue(forKey: taskID)
        taskItem.removeValue(forKey: taskID)

        switch role {
        case .direct:
            guard let item = directItems.removeValue(forKey: taskID) else { return }
            tasksByItem[item.id]?.removeAll { $0.taskIdentifier == taskID }
            if tasksByItem[item.id]?.isEmpty ?? true {
                tasksByItem.removeValue(forKey: item.id)
            }
            if (error as NSError).code == NSURLErrorCancelled || item.state == .cancelled {
                item.state = .cancelled
            } else {
                item.state = .failed
                item.errorText = error.localizedDescription
            }

        case .mergeVideo, .mergeAudio:
            let job = mergeJobs.removeValue(forKey: itemID)
            abortMergeTasks(itemID)
            if let job { cleanTemps(job) }
            let item = job?.item ?? (items.first { $0.id == itemID })
            guard let item else { return }
            if (error as NSError).code == NSURLErrorCancelled || item.state == .cancelled {
                item.state = .cancelled
            } else {
                item.state = .failed
                item.errorText = error.localizedDescription
            }
        }
    }
}

enum CookieBridge {
    static let desktopUA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"

    static func cookies(for url: URL, privateMode: Bool, completion: @escaping ([HTTPCookie]) -> Void) {
        let store = privateMode ? WKWebsiteDataStore.nonPersistent() : WKWebsiteDataStore.default()
        store.httpCookieStore.getAllCookies { all in
            let host = url.host ?? ""
            let matched = all.filter { cookie in
                let domain = cookie.domain.hasPrefix(".") ? String(cookie.domain.dropFirst()) : cookie.domain
                return host == domain || host.hasSuffix("." + domain)
            }
            DispatchQueue.main.async { completion(matched) }
        }
    }
}
