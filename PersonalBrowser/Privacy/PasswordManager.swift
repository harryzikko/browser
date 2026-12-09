import Foundation
import Combine
import Security
import LocalAuthentication
import SwiftUI

struct SavedCredential: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var host: String
    var username: String
    var password: String
    var createdAt: Date = Date()
}

struct PendingCredential: Identifiable {
    let id = UUID()
    let host: String
    let username: String
    let password: String
}

/// In-app password vault. Credentials live in one Keychain item
/// (`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`), never in UserDefaults or
/// the JSON database files. This is the browser's own autofill; a system-wide
/// credential provider extension would require an Apple-granted entitlement.
final class PasswordManager: ObservableObject {
    @Published private(set) var credentials: [SavedCredential] = []
    @Published var pendingSave: PendingCredential?

    private let service = "com.example.personalbrowser.passwords"
    private let account = "vault"

    init() {
        credentials = readVault()
    }

    // MARK: Lookup

    func credentials(for host: String) -> [SavedCredential] {
        let value = normalize(host)
        guard !value.isEmpty else { return [] }
        return credentials.filter { credential in
            credential.host == value
                || value.hasSuffix("." + credential.host)
                || credential.host.hasSuffix("." + value)
        }
    }

    func offerSave(host: String, username: String, password: String) {
        let value = normalize(host)
        guard !value.isEmpty, !password.isEmpty else { return }
        if credentials.contains(where: {
            $0.host == value && $0.username == username && $0.password == password
        }) {
            return
        }
        if let current = pendingSave,
           current.host == value,
           current.username == username,
           current.password == password {
            return
        }
        pendingSave = PendingCredential(host: value, username: username, password: password)
    }

    func savePending() {
        guard let pending = pendingSave else { return }
        save(host: pending.host, username: pending.username, password: pending.password)
        pendingSave = nil
    }

    func save(host: String, username: String, password: String) {
        let value = normalize(host)
        guard !value.isEmpty, !password.isEmpty else { return }
        if let index = credentials.firstIndex(where: {
            $0.host == value && $0.username == username
        }) {
            credentials[index].password = password
            credentials[index].createdAt = Date()
        } else {
            credentials.append(SavedCredential(host: value,
                                               username: username,
                                               password: password))
        }
        writeVault()
    }

    func delete(_ credential: SavedCredential) {
        credentials.removeAll { $0.id == credential.id }
        writeVault()
    }

    func clearAll() {
        credentials.removeAll()
        writeVault()
    }

    // MARK: Device authentication

    /// Returns true when the vault may be opened. A device without a passcode
    /// cannot evaluate the policy; in that case the vault stays usable (there
    /// is no lock to enforce anyway).
    func authenticate(reason: String = "Mở kho mật khẩu", completion: @escaping (Bool) -> Void) {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            completion(true)
            return
        }
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in
            DispatchQueue.main.async { completion(ok) }
        }
    }

    // MARK: Keychain

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
    }

    private func readVault() -> [SavedCredential] {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess,
              let data = item as? Data,
              let list = try? JSONDecoder().decode([SavedCredential].self, from: data) else {
            return []
        }
        return list
    }

    private func writeVault() {
        guard let data = try? JSONEncoder().encode(credentials) else { return }
        SecItemDelete(baseQuery as CFDictionary)
        if credentials.isEmpty { return }
        var query = baseQuery
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(query as CFDictionary, nil)
        if status != errSecSuccess {
            NSLog("[Passwords] keychain write failed: \(status)")
        }
    }

    private func normalize(_ host: String) -> String {
        var value = host.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        if value.hasPrefix("www.") { value.removeFirst(4) }
        if let colon = value.firstIndex(of: ":") { value = String(value[..<colon]) }
        return value
    }
}

// MARK: - Save sheet

struct SavePasswordSheet: View {
    let pending: PendingCredential
    @ObservedObject var manager: PasswordManager
    @Environment(\.dismiss) private var dismiss
    @State private var reveal = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                Image(systemName: "key.fill")
                    .font(.system(size: 40))
                    .foregroundStyle(.tint)
                Text("Lưu mật khẩu?")
                    .font(.title3.weight(.semibold))
                Text(pending.host)
                    .font(.footnote.monospaced())
                    .foregroundStyle(.secondary)

