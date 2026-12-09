import SwiftUI

struct BrowserMenu: View {
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var settings = AppServices.shared.settings
    @ObservedObject private var database = AppServices.shared.database
    @ObservedObject private var adBlock = AppServices.shared.adBlock
    @ObservedObject private var passwords = AppServices.shared.passwords

    @State private var shareURL: URL?

    private var tab: Tab? { browser.selectedTab }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row("plus.square", "Tab mới") {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            browser.newTab(privateMode: false, select: true)
                        }
                    }
                    row("eye.slash", "Tab ẩn danh mới") {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            browser.newTab(privateMode: true, select: true)
                        }
                    }
                    if let tab {
                        row("xmark.square", "Đóng tab") {
                            dismiss()
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                                browser.closeTab(tab)
                            }
                        }
                    }
                    if !browser.closedTabs.isEmpty {
                        row("arrow.uturn.backward", "Mở lại tab đã đóng") {
                            browser.restoreClosedTab()
                            dismiss()
                        }
                    }
                }

                Section {
                    if let tab {
                        let bookmarked = database.isBookmarked(url: tab.urlString)
                        row(bookmarked ? "bookmark.fill" : "bookmark", bookmarked ? "Bỏ dấu trang" : "Thêm dấu trang") {
                            browser.toggleBookmarkForCurrentPage()
                            dismiss()
                        }
                    }
                    row("clock.arrow.circlepath", "Lịch sử") { open(.history) }
                    row("bookmark", "Dấu trang") { open(.bookmarks) }
                    row("arrow.down.circle", "Tải xuống") { open(.downloads) }
                    row("music.note.list", "Danh sách phát") { open(.playlist) }
                    if let tab, tab.hasLoginForm,
                       let host = URL(string: tab.urlString)?.host,
                       !passwords.credentials(for: host).isEmpty {
                        row("key.fill", "Điền mật khẩu cho \(host)") { open(.passwords) }
                    } else {
                        row("key", "Mật khẩu") { open(.passwords) }
                    }
                }

                Section {
                    if let tab, !tab.isShowingStartPage {
                        row("doc.text.magnifyingglass", "Tìm trong trang") { open(.findInPage) }
                        row("text.book.closed", "Chế độ đọc") { open(.reader) }
                        row("arrow.down.to.line", "Phương tiện trên trang (\(tab.media.items.count))") {
                            open(.media)
                        }
                        Toggle(isOn: Binding(
                            get: { tab.isDesktopSite },
                            set: { tab.setDesktopSite($0) })) {
                            Label("Trang desktop", systemImage: "desktopcomputer")
                        }
                    }
                    Toggle(isOn: Binding(
                        get: { settings.nightMode },
                        set: { browser.setNightModeAll($0) })) {
                        Label("Chế độ tối", systemImage: "moon")
                    }
                }

                if let tab, tab.hasPage, let host = URL(string: tab.urlString)?.host {
                    Section {
                        Toggle(isOn: Binding(
                            get: { adBlock.isAllowed(host) },
                            set: { allowed in
                                adBlock.setAllowed(allowed, host: host)
                                tab.reload()
                            })) {
                            Label("Tắt chặn quảng cáo cho trang này", systemImage: "shield.slash")
                        }
                    } footer: {
                        if adBlock.isAllowed(host) {
                            Text("Trang \(host) nằm trong danh sách tin cậy.")
                        }
                    }
                }

                Section {
                    if let tab, let url = URL(string: tab.urlString), tab.hasPage {
                        Button {
                            shareURL = url
                        } label: {
                            Label("Chia sẻ", systemImage: "square.and.arrow.up")
                        }
                        Button {
                            PageShare.copyToClipboard(tab.urlString)
                            browser.showToast("Đã chép liên kết")
                            dismiss()
                        } label: {
                            Label("Chép liên kết", systemImage: "doc.on.doc")
                        }
                    }
                    row("gear", "Cài đặt") {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                            browser.showSettings = true
                        }
                    }
                }
            }
            .navigationTitle("Menu")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
            .sheet(item: Binding(
                get: { shareURL.map { ShareURL(url: $0) } },
                set: { if $0 == nil { shareURL = nil } })) { wrapper in
                    ShareSheet(url: wrapper.url)
                }
        }
    }

    private func row(_ symbol: String, _ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: symbol)
                .foregroundStyle(.primary)
        }
    }

    private func open(_ sheet: BrowserSheet) {
        dismiss()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
            browser.present(sheet)
        }
    }
}

private struct ShareURL: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}
