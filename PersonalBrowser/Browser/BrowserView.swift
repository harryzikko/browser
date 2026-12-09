import SwiftUI
import UIKit
import WebKit

struct WebViewContainer: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context: Context) -> WKWebView {
        webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

struct BrowserView: View {
    @EnvironmentObject private var browser: BrowserState
    @ObservedObject private var settings = AppServices.shared.settings

    var body: some View {
        ZStack(alignment: .top) {
            Color(uiColor: .systemBackground).ignoresSafeArea()

            if let tab = browser.selectedTab {
                tabContent(tab)
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        BrowserBottomBar(tab: tab)
                    }
            }

            if let toast = browser.toast {
                Text(toast)
                    .font(.footnote.weight(.medium))
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.ultraThinMaterial, in: Capsule())
                    .padding(.top, 8)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(5)
            }
        }
    }

    @ViewBuilder
    private func tabContent(_ tab: Tab) -> some View {
        ZStack(alignment: .bottomTrailing) {
            if tab.isShowingStartPage {
                NewTabPage(tab: tab)
                    .transition(.opacity)
            } else if let error = tab.lastError, !tab.hasPage {
                ErrorPageView(tab: tab, message: error)
            } else {
                WebViewContainer(webView: tab.webView)
                    .id(tab.id)
            }

            MediaBadge(tab: tab)
                .padding(.trailing, 14)
                .padding(.bottom, 14)

            if let host = tab.safetyWarning {
                SafetyWarningView(host: host,
                                  onBack: { tab.dismissSafetyWarning() },
                                  onContinue: { tab.proceedPastSafetyWarning() })
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .transition(.opacity)
                    .zIndex(8)
            }
        }
    }
}

private struct MediaBadge: View {
    @ObservedObject var tab: Tab
    @ObservedObject var media: MediaStore
    @EnvironmentObject private var browser: BrowserState

    init(tab: Tab) {
        _tab = ObservedObject(wrappedValue: tab)
        _media = ObservedObject(wrappedValue: tab.media)
    }

    var body: some View {
        if !tab.isShowingStartPage && !media.isEmpty {
            Button {
                browser.present(.media)
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "arrow.down.circle.fill")
                    Text("\(media.items.count)")
                        .font(.caption.weight(.bold))
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(.thinMaterial, in: Capsule())
                .overlay(Capsule().strokeBorder(.white.opacity(0.15)))
            }
            .buttonStyle(.plain)
            .transition(.scale.combined(with: .opacity))
        }
    }
}
