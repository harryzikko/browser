import Foundation

/// Single composition root. Everything is created once and shared; views read
/// the services they care about and observe them directly with @ObservedObject.
final class AppServices {
    static let shared = AppServices()

    let settings: SettingsStore
    let database: AppDatabase
    let adBlock: AdBlockManager
    let downloads: DownloadCenter
    let pinLock: PinLockManager
    let updater: ResourceUpdater
    let safeBrowsing: SafeBrowsing
    let passwords: PasswordManager
    let youtubeResolver: YouTubeResolver

    private init() {
        settings = SettingsStore()
        database = AppDatabase()
        adBlock = AdBlockManager()
        downloads = DownloadCenter()
        pinLock = PinLockManager()
        updater = ResourceUpdater()
        safeBrowsing = SafeBrowsing()
        passwords = PasswordManager()
        youtubeResolver = YouTubeResolver()
    }
}
