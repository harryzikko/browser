import SwiftUI
import UIKit

struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

enum PageShare {
    static func copyToClipboard(_ text: String) {
        UIPasteboard.general.string = text
    }
}

struct ShareSheet: View {
    let url: URL

    var body: some View {
        ActivityView(items: [url])
            .presentationDetents([.medium, .large])
    }
}
