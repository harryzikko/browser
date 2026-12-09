import Foundation
import LocalAuthentication
import Combine

/// App-level lock backed by Face ID / Touch ID / device passcode.
final class PinLockManager: ObservableObject {
    enum LockError: LocalizedError {
        case unavailable(String)
        case failed(String)

        var errorDescription: String? {
            switch self {
            case .unavailable(let message), .failed(let message):
                return message
            }
        }
    }

    @Published private(set) var isLocked = false

    private var isAuthenticating = false

    func lockIfNeeded() {
        guard AppServices.shared.settings.appLockEnabled else { return }
        isLocked = true
    }

    /// Locks unconditionally (used for "lock while private tabs exist").
    func forceLock() {
        isLocked = true
    }

    func unlock(completion: @escaping (Result<Void, LockError>) -> Void) {
        guard !isAuthenticating else { return }
        isAuthenticating = true

        let context = LAContext()
        context.localizedCancelTitle = "Huỷ"
        context.localizedFallbackTitle = "Dùng mật khẩu"

        var error: NSError?
        let canEvaluate = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
        guard canEvaluate else {
            // No passcode/biometrics configured — locking would brick the app.
            isAuthenticating = false
            isLocked = false
            completion(.failure(.unavailable("Thiết bị chưa đặt mật khẩu hoặc Face ID. Hãy bật trong Cài đặt iOS.")))
            return
        }

        context.evaluatePolicy(.deviceOwnerAuthentication,
                               localizedReason: "Mở khoá trình duyệt") { success, authError in
            DispatchQueue.main.async { [weak self] in
                self?.isAuthenticating = false
                if success {
                    self?.isLocked = false
                    completion(.success(()))
                } else {
                    let message = authError?.localizedDescription ?? "Xác thực thất bại"
                    completion(.failure(.failed(message)))
                }
            }
        }
    }
}
