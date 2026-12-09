import Foundation

/// Reads the Netscape bookmark file that Safari (File > Export > Bookmarks),
/// Chrome, Edge and Firefox produce. The format is flat HTML with one anchor
/// per bookmark; folder structure is ignored on import.
enum BookmarkImporter {
    struct Item {
        let title: String
        let url: String
    }

    static func parse(html: String) -> [Item] {
        let pattern = #"<a\s+[^>]*href\s*=\s*["']([^"']+)["'][^>]*>(.*?)</a>"#
        guard let regex = try? NSRegularExpression(pattern: pattern,
                                                   options: [.caseInsensitive, .dotMatchesLineSeparators])
        else { return [] }

        let ns = html as NSString
        let matches = regex.matches(in: html, range: NSRange(location: 0, length: ns.length))
        var items: [Item] = []
        var seen = Set<String>()

        for match in matches {
            guard match.numberOfRanges >= 3,
                  let urlRange = Range(match.range(at: 1), in: html),
                  let titleRange = Range(match.range(at: 2), in: html) else { continue }
            let rawURL = String(html[urlRange]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard let scheme = URL(string: rawURL)?.scheme?.lowercased(),
                  scheme == "http" || scheme == "https" else { continue }
            if seen.contains(rawURL) { continue }
            seen.insert(rawURL)

            let rawTitle = String(html[titleRange])
            let title = decodeEntities(stripTags(rawTitle))
                .trimmingCharacters(in: .whitespacesAndNewlines)
            items.append(Item(title: title, url: rawURL))
        }
        return items
    }

    private static func stripTags(_ text: String) -> String {
        text.replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
    }

    private static func decodeEntities(_ text: String) -> String {
        let map: [(String, String)] = [
            ("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"),
            ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"), ("&nbsp;", " ")
        ]
        var result = text
        for (needle, replacement) in map {
            result = result.replacingOccurrences(of: needle, with: replacement)
        }
        return result
    }
}
