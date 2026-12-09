import UIKit
import UniformTypeIdentifiers

/// Share-sheet entry point. It offers two actions:
///   * open the link in PersonalBrowser
///   * add the link to PersonalBrowser's playlist
///
/// Handoff uses the app's custom URL scheme, so the extension needs no App
/// Group. `extensionContext.open` is tried first; on systems that refuse it
/// for share extensions, the responder-chain fallback delivers the URL.
final class ShareViewController: UIViewController {
    private let titleLabel = UILabel()
    private let urlLabel = UILabel()
    private let statusLabel = UILabel()
    private var openButton: UIButton!
    private var playlistButton: UIButton!
    private var sharedURL: URL?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        buildUI()
        loadSharedURL()
    }

    private func buildUI() {
        titleLabel.text = "Trình Duyệt"
        titleLabel.font = .systemFont(ofSize: 20, weight: .semibold)
        titleLabel.textAlignment = .center

        urlLabel.font = .systemFont(ofSize: 12)
        urlLabel.textColor = .secondaryLabel
        urlLabel.numberOfLines = 3
        urlLabel.textAlignment = .center
        urlLabel.text = "Đang đọc liên kết…"

        statusLabel.font = .systemFont(ofSize: 11)
        statusLabel.textColor = .secondaryLabel
        statusLabel.numberOfLines = 2
        statusLabel.textAlignment = .center

        openButton = makeButton(title: "Mở trong Trình Duyệt", filled: true)
        openButton.addTarget(self, action: #selector(openTapped), for: .touchUpInside)

        playlistButton = makeButton(title: "Thêm vào danh sách phát", filled: false)
        playlistButton.addTarget(self, action: #selector(playlistTapped), for: .touchUpInside)

        let cancel = makeButton(title: "Huỷ", filled: false)
        cancel.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

        openButton.isEnabled = false
        playlistButton.isEnabled = false

        let stack = UIStackView(arrangedSubviews: [
            titleLabel, urlLabel, statusLabel, openButton, playlistButton, cancel
        ])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.setCustomSpacing(20, after: urlLabel)
        stack.setCustomSpacing(20, after: statusLabel)
        view.addSubview(stack)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
    }

    private func makeButton(title: String, filled: Bool) -> UIButton {
        var configuration = UIButton.Configuration.filled()
        if !filled {
            configuration = UIButton.Configuration.bordered()
        }
        configuration.title = title
        configuration.cornerStyle = .medium
        configuration.baseBackgroundColor = filled ? UIColor.tintColor : nil
        let button = UIButton(configuration: configuration)
        button.titleLabel?.font = .systemFont(ofSize: 15, weight: .medium)
        button.heightAnchor.constraint(equalToConstant: 44).isActive = true
        return button
    }

    // MARK: Link extraction

    private func loadSharedURL() {
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        let group = DispatchGroup()
        var found: URL?

        func accept(_ value: Any?) {
            guard found == nil else { return }
            if let url = value as? URL, let scheme = url.scheme?.lowercased(),
               scheme == "http" || scheme == "https" {
                found = url
            } else if let text = value as? String,
                      let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
                      let scheme = url.scheme?.lowercased(),
                      scheme == "http" || scheme == "https" {
                found = url
            }
        }

        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                group.enter()
                provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { value, _ in
                    DispatchQueue.main.async { accept(value) }
                    group.leave()
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                group.enter()
                provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { value, _ in
                    DispatchQueue.main.async { accept(value) }
                    group.leave()
                }
            }
        }

        group.notify(queue: .main) { [weak self] in
            guard let self else { return }
            self.sharedURL = found
            if let url = found {
                self.urlLabel.text = url.absoluteString
                self.openButton.isEnabled = true
                self.playlistButton.isEnabled = true
                self.statusLabel.text = nil
            } else {
                self.urlLabel.text = "Không tìm thấy liên kết trong nội dung chia sẻ."
                self.statusLabel.text = "Hãy chia sẻ một liên kết web."
            }
        }
    }

    // MARK: Actions

    @objc private func openTapped() {
        guard let url = sharedURL else { return }
        openInHost(schemeURL(host: "open", url: url))
    }

    @objc private func playlistTapped() {
        guard let url = sharedURL else { return }
        var components = URLComponents()
        components.scheme = "personalbrowser"
        components.host = "playlist"
        components.queryItems = [
            URLQueryItem(name: "url", value: url.absoluteString),
            URLQueryItem(name: "title", value: url.host ?? url.absoluteString)
        ]
        if let target = components.url {
            openInHost(target)
        }
    }

    @objc private func cancelTapped() {
        extensionContext?.cancelRequest(withError: NSError(domain: "PersonalBrowser", code: 0))
    }

    private func schemeURL(host: String, url: URL) -> URL {
        var components = URLComponents()
        components.scheme = "personalbrowser"
        components.host = host
        components.queryItems = [URLQueryItem(name: "url", value: url.absoluteString)]
        return components.url ?? url
    }

    private func openInHost(_ target: URL) {
        guard let context = extensionContext else { return }
        statusLabel.text = "Đang mở Trình Duyệt…"
        context.open(target) { [weak self] success in
            DispatchQueue.main.async {
                guard let self else { return }
                if success || self.openViaResponderChain(target) {
                    self.extensionContext?.completeRequest(returningItems: nil)
                } else {
                    self.statusLabel.text = "Không mở được app. Hãy mở Trình Duyệt rồi dán liên kết."
                }
            }
        }
    }

    /// iOS share extensions are not documented to open URLs, but the host
    /// application is still reachable through the responder chain. Returns
    /// false when the selector cannot be delivered.
    private func openViaResponderChain(_ url: URL) -> Bool {
        let selector = NSSelectorFromString("openURL:")
        var responder: UIResponder? = self
        while let current = responder {
            if current.responds(to: selector) {
                _ = current.perform(selector, with: url)
                return true
            }
            responder = current.next
        }
        return false
    }
}
