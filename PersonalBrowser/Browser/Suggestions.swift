import Foundation
import Combine

final class SuggestionProvider: ObservableObject {
    @Published private(set) var results: [Suggestion] = []

    private var searchTask: URLSessionDataTask?
    private var pendingWork: DispatchWorkItem?
    private let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 6
        session = URLSession(configuration: configuration)
    }

    func update(query: String, database: AppDatabase, settings: SettingsStore) {
        pendingWork?.cancel()
        searchTask?.cancel()

        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            results = []
            return
        }

        results = localSuggestions(for: text, database: database, settings: settings)

        guard settings.suggestionsEnabled else { return }

        let work = DispatchWorkItem { [weak self] in
            self?.fetchRemoteSuggestions(for: text, settings: settings)
        }
        pendingWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: work)
    }

    func clear() {
        pendingWork?.cancel()
        searchTask?.cancel()
        results = []
    }

    private func localSuggestions(for text: String, database: AppDatabase, settings: SettingsStore) -> [Suggestion] {
        var items: [Suggestion] = [
            Suggestion(text: text,
                       detail: "Tìm bằng \(settings.searchEngine.title)",
                       kind: .search,
                       target: text)
        ]

        let lowered = text.lowercased()
        var seen = Set<String>()

        for entry in database.history {
            guard items.count < 6 else { break }
            let title = entry.title.isEmpty ? entry.url : entry.title
            guard title.lowercased().contains(lowered) || entry.url.lowercased().contains(lowered) else { continue }
            guard !seen.contains(entry.url) else { continue }
            seen.insert(entry.url)
            items.append(Suggestion(text: title, detail: entry.url, kind: .history, target: entry.url))
        }

        for bookmark in database.bookmarks {
            guard items.count < 8 else { break }
            let title = bookmark.title.isEmpty ? bookmark.url : bookmark.title
            guard title.lowercased().contains(lowered) || bookmark.url.lowercased().contains(lowered) else { continue }
            guard !seen.contains(bookmark.url) else { continue }
            seen.insert(bookmark.url)
            items.append(Suggestion(text: title, detail: bookmark.url, kind: .bookmark, target: bookmark.url))
        }

        return items
    }

    private func fetchRemoteSuggestions(for text: String, settings: SettingsStore) {
        guard let encoded = text.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let url = URL(string: "https://suggestqueries.google.com/complete/search?client=firefox&hl=vi&q=\(encoded)") else {
            return
        }

        let task = session.dataTask(with: url) { [weak self] data, _, _ in
            guard let self, let data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [Any],
                  json.count > 1,
                  let suggestions = json[1] as? [String] else {
                return
            }
            DispatchQueue.main.async {
                var current = self.results
                let existing = Set(current.map { $0.text.lowercased() })
                for suggestion in suggestions.prefix(5) where !existing.contains(suggestion.lowercased()) {
                    current.append(Suggestion(text: suggestion,
                                              detail: "Tìm bằng \(settings.searchEngine.title)",
                                              kind: .search,
                                              target: suggestion))
                }
                if current.count > 8 { current.removeLast(current.count - 8) }
                self.results = current
            }
        }
        searchTask = task
        task.resume()
    }
}
