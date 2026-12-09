import SwiftUI
import UIKit

struct BrowserBottomBar: View {
    @ObservedObject var tab: Tab
    @EnvironmentObject private var browser: BrowserState
    @ObservedObject private var settings = AppServices.shared.settings
    @ObservedObject private var adBlock = AppServices.shared.adBlock
    @ObservedObject private var passwords = AppServices.shared.passwords

    @StateObject private var suggestions = SuggestionProvider()
    @StateObject private var voice = VoiceSearchController()
    @FocusState private var omniboxFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            if omniboxFocused && !suggestions.results.isEmpty {
                suggestionList
                    .transition(.opacity)
            }

            Rectangle()
                .fill(Color.secondary.opacity(0.15))
                .frame(height: 0.5)

            VStack(spacing: 8) {
                if tab.isLoading {
                    ProgressView(value: max(0.02, tab.progress))
                        .progressViewStyle(.linear)
                        .tint(Theme.accent)
                        .frame(height: 2)
                        .padding(.horizontal, 18)
                }

                omniboxRow
                toolbarRow
            }
            .padding(.vertical, 8)
            .background(.ultraThinMaterial)
        }
        .onChange(of: omniboxFocused) { focused in
            browser.isOmniboxFocused = focused
            if focused {
                suggestions.update(query: browser.omniboxText,
                                   database: browser.services.database,
                                   settings: settings)
            } else {
                suggestions.clear()
            }
        }
        .onChange(of: browser.omniboxText) { text in
            if omniboxFocused {
                suggestions.update(query: text, database: browser.services.database, settings: settings)
            }
        }
        .onChange(of: browser.selectedTabID) { _ in
            omniboxFocused = false
        }
        .onChange(of: tab.urlString) { value in
            if !omniboxFocused && !tab.isShowingStartPage {
                browser.omniboxText = value
            }
        }
        .onChange(of: voice.transcript) { text in
            if !text.isEmpty {
                browser.omniboxText = text
            }
        }
        .onChange(of: voice.isRecording) { recording in
            if recording {
                omniboxFocused = true
            }
        }
        .alert("Không dùng được giọng nói", isPresented: Binding(
            get: { voice.errorText != nil },
            set: { if !$0 { voice.errorText = nil } })) {
            Button("OK", role: .cancel) { voice.errorText = nil }
        } message: {
            Text(voice.errorText ?? "")
        }
    }

    // MARK: Omnibox

    private var omniboxRow: some View {
        HStack(spacing: 8) {
            Image(systemName: addressIcon)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(tab.urlString.hasPrefix("https://") ? Color.green : Color.secondary)
                .frame(width: 18)

            TextField("Tìm kiếm hoặc nhập địa chỉ", text: $browser.omniboxText)
                .font(.system(size: 15))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.webSearch)
                .submitLabel(.go)
                .focused($omniboxFocused)
                .onSubmit(submit)

            if !browser.omniboxText.isEmpty {
                Button {
                    browser.omniboxText = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Xoá")
            }

            if canFillPassword {
                Button {
                    browser.present(.passwords)
                } label: {
                    Image(systemName: "key.fill")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(Theme.accent)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Điền mật khẩu đã lưu")
            }

            Button {
                voice.toggle()
            } label: {
                Image(systemName: voice.isRecording ? "mic.fill" : "mic")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(voice.isRecording ? Theme.destructive : Color.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Tìm bằng giọng nói")

            Button {
                tab.isLoading ? tab.stopLoading() : tab.reload()
            } label: {
                Image(systemName: tab.isLoading ? "xmark" : "arrow.clockwise")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tab.isLoading ? "Dừng" : "Tải lại")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Color(uiColor: .secondarySystemBackground))
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.horizontal, 10)
    }

    private var addressIcon: String {
        if tab.isShowingStartPage { return "magnifyingglass" }
        if tab.urlString.hasPrefix("https://") { return "lock.fill" }
        return "globe"
    }

    // MARK: Toolbar

    private var toolbarRow: some View {
        HStack {
            toolbarButton("chevron.backward", label: "Quay lại", enabled: tab.canGoBack) {
                tab.goBack()
            }
            toolbarButton("chevron.forward", label: "Tiến tới", enabled: tab.canGoForward) {
                tab.goForward()
            }
            toolbarButton("house", label: "Trang chủ", enabled: true) {
                tab.goToStartPage()
            }

            shieldButton

            Spacer()

            Button {
                browser.showTabGrid = true
            } label: {
                ZStack {
                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                        .strokeBorder(Color.primary.opacity(0.65), lineWidth: 1.6)
                        .frame(width: 21, height: 21)
                    Text("\(browser.tabs.count)")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(.primary)
                }
                .frame(width: 40, height: 34)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Tab")

            toolbarButton("ellipsis.circle", label: "Menu", enabled: true) {
                browser.present(.menu)
            }
        }
        .padding(.horizontal, 6)
    }

    // MARK: Shield

    private var currentHost: String? {
        guard !tab.isShowingStartPage, let host = URL(string: tab.urlString)?.host else { return nil }
        return host
    }

    private var isProtected: Bool {
        guard let host = currentHost else { return settings.blockAds }
        return adBlock.isProtecting(host: host, settings: settings)
    }

    private var canFillPassword: Bool {
        guard let host = currentHost, tab.hasLoginForm else { return false }
        return !passwords.credentials(for: host).isEmpty
    }

    @ViewBuilder
    private var shieldButton: some View {
        Button {
            toggleShield()
        } label: {
            Image(systemName: shieldSymbol)
                .font(.system(size: 17, weight: .regular))
                .foregroundStyle(isProtected ? Theme.accent : Color.secondary)
                .frame(width: 40, height: 34)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(currentHost == nil)
        .opacity(currentHost == nil ? 0.28 : 1)
        .accessibilityLabel(isProtected ? "Đang chặn quảng cáo" : "Chặn quảng cáo đang tắt")
    }

    private var shieldSymbol: String {
        if !settings.blockAds { return "shield.slash" }
        return isProtected ? "shield.lefthalf.filled" : "shield.slash"
    }

    private func toggleShield() {
        guard let host = currentHost else { return }
        if adBlock.isAllowed(host) {
            adBlock.setAllowed(false, host: host)
            browser.showToast("Đã bật chặn quảng cáo cho \(host)")
        } else {
            adBlock.setAllowed(true, host: host)
            browser.showToast("Đã tắt chặn quảng cáo cho \(host)")
        }
        adBlock.apply(to: tab.webView.configuration.userContentController,
                      host: host,
                      settings: settings)
        tab.reload()
    }

    private func toolbarButton(_ symbol: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 19, weight: .regular))
                .frame(width: 40, height: 34)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.28)
        .accessibilityLabel(label)
    }

    // MARK: Suggestions

    private var suggestionList: some View {
        VStack(spacing: 0) {
            ForEach(Array(suggestions.results.prefix(7))) { suggestion in
                Button {
                    choose(suggestion)
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: icon(for: suggestion.kind))
                            .font(.system(size: 14))
                            .foregroundStyle(.secondary)
                            .frame(width: 20)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(suggestion.text)
                                .font(.system(size: 15))
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            if let detail = suggestion.detail, suggestion.kind != .search {
                                Text(detail)
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if suggestion.id != suggestions.results.prefix(7).last?.id {
                    Divider().padding(.leading, 48)
                }
            }
        }
        .background(.regularMaterial)
    }

    private func icon(for kind: Suggestion.Kind) -> String {
        switch kind {
        case .history: return "clock.arrow.circlepath"
        case .bookmark: return "bookmark"
        case .search: return "magnifyingglass"
        }
    }

    private func choose(_ suggestion: Suggestion) {
        omniboxFocused = false
        if voice.isRecording { voice.stop() }
        browser.omniboxText = suggestion.target
        suggestions.clear()
        switch suggestion.kind {
        case .search, .history, .bookmark:
            browser.openURLInCurrentTab(suggestion.target)
        }
    }

    private func submit() {
        let text = browser.omniboxText
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        omniboxFocused = false
        if voice.isRecording { voice.stop() }
        suggestions.clear()
        browser.openURLInCurrentTab(text)
    }
}
