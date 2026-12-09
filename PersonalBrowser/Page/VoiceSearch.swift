import Foundation
import AVFoundation
import Speech
import Combine

final class VoiceSearchController: ObservableObject {
    @Published private(set) var isRecording = false
    @Published private(set) var transcript = ""
    @Published var errorText: String?

    private let audioEngine = AVAudioEngine()
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var tapInstalled = false

    private var recognizer: SFSpeechRecognizer? {
        SFSpeechRecognizer(locale: Locale(identifier: "vi-VN")) ?? SFSpeechRecognizer()
    }

    func toggle() {
        if isRecording { stop() } else { start() }
    }

    func start() {
        errorText = nil
        transcript = ""

        SFSpeechRecognizer.requestAuthorization { [weak self] status in
            guard let self else { return }
            guard status == .authorized else {
                DispatchQueue.main.async { self.errorText = "Hãy cho phép nhận dạng giọng nói trong Cài đặt." }
                return
            }
            AVAudioSession.sharedInstance().requestRecordPermission { granted in
                guard granted else {
                    DispatchQueue.main.async { self.errorText = "Hãy cho phép dùng micro trong Cài đặt." }
                    return
                }
                DispatchQueue.main.async { self.beginSession() }
            }
        }
    }

    private func beginSession() {
        guard !isRecording else { return }
        guard let recognizer, recognizer.isAvailable else {
            errorText = "Nhận dạng giọng nói tạm thời không khả dụng."
            return
        }

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: [.duckOthers])
            try session.setActive(true, options: .notifyOthersOnDeactivation)

            let request = SFSpeechAudioBufferRecognitionRequest()
            request.shouldReportPartialResults = true
            request.taskHint = .search
            if recognizer.supportsOnDeviceRecognition {
                request.requiresOnDeviceRecognition = true
            }
            recognitionRequest = request

            let inputNode = audioEngine.inputNode
            let format = inputNode.outputFormat(forBus: 0)
            inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
                request.append(buffer)
            }
            tapInstalled = true

            audioEngine.prepare()
            try audioEngine.start()

            isRecording = true

            recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
                guard let self else { return }
                DispatchQueue.main.async {
                    if let result {
                        let text = result.bestTranscription.formattedString
                        if !text.isEmpty { self.transcript = text }
                        if result.isFinal { self.stop() }
                    }
                    if error != nil, self.isRecording {
                        self.stop()
                    }
                }
            }
        } catch {
            errorText = "Không mở được micro: \(error.localizedDescription)"
            cleanup()
        }
    }

    func stop() {
        guard isRecording || tapInstalled else { return }
        cleanup()
    }

    private func cleanup() {
        if audioEngine.isRunning { audioEngine.stop() }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        recognitionRequest?.endAudio()
        recognitionRequest = nil
        recognitionTask?.cancel()
        recognitionTask = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        isRecording = false
    }
}
