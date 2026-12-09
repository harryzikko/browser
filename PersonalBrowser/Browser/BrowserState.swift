import Foundation
import SwiftUI
import Combine

enum BrowserSheet: String, Identifiable {
    case menu, media, history, bookmarks, downloads, reader, playlist, findInPage, passwords
    var id: String { rawValue }
}

final class BrowserState: ObservableObject {
    let services: AppServices

    @Published var tabs: [Tab] = []
    @Published var selectedTabID: UUID?
    @Published var closedTabs: [ClosedTabRecord] = []

    @Published var showSettings = false
    @Published var showTabGrid = false
    @Published var sheet: BrowserSheet?

    @Published var omniboxText = ""
    @Published var isOmniboxFocused = false
    @Published var toast: String?

    private var didBootstrap = false
    private var toastWorkItem: DispatchWorkItem?

    init(services: AppServices = .shared) {
        self.services = services
    }

    // MARK: Bootstrap

    func bootstrap() {
        guard !didBootstrap else { return }
        didBootstrap = true

        services.adBlock.onListsChanged = { [weak self] in
            self?.reapplyContentBlocking()
        }
        services.adBlock.compile { [weak self] in
            self?.reapplyContentBlocking()
        }

        if services.settings.autoUpdateResources,
           !services.settings.updateURL.trimmingCharacters(in: .whitespaces).isEmpty {
            services.updater.check(urlString: services.settings.updateURL) { [weak self] in
                guard let self,
                      self.services.updater.statusText.hasPrefix("Đã cập nhật") else { return }
                self.services.safeBrowsing.reload()
                self.services.adBlock.reload()
            }
        }

        if tabs.isEmpty {
            newTab(privateMode: services.settings.privateByDefault, select: true)
        }
    }

    // MARK: Tabs

    var selectedTab: Tab? {
        guard let selectedTabID else { return tabs.first }
        return tabs.first { $0.id == selectedTabID }
    }

    var privateTabCount: Int {
        tabs.filter(\.isPrivate).count
    }

    func tabIndex(_ tab: Tab) -> Int? {
        tabs.firstIndex { $0.id == tab.id }
    }

    @discardableResult
    func newTab(privateMode: Bool = false, select: Bool = true) -> Tab {
        let tab = Tab(isPrivate: privateMode, settings: services.settings)
        tab.browser = self
        tabs.append(tab)
        if select {
            selectTab(tab)
            omniboxText = ""
        }
        return tab
    }

    func selectTab(_ tab: Tab) {
        selectedTabID = tab.id
        omniboxText = tab.isShowingStartPage ? "" : tab.urlString
        isOmniboxFocused = false
    }

    func closeTab(_ tab: Tab) {
        noteClosedTab(tab)
        tab.teardown()
        tabs.removeAll { $0.id == tab.id }

        if selectedTabID == tab.id {
            selectedTabID = tabs.last?.id
            if let next = selectedTab {
                omniboxText = next.isShowingStartPage ? "" : next.urlString
            } else {
                omniboxText = ""
            }
        }

        if tabs.isEmpty {
            newTab(privateMode: tab.isPrivate, select: true)
        }
    }

    func closeAll() {
        for tab in tabs {
            tab.teardown()
            noteClosedTab(tab)
        }
        tabs.removeAll()
        selectedTabID = nil
        newTab(privateMode: false, select: true)
    }

    private func noteClosedTab(_ tab: Tab) {
        guard tab.hasPage, !tab.isPrivate,
              tab.urlString.hasPrefix("http"), !tab.isShowingStartPage else { return }
        closedTabs.insert(ClosedTabRecord(title: tab.displayTitle, url: tab.urlString), at: 0)
        if closedTabs.count > 15 { closedTabs.removeLast(closedTabs.count - 15) }
    }

    func restoreClosedTab() {
        guard let record = closedTabs.first else {
            showToast("Không có tab nào để mở lại")
            return
        }
        closedTabs.removeFirst()
        openInNewTab(record.url, privateMode: false, select: true)
    }

    // MARK: Navigation

    func openInNewTab(_ urlString: String, privateMode: Bool, select: Bool = true) {
        let tab = newTab(privateMode: privateMode, select: select)
        tab.load(urlString)
    }

    func openURLInCurrentTab(_ text: String) {
        guard let tab = selectedTab else { return }
        tab.load(text)
        isOmniboxFocused = false
    }

    func reloadAllTabs() {
        for tab in tabs where tab.hasPage {
            tab.reload()
        }
    }

    func setNightModeAll(_ enabled: Bool) {
        services.settings.nightMode = enabled
        for tab in tabs {
            tab.setNightMode(enabled)
        }
    }

    func setAppInBackground(_ background: Bool) {
        for tab in tabs {
            tab.setAppBackground(background)
        }
    }

    func toggleBookmarkForCurrentPage() {
        guard let tab = selectedTab, tab.hasPage else { return }
        services.database.toggleBookmark(url: tab.urlString, title: tab.displayTitle)
        let added = services.database.isBookmarked(url: tab.urlString)
        showToast(added ? "Đã thêm dấu trang" : "Đã xoá dấu trang")
    }

    func reapplyContentBlocking() {
        for tab in tabs {
            if let host = URL(string: tab.urlString)?.host {
                tab.applyContentBlocking(for: host)
            }
        }
    }

    // MARK: UI helpers

    func showToast(_ message: String) {
        toastWorkItem?.cancel()
        withAnimation { toast = message }
        let work = DispatchWorkItem { [weak self] in
            withAnimation { self?.toast = nil }
        }
        toastWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.2, execute: work)
    }

    func present(_ sheet: BrowserSheet) {
        self.sheet = sheet
    }
}
