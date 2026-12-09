// Compiles content-rule lists with the system WebKit and fails when WebKit
// rejects a list. Run on the macOS CI runner:
//
//   swiftc -O tools/validate_rules.swift -framework WebKit -o build/validate_rules
//   build/validate_rules PersonalBrowser/Resources/rules/easylist.json
//
// This catches the failure mode the app can only log at runtime: one bad
// selector or regex makes WKContentRuleListStore refuse the whole list.

import Foundation
import WebKit

let paths = Array(CommandLine.arguments.dropFirst())
guard !paths.isEmpty else {
    print("usage: validate_rules <list.json> …")
    exit(2)
}

let cacheDirectory = FileManager.default.temporaryDirectory
    .appendingPathComponent("pb-rule-cache-\(UUID().uuidString)", isDirectory: true)
try? FileManager.default.createDirectory(at: cacheDirectory, withIntermediateDirectories: true)

guard let store = WKContentRuleListStore(url: cacheDirectory) else {
    print("could not create WKContentRuleListStore")
    exit(2)
}

var remaining = paths.count
var failures = 0
let lock = NSLock()

func finishIfDone() {
    lock.lock()
    let done = remaining == 0
    let failed = failures
    lock.unlock()
    if done { exit(failed == 0 ? 0 : 1) }
}

for path in paths {
    let url = URL(fileURLWithPath: path)
    guard let text = try? String(contentsOf: url, encoding: .utf8) else {
        lock.lock(); failures += 1; remaining -= 1; lock.unlock()
        print("READ FAIL \(path)")
        continue
    }
    let identifier = "pb.test.\(url.lastPathComponent).\(UUID().uuidString.prefix(8))"
    store.compileContentRuleList(forIdentifier: String(identifier),
                                 encodedContentRuleList: text) { list, error in
        lock.lock()
        if let error {
            failures += 1
            print("FAIL \(path): \(error.localizedDescription)")
        } else if list == nil {
            failures += 1
            print("FAIL \(path): compiled to nil")
        } else {
            print("OK \(path)")
        }
        remaining -= 1
        lock.unlock()
        finishIfDone()
    }
}

finishIfDone()

DispatchQueue.main.asyncAfter(deadline: .now() + 240) {
    print("TIMEOUT waiting for WebKit")
    exit(3)
}

RunLoop.main.run()
