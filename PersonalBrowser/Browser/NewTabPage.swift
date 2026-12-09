import SwiftUI
import UIKit

struct NewTabPage: View {
    @ObservedObject var tab: Tab
    @EnvironmentObject private var browser: BrowserState
    @ObservedObject private var database = AppServices.shared.database
    @ObservedObject private var settings = AppServices.shared.settings

    @State private var editingDial: SpeedDial?
    @State private var showingEditor = false

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 14), count: 4)

    var body: some View {
        ScrollView {
            VStack(spacing: 22) {
                header
                speedDialGrid

                if !database.history.isEmpty {
                    recentSection
                }

                if tab.isPrivate {
                    Text("Chế độ ẩn danh — lịch sử và cookie của tab này không được lưu.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 30)
                }

                Spacer(minLength: 40)
            }
            .padding(.horizontal, 18)
            .padding(.top, 16)
        }
        .background(startBackground)
        .sheet(isPresented: $showingEditor) {
            SpeedDialEditor(existing: editingDial) { title, url in
                if var dial = editingDial {
                    dial.title = title
                    dial.url = url
                    dial.iconURL = AppDatabase.faviconURL(for: url)
                    database.updateSpeedDial(dial)
                } else {
                    database.addSpeedDial(title: title, url: url)
                }
            }
        }
    }

    private var startBackground: some View {
        ZStack {
            Color(uiColor: .systemBackground)
            LinearGradient(colors: [Theme.accent.opacity(0.16), .clear],
                           startPoint: .top, endPoint: .center)
        }
        .ignoresSafeArea()
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Image(systemName: tab.isPrivate ? "eye.slash.fill" : "safari.fill")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(tab.isPrivate ? Color.purple : Theme.accent)
                Text(tab.isPrivate ? "Ẩn danh" : "Trang mới")
                    .font(.title2.weight(.bold))
            }
            Text("Gõ địa chỉ ở thanh dưới, hoặc chọn một lối tắt.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 8)
    }

    private var speedDialGrid: some View {
        LazyVGrid(columns: columns, spacing: 16) {
            ForEach(database.speedDials.sorted(by: { $0.order < $1.order })) { dial in
                Button {
                    if let url = AddressParser.resolve(dial.url, engine: settings.searchEngine) {
                        tab.loadURL(url)
                    }
                } label: {
                    VStack(spacing: 7) {
                        SpeedDialIcon(dial: dial)
                        Text(dial.title)
                            .font(.system(size: 11, weight: .medium))
                            .lineLimit(1)
                            .foregroundStyle(.primary)
                    }
                }
                .buttonStyle(.plain)
                .contextMenu {
                    Button {
                        if let url = URL(string: dial.url) {
                            browser.openInNewTab(url.absoluteString, privateMode: tab.isPrivate, select: false)
                        }
                    } label: {
                        Label("Mở tab mới", systemImage: "plus.square.on.square")
                    }
                    Button {
                        editingDial = dial
                        showingEditor = true
                    } label: {
                        Label("Sửa", systemImage: "pencil")
                    }
                    Button(role: .destructive) {
                        database.removeSpeedDial(dial)
                    } label: {
                        Label("Xoá", systemImage: "trash")
                    }
                }

            }

            if database.speedDials.count < 12 {
                Button {
                    editingDial = nil
                    showingEditor = true
                } label: {
                    VStack(spacing: 7) {
                        ZStack {
                            Circle()
                                .fill(Color(uiColor: .tertiarySystemFill))
                                .frame(width: 52, height: 52)
                            Image(systemName: "plus")
                                .font(.system(size: 19, weight: .semibold))
                                .foregroundStyle(.secondary)
                        }
                        Text("Thêm")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.secondary)
                    }
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var recentSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Gần đây")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)

            VStack(spacing: 0) {
                ForEach(Array(database.history.prefix(5))) { entry in
                    Button {
                        if let url = URL(string: entry.url) {
                            tab.loadURL(url)
                        }
                    } label: {
                        HStack(spacing: 11) {
                            Image(systemName: "clock")
                                .font(.system(size: 13))
                                .foregroundStyle(.secondary)
                                .frame(width: 20)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(entry.title)
                                    .font(.system(size: 14))
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                                Text(entry.url)
                                    .font(.system(size: 11))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 9)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)

                    if entry.id != database.history.prefix(5).last?.id {
                        Divider().padding(.leading, 31)
                    }
                }
            }
            .padding(.horizontal, 12)
            .background(Color(uiColor: .secondarySystemBackground).opacity(0.6),
                        in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }
}

struct SpeedDialIcon: View {
    let dial: SpeedDial
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Circle()
                .fill(Color(uiColor: .secondarySystemBackground))
                .frame(width: 52, height: 52)

            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 30, height: 30)
                    .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
            } else {
                Text(String(dial.title.prefix(1)).uppercased())
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(fallbackColor)
            }
        }
        .overlay(Circle().strokeBorder(Color.primary.opacity(0.06), lineWidth: 1))
        .task(id: dial.iconURL) {
            await loadIcon()
        }
    }

    private var fallbackColor: Color {
        let palette: [Color] = [.blue, .green, .orange, .pink, .purple, .teal, .indigo]
        var hash = 0
        for scalar in dial.url.unicodeScalars { hash = (hash &* 31 &+ Int(scalar.value)) & 0xFFFF }
        return palette[hash % palette.count]
    }

    private func loadIcon() async {
        guard let iconString = dial.iconURL, let url = URL(string: iconString) else { return }
        do {
            let (data, _) = try await URLSession.shared.data(from: url)
            if let loaded = UIImage(data: data) {
                image = loaded
            }
        } catch {
            // Fallback letter stays.
        }
    }
}

struct SpeedDialEditor: View {
    let existing: SpeedDial?
    let onSave: (String, String) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var title: String = ""
    @State private var url: String = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Lối tắt") {
                    TextField("Tên", text: $title)
                    TextField("Địa chỉ (https://…)", text: $url)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                }
            }
            .navigationTitle(existing == nil ? "Thêm lối tắt" : "Sửa lối tắt")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Huỷ") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Lưu") {
                        let cleanURL = normalizedURL()
                        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !cleanURL.isEmpty else { return }
                        onSave(cleanTitle.isEmpty ? (URL(string: cleanURL)?.host ?? cleanURL) : cleanTitle, cleanURL)
                        dismiss()
                    }
                    .disabled(normalizedURL().isEmpty)
                }
            }
            .onAppear {
                if let existing {
                    title = existing.title
                    url = existing.url
                }
            }
        }
        .presentationDetents([.medium])
    }

    private func normalizedURL() -> String {
        let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        if trimmed.contains("://") { return trimmed }
        return "https://\(trimmed)"
    }
}
