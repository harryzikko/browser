#!/usr/bin/env python3
"""Convert an Adblock Plus / EasyList filter file into a WKContentRuleList JSON.

Usage:
    python3 tools/abp2wkrules.py easylist.txt out.json

What is supported:
    ||domain^            domain anchor (+ optional path)
    |start / end|        anchors
    *  wildcard
    ^  separator
    $third-party, $~third-party
    $script,image,stylesheet,font,media,xmlhttprequest,document,subdocument,popup

What is skipped (WKContentRuleList cannot express it):
    @@ exception rules, $domain=..., element hiding (##), regex literals /.../

Recompile the rule list in the app after changing this file (bump the identifier
in Privacy/AdBlockManager.swift).
"""

from __future__ import annotations

import json
import re
import sys

TYPE_MAP = {
    "script": "script",
    "image": "image",
    "stylesheet": "style-sheet",
    "font": "font",
    "media": "media",
    "xmlhttprequest": "raw",
    "subdocument": "document",
    "document": "document",
    "object": "raw",
    "popup": "popup",
    "websocket": "raw",
    "ping": "raw",
    "other": "raw",
}

ALL_TYPES = ["document", "image", "script", "style-sheet", "font", "media", "raw", "svg-document", "popup"]

REGEX_SPECIAL = set(r".+()[]{}?\\$|")


def escape_literal(text: str) -> str:
    out = []
    for ch in text:
        if ch in REGEX_SPECIAL:
            out.append("\\" + ch)
        else:
            out.append(ch)
    return "".join(out)


def encode_filter_text(text: str) -> str:
    pieces = []
    for ch in text:
        if ch == "*":
            pieces.append(".*")
        elif ch == "^":
            pieces.append(r"([^a-zA-Z0-9_.%-]|$)")
        else:
            pieces.append(escape_literal(ch))
    return "".join(pieces)


def abp_pattern_to_regex(pattern: str) -> str | None:
    if pattern.startswith("/") and pattern.endswith("/") and len(pattern) > 2:
        return None  # raw regex rules are skipped on purpose

    anchored_start = False
    anchored_end = False

    if pattern.startswith("||"):
        pattern = pattern[2:]
        domain_anchor = True
    else:
        domain_anchor = False

    if not domain_anchor and pattern.startswith("|"):
        anchored_start = True
        pattern = pattern[1:]

    if pattern.endswith("|"):
        anchored_end = True
        pattern = pattern[:-1]

    if not pattern:
        return None

    if domain_anchor:
        # Split host from optional path remainder.
        match = re.match(r"^([a-zA-Z0-9._-]+)(.*)$", pattern)
        if not match:
            return None
        host, rest = match.group(1), match.group(2)
        tail = ""
        if rest.startswith("^"):
            rest = rest[1:]
            tail = r"([/:?&#]|$)"
        body = encode_filter_text(rest)
        return r"^https?://([^/]+\.)?" + escape_literal(host) + body + (tail if tail else r"(/|$)")

    body = encode_filter_text(pattern)
    if anchored_start:
        body = "^" + body
    if anchored_end:
        body = body + "$"
    return body


def convert_line(line: str) -> dict | None:
    line = line.strip()
    if not line or line.startswith("!") or line.startswith("["):
        return None
    if line.startswith("@@") or "##" in line or "#@#" in line or "#?#" in line:
        return None

    options: list[str] = []
    if "$" in line:
        filter_part, _, option_part = line.rpartition("$")
        # A '$' inside a regex-ish filter is rare in EasyList; require comma-free sanity.
        if filter_part and re.match(r"^[~a-zA-Z0-9_=,.:/-]+$", option_part):
            line = filter_part
            options = [o.strip() for o in option_part.split(",") if o.strip()]

    load_type = None
    types: list[str] = []

    for option in options:
        name = option.lower()
        if name == "third-party":
            load_type = ["third-party"]
        elif name == "~third-party":
            load_type = ["first-party"]
        elif name.startswith("domain="):
            # Site-scoped rules need if-domain/unless-domain; skip rather than overblock.
            return None
        elif name in TYPE_MAP:
            types.append(TYPE_MAP[name])
        elif name.startswith("~") and name[1:] in TYPE_MAP:
            continue  # negative type filters are not expressible
        elif name in {"important", "match-case", "collapse", "~collapse", "badfilter"}:
            continue
        else:
            # Unknown or unsupported option: skip the rule to stay safe.
            return None

    trigger: dict = {"url-filter": ""}
    regex = abp_pattern_to_regex(line)
    if not regex:
        return None
    trigger["url-filter"] = regex

    trigger["resource-type"] = sorted(set(types)) if types else ALL_TYPES
    if load_type:
        trigger["load-type"] = load_type

    return {"trigger": trigger, "action": {"type": "block"}}


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("usage: abp2wkrules.py <input.txt> <output.json>")

    source, destination = sys.argv[1], sys.argv[2]
    rules: list[dict] = []
    seen: set[str] = set()
    skipped = 0

    with open(source, "r", encoding="utf-8", errors="ignore") as handle:
        for line in handle:
            rule = convert_line(line)
            if not rule:
                skipped += 1
                continue
            key = rule["trigger"]["url-filter"]
            if key in seen:
                continue
            seen.add(key)
            rules.append(rule)
            if len(rules) >= 140000:
                break

    with open(destination, "w", encoding="utf-8") as handle:
        json.dump(rules, handle, ensure_ascii=False, indent=1)

    print(f"wrote {len(rules)} rules -> {destination} (skipped {skipped} lines)")
    print("bump the compile identifier in Privacy/AdBlockManager.swift after replacing rules")


if __name__ == "__main__":
    main()
