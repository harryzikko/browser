import SwiftUI
import WebKit
import UniformTypeIdentifiers

struct SettingsView: View {
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss

    @ObservedObject private var settings = AppServices.shared.settings
    @ObservedObject private var database = AppServices.shared.database
    @ObservedObject private var adBlock = AppServices.shared.adBlock
    @ObservedObject private var updater = AppServices.shared.updater
    @ObservedObject private var safeBrowsing = AppServices.shared.safeBrowsing

    @State private var confirmClearHistory = false
    @State private var confirmClearData = false
    @State private var showBookmarkImporter = false
    @State private var showPasswords = false
    @State private var importMessage = ""
    @State private var showImportResult = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Tìm kiếm") {
                    Picker("Công cụ tìm kiếm", selection: $settings.searchEngine) {
                        ForEach(SearchEngine.allCases) { engine in
                            Text(engine.title).tag(engine)
                        }
                    }
                    HStack {
                        Text("Trang chủ")
                        Spacer()
                        TextField("https://…", text: $settings.homepage)
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            .foregroundStyle(.secondary)
                    }
                    Toggle("Gợi ý khi gõ", isOn: $settings.suggestionsEnabled)
                }

                Section {
                    Toggle("Chặn quảng cáo", isOn: $settings.blockAds)
                    Toggle("Chặn cửa sổ bật lên", isOn: $settings.blockPopups)
                    Toggle("Chặn ảnh", isOn: $settings.blockImages)
                    Toggle("Chặn script", isOn: $settings.blockScripts)
                    Toggle("Cảnh báo trang lừa đảo / độc hại", isOn: $settings.safetyWarnings)
                } header: {
                    Text("Bảo vệ")
                } footer: {
                    Text("Bộ luật EasyList + EasyPrivacy chuyển sang WKContentRuleList. Nút khiên trên thanh công cụ tắt/bật chặn riêng cho từng trang.")
                }

                Section {
                    HStack {
                        Text("Bộ lọc đang dùng")
                        Spacer()
                        Text(adBlock.isReady ? "\(adBlock.totalRules) rule" : "Đang biên dịch…")
                            .foregroundStyle(.secondary)
                    }
                    HStack {
                        Text("Nguồn")
                        Spacer()
                        Text("EasyList + EasyPrivacy")
                            .foregroundStyle(.secondary)
                    }
                    if !adBlock.generated.isEmpty {
                        HStack {
                            Text("Cập nhật")
                            Spacer()
                            Text(adBlock.generated)
                                .foregroundStyle(.secondary)
                        }
                    }
                    HStack {
                        Text("Danh sách cảnh báo")
                        Spacer()
                        Text("\(safeBrowsing.domainCount) tên miền")
                            .foregroundStyle(.secondary)
                    }
                    if ruleListsAreDownloaded {
                        Label("Đang dùng bộ luật tải về", systemImage: "arrow.down.circle")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                } header: {
                    Text("Bộ luật chặn")
                }

                Section {
                    HStack {
                        Text("Manifest")
                        Spacer()
                        TextField("https://…", text: $settings.updateURL)
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            .foregroundStyle(.secondary)
                    }
                    Toggle("Tự kiểm tra khi mở app", isOn: $settings.autoUpdateResources)
                    Button {
                        checkUpdates()
                    } label: {
                        HStack {
                            Text("Kiểm tra ngay")
                            Spacer()
                            if updater.isUpdating { ProgressView() }
                        }
                    }
                    .disabled(updater.isUpdating ||
                              settings.updateURL.trimmingCharacters(in: .whitespaces).isEmpty)
                    if updater.hasDownloadedResources {
                        Button("Xoá bản tải về, dùng bản trong app", role: .destructive) {
                            updater.revertAll()
                            safeBrowsing.reload()
                            adBlock.reload()
                            browser.showToast("Đã quay về bản trong app")
                        }
                    }
                    Text(updater.statusText)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                } header: {
                    Text("Cập nhật từ xa")
                } footer: {
                    Text("Manifest tải pb_*.js và bộ luật chặn mới. Script phải có SHA-256 khớp thì mới được ghi; script mới áp dụng cho tab mở sau, luật chặn được biên dịch lại ngay.")
                }

                if !adBlock.allowlist.isEmpty {
                    Section("Trang tin cậy") {
                        ForEach(adBlock.allowlist.sorted(), id: \.self) { host in
                            HStack {
                                Text(host)
                                    .font(.system(size: 13))
                                Spacer()
                                Button("Bỏ") {
                                    adBlock.setAllowed(false, host: host)
                                    browser.reapplyContentBlocking()
                                }
                                .font(.system(size: 12))
                                .buttonStyle(.borderless)
                            }
                        }
                    }
                }

                Section("Hiển thị") {
                    Toggle("Chế độ tối", isOn: Binding(
                        get: { settings.nightMode },
                        set: { browser.setNightModeAll($0) }))
                    Stepper("Cỡ chữ chế độ đọc: \(settings.readerFontSize)",
                            value: $settings.readerFontSize, in: 14...28)
                }

                Section {
                    Toggle("Dò phương tiện trên trang", isOn: $settings.mediaDetection)
                    Toggle("YouTube phát nền", isOn: $settings.youTubeBackgroundPlayback)
                    Picker("Chất lượng HLS tối đa", selection: $settings.hlsMaxHeight) {
                        Text("480p").tag(480)
                        Text("720p").tag(720)
                        Text("1080p").tag(1080)
                        Text("1440p").tag(1440)
                        Text("2160p").tag(2160)
                    }
                    Toggle("Tiếp tục xem video", isOn: $settings.videoResume)
                    Toggle("Tự tải phụ đề", isOn: $settings.subtitlesEnabled)
                    Toggle("Tải bằng dữ liệu di động", isOn: $settings.downloadOnCellular)
                    Toggle("Ghép âm thanh và hình khi tải", isOn: $settings.autoMerge)
                } header: {
                    Text("Phương tiện")
                } footer: {
                    Text("Thay đổi phần dò phương tiện và phát nền áp dụng cho tab mở sau. Ghép A/V dùng AVFoundation: remux nếu codec hợp MP4, re-encode nếu không.")
                }

                Section("Riêng tư") {
                    Toggle("Mở tab ẩn danh theo mặc định", isOn: $settings.privateByDefault)
                    Toggle("Trang desktop mặc định", isOn: $settings.desktopSite)
                    Toggle("Khoá ứng dụng bằng Face ID / mật khẩu", isOn: $settings.appLockEnabled)
                    Toggle("Khoá khi có tab ẩn danh", isOn: $settings.lockPrivateTabs)
                    Toggle("Đóng tab khi app xuống nền", isOn: $settings.closeTabsOnExit)
                    Toggle("Lưu mật khẩu khi đăng nhập", isOn: $settings.savePasswords)
                    Button("Kho mật khẩu") { showPasswords = true }
                }

                Section("Dữ liệu") {
                    HStack {
                        Text("Lịch sử")
                        Spacer()
                        Text("\(database.history.count)")
                            .foregroundStyle(.secondary)
                    }
                    Button("Xoá lịch sử", role: .destructive) {
                        confirmClearHistory = true
                    }
                    Button("Xoá cookie và dữ liệu trang", role: .destructive) {
                        confirmClearData = true
                    }
                    Button("Xoá tiến độ xem video", role: .destructive) {
                        database.clearVideoProgress()
                        browser.showToast("Đã xoá tiến độ xem")
                    }
                    Button {
                        showBookmarkImporter = true
                    } label: {
                        Label("Nhập dấu trang từ Safari / Chrome", systemImage: "square.and.arrow.down")
                    }
                    HStack {
                        Text("Dung lượng tải xuống")
                        Spacer()
                        Text(downloadsSize)
                            .foregroundStyle(.secondary)
                    }
                }

                Section("Giới thiệu") {
                    HStack {
                        Text("Phiên bản")
                        Spacer()
                        Text(appVersion)
                            .foregroundStyle(.secondary)
                    }
                    HStack {
                        Text("Bộ máy")
                        Spacer()
                        Text("WKWebView")
                            .foregroundStyle(.secondary)
                    }
                    Text("Dự án cá nhân dựng lại trải nghiệm Cốc Cốc: tab, ẩn danh, chặn quảng cáo, dò và tải media. Không có đăng nhập, không có quảng cáo, không gửi dữ liệu ra ngoài.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Cài đặt")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
            .onChange(of: settings.blockAds) { _ in applyBlocking() }
            .onChange(of: settings.blockImages) { _ in applyBlocking() }
            .onChange(of: settings.blockScripts) { _ in applyBlocking() }
            .confirmationDialog("Xoá toàn bộ lịch sử?", isPresented: $confirmClearHistory, titleVisibility: .visible) {
                Button("Xoá tất cả", role: .destructive) { database.clearHistory() }
                Button("Huỷ", role: .cancel) {}
            }
            .confirmationDialog("Xoá cookie, cache và dữ liệu trang?", isPresented: $confirmClearData, titleVisibility: .visible) {
                Button("Xoá dữ liệu", role: .destructive) { clearWebsiteData() }
                Button("Huỷ", role: .cancel) {}
            }
            .fileImporter(isPresented: $showBookmarkImporter,
                          allowedContentTypes: [.html],
                          allowsMultipleSelection: false) { result in
                handleBookmarkImport(result)
            }
            .sheet(isPresented: $showPasswords) {
                PasswordListView()
                    .environmentObject(browser)
            }
            .alert("Nhập dấu trang", isPresented: $showImportResult) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(importMessage)
            }
        }
    }

    private func handleBookmarkImport(_ result: Result<[URL], Error>) {
        switch result {
        case .success(let urls):
            guard let url = urls.first else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else {
                importMessage = "Không đọc được tệp."
                showImportResult = true
                return
            }
            let html = String(data: data, encoding: .utf8)
                ?? String(data: data, encoding: .isoLatin1)
                ?? ""
            let items = BookmarkImporter.parse(html: html)
            guard !items.isEmpty else {
                importMessage = "Không tìm thấy dấu trang nào trong tệp HTML."
                showImportResult = true
                return
            }
            let outcome = database.importBookmarks(items)
            importMessage = "Đã nhập \(outcome.added) dấu trang, bỏ qua \(outcome.skipped)."
            showImportResult = true
        case .failure(let error):
            importMessage = error.localizedDescription
            showImportResult = true
        }
    }

    private func checkUpdates() {
        updater.check(urlString: settings.updateURL) {
            guard updater.statusText.hasPrefix("Đã cập nhật") else { return }
            AppServices.shared.safeBrowsing.reload()
            adBlock.reload()
            browser.showToast(updater.statusText)
        }
    }

    private func applyBlocking() {
        browser.reapplyContentBlocking()
        browser.selectedTab?.reload()
    }

    private func clearWebsiteData() {
        let store = WKWebsiteDataStore.default()
        store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                         modifiedSince: .distantPast) {
            DispatchQueue.main.async {
                browser.showToast("Đã xoá dữ liệu trang")
            }
        }
    }

    private var ruleListsAreDownloaded: Bool {
        ["easylist", "easyprivacy", "easylist_cosmetic"].contains {
            ResourceStore.isUpdated(name: $0, ext: "json")
        }
    }

    private var downloadsSize: String {
        let total = database.downloads.reduce(Int64(0)) { $0 + $1.sizeBytes }
        let formatter = ByteCountFormatter()
        formatter.countStyle = .file
        return formatter.string(fromByteCount: total)
    }

    private var appVersion: String {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "\(version) (\(build))"
    }
}
