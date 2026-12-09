import SwiftUI
import AVFoundation

@main
struct PersonalBrowserApp: App {
    @StateObject private var browser = BrowserState()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(browser)
                .onAppear { browser.bootstrap() }
                .onChange(of: scenePhase) { phase in
                    browser.setAppInBackground(phase != .active)
                    if phase == .background,
                       AppServices.shared.settings.youTubeBackgroundPlayback {
                        // Keep WebKit media alive behind the lock screen / app switcher.
                        let session = AVAudioSession.sharedInstance()
                        try? session.setCategory(.playback, mode: .moviePlayback, options: [.mixWithOthers])
                        try? session.setActive(true)
                    }
                }
        }
    }
}
