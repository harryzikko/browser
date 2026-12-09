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
            } else {
                WebViewContainer(webView: tab.webView)
                    .id(tab.id)

                if let error = tab.lastError, !tab.hasPage {
                    ErrorCard(message: error) {
                        tab.reload()
                    }
                }
            }

            MediaBadge(tab: tab)
                .padding(.trailing, 14)
                .padding(.bottom, 14)
        }
    }
}

private struct ErrorCard: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: 34))
                .foregroundStyle(.secondary)
            Text("Không tải được trang")
                .font(.headline)
            Text(message)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("Thử lại", action: retry)
                .buttonStyle(.borderedProminent)
        }
        .padding(24)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(32)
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
