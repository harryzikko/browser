import UIKit
import WebKit

final class TabController: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    weak var tab: Tab?

    private struct PendingDownload {
        let destination: URL
        let suggestedName: String
        let sourceURL: String
    }

    private var pendingDownloads: [ObjectIdentifier: PendingDownload] = [:]

    // MARK: Navigation policy

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        if let scheme = url.scheme?.lowercased(),
           !["http", "https", "file", "about", "data", "blob", "javascript"].contains(scheme) {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
            return
        }

        if navigationAction.targetFrame?.isMainFrame != false, let host = url.host {
            if AppServices.shared.settings.safetyWarnings,
               AppServices.shared.safeBrowsing.isUnsafe(host: host) {
                tab?.blockedURL = url
                tab?.safetyWarning = host
                tab?.isLoading = false
                decisionHandler(.cancel)
                return
            }
            tab?.applyContentBlocking(for: host)
        }

        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    // MARK: Navigation lifecycle

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        tab?.isLoading = true
        tab?.lastError = nil
        tab?.lastErrorCode = nil
        tab?.hasLoginForm = false
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        tab?.hasPage = true
        tab?.applyNightModeToCurrentPage()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let tab else { return }
        tab.isLoading = false
        tab.hasPage = true
        tab.applyNightModeToCurrentPage()
        tab.media.reset()
        let title = tab.title.isEmpty ? (webView.url?.host ?? "") : tab.title
        AppServices.shared.database.recordVisit(url: webView.url?.absoluteString ?? "", title: title)
        tab.restoreVideoProgress()
        tab.resolveYouTubeFromCurrentPage()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleFailure(error)
    }

    func webView(_ webView: WKWebView,
                 didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        handleFailure(error)
    }

    private func handleFailure(_ error: Error) {
        tab?.isLoading = false
        let nsError = error as NSError
        if nsError.code == NSURLErrorCancelled { return }
        if nsError.domain == "WebKitErrorDomain" {
            // Blocked by policy / unsupported URL — not worth surfacing.
            return
        }
        tab?.lastError = error.localizedDescription
        tab?.lastErrorCode = nsError.domain == NSURLErrorDomain ? nsError.code : nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: UI delegate (popups, JS dialogs)

    func webView(_ webView: WKWebView,
                 createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let tab, let browser = tab.browser else { return nil }
        let settings = AppServices.shared.settings

        guard let url = navigationAction.request.url,
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else {
            return nil
        }

        let recentGesture = Date().timeIntervalSince1970 - tab.lastGestureAt < 1.5
        if !settings.blockPopups || recentGesture {
            browser.openInNewTab(url.absoluteString, privateMode: tab.isPrivate, select: false)
        }
        return nil
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        presentAlert(title: (webView.url?.host ?? "Thông báo"), message: message, completion: completionHandler)
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        guard let presenter = topViewController() else {
            completionHandler(false)
            return
        }
        let alert = UIAlertController(title: webView.url?.host, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Huỷ", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        guard let presenter = topViewController() else {
            completionHandler(nil)
            return
        }
        let alert = UIAlertController(title: webView.url?.host, message: prompt, preferredStyle: .alert)
        alert.addTextField { field in field.text = defaultText }
        alert.addAction(UIAlertAction(title: "Huỷ", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
            completionHandler(alert.textFields?.first?.text)
        })
        presenter.present(alert, animated: true)
    }

    private func presentAlert(title: String, message: String, completion: @escaping () -> Void) {
        guard let presenter = topViewController() else {
            completion()
            return
        }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completion() })
        presenter.present(alert, animated: true)
    }

    private func topViewController() -> UIViewController? {
        guard let scene = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first(where: { $0.activationState == .foregroundActive }) else { return nil }
        var top = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }

    // MARK: Downloads

    func webView(_ webView: WKWebView,
                 navigationAction: WKNavigationAction,
                 didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView,
                 navigationResponse: WKNavigationResponse,
                 didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload,
                  decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let directory = AppDatabase.downloadsDirectory
        let safeName = Self.sanitizedFileName(suggestedFilename)
        let destination = Self.uniqueDestination(in: directory, fileName: safeName)

        pendingDownloads[ObjectIdentifier(download)] = PendingDownload(
            destination: destination,
            suggestedName: suggestedFilename,
            sourceURL: download.originalRequest?.url?.absoluteString ?? response.url?.absoluteString ?? ""
        )
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let pending = pendingDownloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let attributes = try? FileManager.default.attributesOfItem(atPath: pending.destination.path)
        let size = (attributes?[.size] as? NSNumber)?.int64Value ?? 0
        let file = DownloadedFile(
            title: pending.destination.lastPathComponent,
            fileName: pending.destination.lastPathComponent,
            sourceURL: pending.sourceURL,
            sizeBytes: size,
            kind: pending.destination.pathExtension.lowercased()
        )
        DispatchQueue.main.async {
            AppServices.shared.database.addDownload(file)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        pendingDownloads.removeValue(forKey: ObjectIdentifier(download))
        NSLog("[Download] failed: \(error.localizedDescription)")
    }

    static func sanitizedFileName(_ name: String) -> String {
        let invalid = CharacterSet(charactersIn: "\\/:*?\"<>|\n\r")
        let cleaned = name.components(separatedBy: invalid).joined(separator: "-")
        let trimmed = cleaned.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "download" : String(trimmed.prefix(120))
    }

    static func uniqueDestination(in directory: URL, fileName: String) -> URL {
        let base = (fileName as NSString).deletingPathExtension
        let ext = (fileName as NSString).pathExtension
        var candidate = directory.appendingPathComponent(fileName)
        var counter = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            let suffix = ext.isEmpty ? "" : ".\(ext)"
            candidate = directory.appendingPathComponent("\(base) (\(counter))\(suffix)")
            counter += 1
        }
        return candidate
    }
}
