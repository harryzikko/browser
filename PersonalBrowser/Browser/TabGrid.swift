import SwiftUI
import UIKit

struct TabGrid: View {
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss

    private let columns = [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    if !browser.closedTabs.isEmpty {
                        closedSection
                    }

                    LazyVGrid(columns: columns, spacing: 14) {
                        ForEach(browser.tabs) { tab in
                            TabCard(tab: tab,
                                    isSelected: tab.id == browser.selectedTabID) {
                                browser.selectTab(tab)
                                dismiss()
                            } onClose: {
                                browser.closeTab(tab)
                            }
                        }
                    }
                }
                .padding(16)
            }
            .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
            .navigationTitle("Tab (\(browser.tabs.count))")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
                ToolbarItem(placement: .bottomBar) {
                    HStack(spacing: 34) {
                        Button {
                            browser.newTab(privateMode: false, select: true)
                            dismiss()
                        } label: {
                            Label("Tab mới", systemImage: "plus")
                        }

                        Button {
                            browser.newTab(privateMode: true, select: true)
                            dismiss()
                        } label: {
                            Label("Ẩn danh", systemImage: "eye.slash")
                        }

                        Button {
                            browser.restoreClosedTab()
                        } label: {
                            Label("Mở lại", systemImage: "arrow.uturn.backward")
                        }
                        .disabled(browser.closedTabs.isEmpty)
                    }
                }
            }
        }
    }

    private var closedSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Tab đã đóng")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(browser.closedTabs) { record in
                        Button {
                            browser.openInNewTab(record.url, privateMode: false, select: true)
                            dismiss()
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(record.title)
                                    .font(.system(size: 13, weight: .medium))
                                    .lineLimit(1)
                                Text(record.url)
                                    .font(.system(size: 10))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            .padding(10)
                            .frame(width: 180, alignment: .leading)
                            .background(Color(uiColor: .secondarySystemBackground),
                                        in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }
}

private struct TabCard: View {
    @ObservedObject var tab: Tab
    let isSelected: Bool
    let onOpen: () -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .topLeading) {
                LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing)
                VStack(alignment: .leading, spacing: 6) {
                    Image(systemName: tab.isPrivate ? "eye.slash.fill" : "globe")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.9))
                    Spacer()
                    Text(tab.displayTitle)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(tab.urlString.isEmpty ? "Trang mới" : (URL(string: tab.urlString)?.host ?? ""))
                        .font(.system(size: 10))
                        .foregroundStyle(.white.opacity(0.8))
                        .lineLimit(1)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .overlay(alignment: .topTrailing) {
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(7)
                        .background(.black.opacity(0.35), in: Circle())
                }
                .buttonStyle(.plain)
                .padding(8)
            }
            .frame(height: 150)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(isSelected ? Theme.accent : .clear, lineWidth: 2.4)
            )
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: onOpen)
    }

    private var colors: [Color] {
        let palette: [[Color]] = [
            [Color(red: 0.14, green: 0.36, blue: 0.68), Color(red: 0.23, green: 0.65, blue: 0.80)],
            [Color(red: 0.42, green: 0.23, blue: 0.66), Color(red: 0.75, green: 0.34, blue: 0.62)],
            [Color(red: 0.16, green: 0.48, blue: 0.40), Color(red: 0.42, green: 0.72, blue: 0.46)],
            [Color(red: 0.62, green: 0.31, blue: 0.20), Color(red: 0.86, green: 0.55, blue: 0.27)],
            [Color(red: 0.30, green: 0.30, blue: 0.42), Color(red: 0.48, green: 0.50, blue: 0.70)]
        ]
        var hash = 0
        for scalar in (URL(string: tab.urlString)?.host ?? tab.title).unicodeScalars {
            hash = (hash &* 31 &+ Int(scalar.value)) & 0xFFFF
        }
        var picked = palette[hash % palette.count]
        if tab.isPrivate { picked = [.black.opacity(0.85), Color(red: 0.35, green: 0.20, blue: 0.55)] }
        return picked
    }
}
