import SwiftUI
import UIKit

enum Theme {
    static let accent = Color(red: 0.20, green: 0.62, blue: 0.86)
    static let destructive = Color(red: 0.86, green: 0.26, blue: 0.24)
    static let cardCorner: CGFloat = 14
    static let pillCorner: CGFloat = 20

    static let brandGradient = LinearGradient(
        colors: [Color(red: 0.10, green: 0.36, blue: 0.66),
                 Color(red: 0.10, green: 0.62, blue: 0.70)],
        startPoint: .topLeading,
        endPoint: .bottomTrailing
    )
}

struct PillTextFieldStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Color(uiColor: .secondarySystemBackground))
            .clipShape(RoundedRectangle(cornerRadius: Theme.pillCorner, style: .continuous))
    }
}

extension View {
    func pillField() -> some View { modifier(PillTextFieldStyle()) }
}