                VStack(alignment: .leading, spacing: 10) {
                    row(label: "Tài khoản", value: pending.username.isEmpty ? "(trống)" : pending.username)
                    HStack {
                        Text("Mật khẩu")
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text(reveal ? pending.password : String(repeating: "•", count: min(12, max(6, pending.password.count))))
                            .font(.system(.body, design: .monospaced))
                        Button {
                            reveal.toggle()
                        } label: {
                            Image(systemName: reveal ? "eye.slash" : "eye")
                        }
                        .buttonStyle(.plain)
                    }
                    .font(.subheadline)
                }
                .padding(14)
                .background(Color(uiColor: .secondarySystemBackground),
                            in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .padding(.horizontal, 20)

                Text("Mật khẩu chỉ nằm trong Keychain của máy này.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)

                VStack(spacing: 10) {
                    Button("Lưu mật khẩu") {
                        manager.savePending()
                        dismiss()
                    }
                    .buttonStyle(.borderedProminent)
                    Button("Không lưu", role: .cancel) {
                        manager.pendingSave = nil
                        dismiss()
                    }
                    .buttonStyle(.bordered)
                }
                Spacer()
            }
            .padding(.top, 24)
            .navigationTitle("Mật khẩu")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Đóng") {
                        manager.pendingSave = nil
                        dismiss()
                    }
                }
            }
        }
    }

    private func row(label: String, value: String) -> some View {
        HStack {
            Text(label).foregroundStyle(.secondary)
            Spacer()
            Text(value).lineLimit(1)
        }
        .font(.subheadline)
    }
}

// MARK: - Vault list

struct PasswordListView: View {
    @EnvironmentObject private var browser: BrowserState
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var manager = AppServices.shared.passwords

    @State private var unlocked = false
    @State private var revealing = Set<UUID>()
    @State private var confirmClear = false

    var body: some View {
        NavigationStack {
            Group {
                if !unlocked {
                    lockedState
                } else if manager.credentials.isEmpty {
                    emptyState
                } else {
                    List {
                        ForEach(sorted) { credential in
                            row(credential)
                                .contentShape(Rectangle())
                                .onTapGesture { fill(credential) }
                                .swipeActions {
                                    Button(role: .destructive) {
                                        manager.delete(credential)
                                    } label: {
                                        Label("Xoá", systemImage: "trash")
                                    }
                                }
                        }
                    }
                }
            }
            .navigationTitle("Mật khẩu")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if unlocked && !manager.credentials.isEmpty {
                        Button("Xoá tất cả", role: .destructive) { confirmClear = true }
                            .font(.footnote)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Xong") { dismiss() }
                }
            }
            .confirmationDialog("Xoá toàn bộ mật khẩu đã lưu?",
                                isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Xoá tất cả", role: .destructive) { manager.clearAll() }
                Button("Huỷ", role: .cancel) {}
            }
            .task { unlock() }
        }
    }

    private var sorted: [SavedCredential] {
        manager.credentials.sorted {
            if $0.host == $1.host { return $0.username < $1.username }
            return $0.host < $1.host
        }
    }

    private var lockedState: some View {
        VStack(spacing: 14) {
            Image(systemName: "lock.shield")
                .font(.system(size: 42))
                .foregroundStyle(.secondary)
            Text("Kho mật khẩu đang khoá")
                .font(.headline)
            Button("Mở khoá") { unlock() }
                .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var emptyState: some View {
        VStack(spacing: 12) {
            Image(systemName: "key.slash")
                .font(.system(size: 40))
                .foregroundStyle(.secondary)
            Text("Chưa lưu mật khẩu nào")
                .font(.headline)
            Text("Đăng nhập trên một trang, app sẽ hỏi có lưu không. Mật khẩu nằm trong Keychain.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 36)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func row(_ credential: SavedCredential) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "key.fill")
                .foregroundStyle(.tint)
                .frame(width: 22)
            VStack(alignment: .leading, spacing: 3) {
                Text(credential.username.isEmpty ? "(không có tài khoản)" : credential.username)
                    .font(.system(size: 14, weight: .medium))
                    .lineLimit(1)
                Text(credential.host)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                if revealing.contains(credential.id) {
                    Text(credential.password)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            Button {
                if revealing.contains(credential.id) {
                    revealing.remove(credential.id)
                } else {
                    revealing.insert(credential.id)
                }
            } label: {
                Image(systemName: revealing.contains(credential.id) ? "eye.slash" : "eye")
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.borderless)
        }
        .padding(.vertical, 2)
    }

    private func fill(_ credential: SavedCredential) {
        guard let tab = browser.selectedTab, tab.hasLoginForm else {
            browser.showToast("Trang này không có ô đăng nhập")
            return
        }
        tab.fillCredential(credential)
        browser.showToast("Đã điền mật khẩu")
        dismiss()
    }

    private func unlock() {
        manager.authenticate { ok in
            unlocked = ok
        }
    }
}
