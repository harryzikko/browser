import SwiftUI
import UIKit

/// Native error page with the reason, retry and escape hatches — the
/// equivalent of CocCoc's bundled `error_page_*.html`, but localised and
/// rendered by SwiftUI so it works even when WebKit itself fails.
struct ErrorPageView: View {
    @ObservedObject var tab: Tab
    let message: String
    @EnvironmentObject private var browser: BrowserState

    var body: some View {
        VStack(spacing: 16) {
            Spacer(minLength: 24)
            Image(systemName: info.icon)
                .font(.system(size: 54, weight: .light))
                .foregroundStyle(.secondary)
            Text(info.title)
                .font(.title2.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(info.detail)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 28)
            if !displayURL.isEmpty {
                Text(displayURL)
                    .font(.footnote)
                    .foregroundStyle(.tertiary)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 28)
            }
            if !message.isEmpty {
                Text(message)
                    .font(.caption2)
                    .foregroundStyle(.quaternary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 28)
            }

            HStack(spacing: 12) {
                Button("Thử lại") { tab.reload() }
                    .buttonStyle(.borderedProminent)
                Button("Trang chủ") { tab.goToStartPage() }
                    .buttonStyle(.bordered)
            }
            .padding(.top, 6)

            HStack(spacing: 18) {
                Button("Tìm trên web") { searchWeb() }
                Button("Chép địa chỉ") {
                    PageShare.copyToClipboard(tab.urlString)
                    browser.showToast("Đã chép địa chỉ")
                }
            }
            .font(.footnote)
            .buttonStyle(.plain)
            .foregroundStyle(.tint)

            Spacer(minLength: 24)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }

    private var displayURL: String {
        guard !tab.urlString.isEmpty else { return "" }
        if let url = URL(string: tab.urlString), let host = url.host {
            return host
        }
        return tab.urlString
    }

    private var info: (title: String, detail: String, icon: String) {
        let code = tab.lastErrorCode ?? 0
        switch code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost:
            return ("Không có kết nối mạng",
                    "Kiểm tra Wi-Fi hoặc dữ liệu di động rồi thử lại.",
                    "wifi.slash")
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed:
            return ("Không tìm thấy máy chủ",
                    "Tên miền không phân giải được. Kiểm tra lại địa chỉ hoặc DNS.",
                    "network")
        case NSURLErrorTimedOut:
            return ("Máy chủ phản hồi quá lâu",
                    "Trang có thể đang quá tải. Thử lại sau ít phút.",
                    "clock")
        case NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateUntrusted,
             NSURLErrorServerCertificateHasBadDate, NSURLErrorServerCertificateNotYetValid,
             NSURLErrorServerCertificateHasUnknownRoot, NSURLErrorClientCertificateRejected,
             NSURLErrorClientCertificateRequired:
            return ("Kết nối không an toàn",
                    "Chứng chỉ bảo mật của trang không hợp lệ. Không nhập mật khẩu hay thông tin thanh toán ở đây.",
                    "lock.slash")
        case NSURLErrorCannotConnectToHost:
            return ("Không kết nối được tới máy chủ",
                    "Máy chủ từ chối kết nối hoặc đang ngoại tuyến.",
                    "server.rack")
        case NSURLErrorCancelled:
            return ("Đã huỷ tải trang", "Lần tải này bị dừng trước khi hoàn tất.", "xmark.circle")
        default:
            return ("Không mở được trang",
                    "Đã xảy ra lỗi khi tải trang này.",
                    "exclamationmark.triangle")
        }
    }

    private func searchWeb() {
        let query = URL(string: tab.urlString)?.host ?? tab.urlString
        let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? query
        browser.openInNewTab("https://www.google.com/search?q=\(encoded)",
                             privateMode: tab.isPrivate,
                             select: true)
    }
}

/// Interstitial shown before an unsafe host loads. Continuing is possible but
/// only for the current session, matching how CocCoc treats its unsafe list.
struct SafetyWarningView: View {
    let host: String
    let onBack: () -> Void
    let onContinue: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "exclamationmark.shield.fill")
                .font(.system(size: 56))
                .foregroundStyle(.red)
            Text("Cảnh báo trang không an toàn")
                .font(.title2.weight(.semibold))
                .multilineTextAlignment(.center)
            Text("Trang này nằm trong danh sách lừa đảo hoặc phát tán mã độc. Đừng nhập mật khẩu, mã OTP hay thông tin thanh toán.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 30)
            Text(host)
                .font(.footnote.monospaced())
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Color(uiColor: .tertiarySystemFill), in: Capsule())

            VStack(spacing: 10) {
                Button("Quay lại an toàn", action: onBack)
                    .buttonStyle(.borderedProminent)
                Button("Vẫn tiếp tục (phiên này)", role: .destructive, action: onContinue)
                    .buttonStyle(.bordered)
            }
            .padding(.top, 8)

            Text("Danh sách cảnh báo chạy cục bộ, không gửi địa chỉ bạn truy cập đi đâu.")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 40)
                .padding(.top, 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }
}
