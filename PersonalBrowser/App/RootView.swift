import SwiftUI
import LocalAuthentication

struct RootView: View {
    @EnvironmentObject private var browser: BrowserState
    @ObservedObject private var settings = AppServices.shared.settings
    @ObservedObject private var pinLock = AppServices.shared.pinLock
    @ObservedObject private var passwords = AppServices.shared.passwords
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            BrowserView()
                .environmentObject(browser)

            if pinLock.isLocked {
                LockScreenView(pinLock: pinLock)
                    .transition(.opacity)
                    .zIndex(10)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: pinLock.isLocked)
        .onAppear {
            if settings.appLockEnabled { pinLock.lockIfNeeded() }
        }
        .onOpenURL { url in
            handleIncomingURL(url)
        }
        .onChange(of: scenePhase) { phase in
            switch phase {
            case .background:
                browser.setAppInBackground(true)
                if settings.appLockEnabled { pinLock.forceLock() }
                if settings.lockPrivateTabs && browser.privateTabCount > 0 { pinLock.forceLock() }
                if settings.closeTabsOnExit { browser.closeAll() }
            case .active:
                browser.setAppInBackground(false)
                if settings.appLockEnabled { pinLock.lockIfNeeded() }
            default:
                break
            }
        }
        .fullScreenCover(isPresented: $browser.showSettings) {
            SettingsView()
                .environmentObject(browser)
        }
        .fullScreenCover(isPresented: $browser.showTabGrid) {
            TabGrid()
                .environmentObject(browser)
        }
        .sheet(item: $browser.sheet) { sheet in
            SheetHost(sheet: sheet)
                .environmentObject(browser)
        }
        .sheet(item: $passwords.pendingSave) { pending in
            SavePasswordSheet(pending: pending, manager: passwords)
        }
    }

    /// personalbrowser://open?url=…  and  personalbrowser://search?q=…
    private func handleIncomingURL(_ url: URL) {
        guard url.scheme?.lowercased() == "personalbrowser",
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return
        }
        let items = components.queryItems ?? []
        func value(_ name: String) -> String? {
            items.first { $0.name == name }?.value?
                .trimmingCharacters(in: .whitespacesAndNewlines)
        }
        switch components.host?.lowercased() {
        case "open":
            if let target = value("url"), !target.isEmpty {
                browser.openInNewTab(target, privateMode: false, select: true)
            }
        case "search":
            if let query = value("q"), !query.isEmpty {
                browser.openURLInCurrentTab(query)
            }
        case "playlist":
            if let target = value("url"), !target.isEmpty {
                let title = value("title") ?? URL(string: target)?.host ?? target
                browser.services.database.addToPlaylist(title: title,
                                                        url: target,
                                                        referer: nil,
                                                        kind: "video",
                                                        duration: 0)
                browser.showToast("Đã thêm vào danh sách phát")
            }
        default:
            if let target = value("url"), !target.isEmpty {
                browser.openURLInCurrentTab(target)
            }
        }
    }
}

private struct SheetHost: View {
    let sheet: BrowserSheet
    @EnvironmentObject private var browser: BrowserState

    var body: some View {
        switch sheet {
        case .menu:
            BrowserMenu()
        case .media:
            if let tab = browser.selectedTab {
                MediaPanel(tab: tab)
            }
        case .history:
            HistoryView()
        case .bookmarks:
            BookmarksView()
        case .downloads:
            DownloadsView()
        case .reader:
            if let tab = browser.selectedTab {
                ReaderSheet(tab: tab)
            }
        case .playlist:
            PlaylistView()
        case .findInPage:
            FindInPageView()
                .environmentObject(browser)
        case .passwords:
            PasswordListView()
                .environmentObject(browser)
        }
    }
}

struct LockScreenView: View {
    @ObservedObject var pinLock: PinLockManager
    @State private var message: String?

    var body: some View {
        VStack(spacing: 22) {
            Image(systemName: "lock.shield.fill")
                .font(.system(size: 54, weight: .semibold))
                .foregroundStyle(.tint)
            Text("Trình duyệt đã khoá")
                .font(.title2.weight(.semibold))
            Text("Mở khoá để tiếp tục duyệt web.")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            Button {
                pinLock.unlock { result in
                    if case .failure(let error) = result {
                        message = error.localizedDescription
                    }
                }
            } label: {
                Text("Mở khoá")
                    .font(.headline)
                    .padding(.horizontal, 36)
                    .padding(.vertical, 12)
            }
            .buttonStyle(.borderedProminent)

            if let message {
                Text(message)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.regularMaterial)
        .ignoresSafeArea()
    }
}
