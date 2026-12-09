import SwiftUI
import WebKit

struct FindInPageView: View {
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss

    @State private var query = ""
    @State private var status: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(.secondary)
                    TextField("Từ cần tìm", text: $query)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focused)
                        .onSubmit { search(forward: true) }
                    if !query.isEmpty {
                        Button {
                            query = ""
                            status = nil
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .pillField()

                HStack(spacing: 22) {
                    Button {
                        search(forward: false)
                    } label: {
                        Label("Trước", systemImage: "chevron.up")
                    }
                    .disabled(query.isEmpty)

                    Button {
                        search(forward: true)
                    } label: {
                        Label("Sau", systemImage: "chevron.down")
                    }
                    .disabled(query.isEmpty)
                }
                .font(.system(size: 14))

                if let status {
                    Text(status)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }

                Spacer()
            }
            .padding(20)
            .navigationTitle("Tìm trong trang")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
            .onAppear { focused = true }
            .onChange(of: query) { value in
                if value.isEmpty {
                    status = nil
                } else {
                    search(forward: true)
                }
            }
        }
        .presentationDetents([.height(230)])
    }

    private func search(forward: Bool) {
        guard !query.isEmpty, let tab = browser.selectedTab else { return }
        let configuration = WKFindConfiguration()
        configuration.backwards = !forward
        configuration.wraps = true
        configuration.caseSensitive = false

        tab.webView.find(query, configuration: configuration) { result in
            status = result.matchFound ? "Đã tìm thấy “\(query)”" : "Không tìm thấy “\(query)”"
        }
    }
}

struct ReaderSheet: View {
    let tab: Tab
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var settings = AppServices.shared.settings

    @State private var content: ReaderContent?
    @State private var isLoading = true

    var body: some View {
        NavigationStack {
            Group {
                if let content {
                    ReaderWebView(content: content, fontSize: settings.readerFontSize, privateMode: tab.isPrivate)
                        .id(content.title)
                } else if isLoading {
                    VStack(spacing: 12) {
                        ProgressView()
                        Text("Đang trích nội dung…")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    VStack(spacing: 12) {
                        Image(systemName: "text.book.closed")
                            .font(.system(size: 38))
                            .foregroundStyle(.secondary)
                        Text("Trang này không có nội dung đọc được")
                            .font(.headline)
                        Text("Thử lại sau khi trang tải xong hoàn toàn.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .navigationTitle(content?.title ?? "Chế độ đọc")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
                ToolbarItem(placement: .topBarLeading) {
                    HStack(spacing: 12) {
                        Button {
                            settings.readerFontSize = max(14, settings.readerFontSize - 1)
                        } label: {
                            Image(systemName: "textformat.size.smaller")
                        }
                        Button {
                            settings.readerFontSize = min(28, settings.readerFontSize + 1)
                        } label: {
                            Image(systemName: "textformat.size.larger")
                        }
                    }
                }
            }
        }
        .task {
            tab.extractReader { result in
                isLoading = false
                content = result
            }
        }
    }
}

private struct ReaderWebView: UIViewRepresentable {
    let content: ReaderContent
    let fontSize: Int
    let privateMode: Bool

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.websiteDataStore = privateMode ? .nonPersistent() : .default()
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        context.coordinator.load(content, fontSize: fontSize, into: webView, force: true)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.load(content, fontSize: fontSize, into: webView, force: false)
    }

    final class Coordinator {
        private var lastKey = ""

        func load(_ content: ReaderContent, fontSize: Int, into webView: WKWebView, force: Bool) {
            let key = "\(fontSize)-\(content.title)-\(content.html.count)"
            guard force || key != lastKey else { return }
            lastKey = key

            let title = Self.escape(content.title)
            let css = """
            :root { color-scheme: light dark; }
            body { margin: 0; padding: 18px 18px 70px; font-size: \(fontSize)px; line-height: 1.68;
                   font-family: -apple-system, "Helvetica Neue", sans-serif;
                   color: #1c1c1e; background: #ffffff; }
            @media (prefers-color-scheme: dark) {
              body { color: #e6e6ea; background: #101013; }
              a { color: #7cb8ff; }
            }
            h1 { font-size: 1.55em; line-height: 1.28; margin: 0 0 0.7em; }
            h2, h3, h4 { line-height: 1.35; }
            p { margin: 0 0 1em; }
            img, video, iframe, figure { max-width: 100%; height: auto; }
            img { border-radius: 8px; display: block; margin: 1em auto; }
            pre, code { white-space: pre-wrap; word-break: break-word; }
            blockquote { margin: 1em 0; padding-left: 14px; border-left: 3px solid #9994; color: inherit; }
            a { color: #0a66c2; }
            """

            let html = """
            <!doctype html>
            <html><head>
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <style>\(css)</style>
            </head><body>
            <h1>\(title)</h1>
            <div class="pb-content">\(content.html)</div>
            </body></html>
            """

            let base = URL(string: content.sourceURL)
            webView.loadHTMLString(html, baseURL: base)
        }

        private static func escape(_ text: String) -> String {
            text.replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
                .replacingOccurrences(of: "\"", with: "&quot;")
        }
    }
}
