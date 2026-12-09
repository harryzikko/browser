#!/usr/bin/env python3
"""Convert Adblock Plus / EasyList filter files into WKContentRuleList JSON.

Usage:
    python3 tools/abp2wkrules.py network  easylist.txt   out.json
    python3 tools/abp2wkrules.py cosmetic easylist.txt   out.json
    python3 tools/abp2wkrules.py all      easylist.txt   out.json

Modes:
    network   block rules + @@ exceptions (network requests)
    cosmetic  ## element-hiding rules scoped to a domain
    all       both in one file

What is supported:
    ||domain^            domain anchor (+ optional path)
    |start / end|        anchors
    *  wildcard
    ^  separator
    $third-party, $~third-party
    $script,image,stylesheet,font,media,xmlhttprequest,document,subdocument,popup,object,other
    $domain=a.com|~b.com            -> if-domain / unless-domain
    @@ exception rules              -> action ignore-previous-rules
    domain1,domain2##.selector      -> css-display-none scoped with if-domain
    ##selector                      -> skipped on purpose (generic hiding breaks sites
                                       that rely on those class names and EasyList's
                                       #@# unhide rules cannot be expressed in WebKit)

What is skipped (WKContentRuleList cannot express it):
    regex literals /.../, generic element hiding, #@# exceptions, #?# / #$# / #%#,
    $rewrite, $removeparam, $csp, $empty, $generichide, $genericblock, $elemhide,
    rules longer than 2000 characters.

Exceptions are emitted after block rules, because WebKit's
`ignore-previous-rules` only cancels rules that precede it.

Bump the compile identifier (or rebuild the app) after replacing a rule file;
AdBlockManager derives the identifier from the file hash, so a rebuild is enough.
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
    "xhr": "raw",
    "subdocument": "document",
    "document": "document",
    "doc": "document",
    "object": "raw",
    "object-subrequest": "raw",
    "popup": "popup",
    "websocket": "raw",
    "ping": "raw",
    "other": "raw",
}

ALL_TYPES = ["document", "image", "script", "style-sheet", "font", "media", "raw", "popup"]

REGEX_SPECIAL = set(r".+()[]{}?\\$|")

# Options that do not change the match and can be dropped safely.
IGNORED_OPTIONS = {
    "important", "match-case", "collapse", "~collapse", "badfilter",
    "3p", "~3p", "1p", "all", "~all",
}

# Options that make a rule unrepresentable for our purposes.
UNSUPPORTED_OPTIONS = {
    "rewrite", "redirect", "redirect-rule", "removeparam", "csp", "empty",
    "generichide", "genericblock", "elemhide", "specifichide",
    "inline-script", "inline-font", "webrtc", "sitekey", "denyallow",
    "method", "header", "to", "from", "permissions", "urltransform",
}

# Selectors that WebKit's content-rule parser is known to reject or that are
# too fragile to ship in a bulk list.
BAD_SELECTOR = re.compile(
    r":(?:has|is|where|matches|not|nth-|nth-last-|hover|focus|focus-within|"
    r"focus-visible|active|visited|target|before|after|first-line|first-letter)\b"
    r"|::|\\|/\*",
    re.IGNORECASE,
)
SELECTOR_CHARS = re.compile(r"^[A-Za-z0-9 _.\-\[\]=\"'*^$~|>+(),:#]+$")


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
            # WebKit's content-rule regex engine rejects alternation
            # ("Disjunctions are not supported yet"), so the "separator or
            # end of URL" test becomes a required separator character.
            pieces.append(r"[^a-zA-Z0-9_.%-]")
        else:
            pieces.append(escape_literal(ch))
    return "".join(pieces)


def abp_pattern_to_regex(pattern: str) -> str | None:
    if pattern.startswith("/") and pattern.endswith("/") and len(pattern) > 2:
        return None  # raw regex rules are skipped on purpose

    domain_anchor = pattern.startswith("||")
    if domain_anchor:
        pattern = pattern[2:]

    anchored_start = False
    anchored_end = False
    if not domain_anchor and pattern.startswith("|"):
        anchored_start = True
        pattern = pattern[1:]
    if pattern.endswith("|"):
        anchored_end = True
        pattern = pattern[:-1]

    if not pattern:
        return None

    if domain_anchor:
        match = re.match(r"^([a-zA-Z0-9._*-]+)(.*)$", pattern)
        if not match:
            return None
        host, rest = match.group(1), match.group(2)
        tail = ""
        if rest.startswith("^"):
            rest = rest[1:]
            tail = r"[/:?&#]"
        body = encode_filter_text(rest)
        # A bare "||domain" must not match "domain.evil"; require a boundary
        # character. A filter with a path needs no extra boundary because the
        # url-filter is a substring match, exactly like ABP.
        if not tail and not rest:
            tail = r"[/:?&#]"
        return r"^https?://([^/]+\.)?" + escape_literal(host) + body + tail

    body = encode_filter_text(pattern)
    if anchored_start:
        body = "^" + body
    if anchored_end:
        body = body + "$"
    return body


def split_options(line: str) -> tuple[str, list[str]]:
    index = line.find("$")
    if index == -1:
        return line, []
    filter_part = line[:index]
    option_part = line[index + 1:]
    # A '$' inside a regex or path is rare; if the option part does not look
    # like options, treat the whole line as a filter.
    if not re.match(r"^[~a-zA-Z0-9_=,.:/*|-]+$", option_part):
        return line, []
    return filter_part, [o.strip() for o in option_part.split(",") if o.strip()]


def domains(value: str) -> tuple[list[str], list[str]]:
    include: list[str] = []
    exclude: list[str] = []
    for raw in value.split("|"):
        raw = raw.strip().lower()
        if not raw:
            continue
        negative = raw.startswith("~")
        host = raw[1:] if negative else raw
        host = host.strip(".")
        if not host or any(ord(c) > 127 for c in host):
            continue
        if not re.match(r"^[a-z0-9.*_-]+$", host):
            continue
        # WebKit only understands a single leading wildcard in a domain entry.
        if host.startswith("*."):
            host = "*" + host[2:]
        if host.count("*") > 1 or host.endswith(".*"):
            continue
        entry = host if host.startswith("*") or host.startswith(".") else "*" + host
        (exclude if negative else include).append(entry)
    return include, exclude


def parse_options(options: list[str]) -> dict | None:
    """Returns trigger fragments, or None when the rule is unsupported."""
    trigger: dict = {}
    resource_types: list[str] = []
    load_types: list[str] = []
    include_domains: list[str] = []
    exclude_domains: list[str] = []

    for option in options:
        lowered = option.lower()
        name = lowered.split("=", 1)[0]
        value = option.split("=", 1)[1] if "=" in option else ""

        if name in IGNORED_OPTIONS:
            continue
        if name in UNSUPPORTED_OPTIONS:
            return None
        if name == "third-party":
            load_types = ["third-party"]
        elif name == "~third-party":
            load_types = ["first-party"]
        elif name == "domain":
            inc, exc = domains(value)
            include_domains.extend(inc)
            exclude_domains.extend(exc)
        elif name in TYPE_MAP:
            resource_types.append(TYPE_MAP[name])
        elif name.startswith("~") and name[1:] in TYPE_MAP:
            continue  # negative type filters are not expressible
        else:
            return None

    # Omitting resource-type matches every resource type, which is what an
    # unfiltered EasyList rule means. Keeping the key out saves several MB.
    if resource_types:
        trigger["resource-type"] = sorted(set(resource_types))
    if load_types:
        trigger["load-type"] = load_types
    if include_domains:
        trigger["if-domain"] = sorted(set(include_domains))
    if exclude_domains:
        trigger["unless-domain"] = sorted(set(exclude_domains))
    return trigger


def network_rule(line: str) -> dict | None:
    exception = line.startswith("@@")
    if exception:
        line = line[2:]

    text, options = split_options(line)
    trigger = parse_options(options)
    if trigger is None:
        return None

    regex = abp_pattern_to_regex(text)
    if not regex or len(regex) > 2000:
        return None
    trigger = {"url-filter": regex, **trigger}
    action = {"type": "ignore-previous-rules" if exception else "block"}
    return {"trigger": trigger, "action": action}


def split_selector_list(selector: str) -> list[str]:
    parts: list[str] = []
    depth = 0
    current: list[str] = []
    for ch in selector:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth = max(0, depth - 1)
        if ch == "," and depth == 0:
            part = "".join(current).strip()
            if part:
                parts.append(part)
            current = []
        else:
            current.append(ch)
    part = "".join(current).strip()
    if part:
        parts.append(part)
    return parts


def cosmetic_rule(line: str) -> list[dict]:
    marker = "##"
    index = line.find(marker)
    if index == -1:
        return []
    domain_part = line[:index].strip()
    selector_part = line[index + len(marker):].strip()

    if not selector_part:
        return []
    # Generic hiding is skipped: EasyList's #@# unhide rules cannot be expressed,
    # so shipping every generic selector would break ordinary pages.
    if not domain_part or domain_part.startswith("~"):
        return []

    include, exclude = domains(domain_part)
    if not include:
        return []

    trigger_base: dict = {"url-filter": ".*", "if-domain": sorted(set(include))}
    if exclude:
        trigger_base["unless-domain"] = sorted(set(exclude))

    rules: list[dict] = []
    for selector in split_selector_list(selector_part):
        if len(selector) > 400:
            continue
        if BAD_SELECTOR.search(selector):
            continue
        if not SELECTOR_CHARS.match(selector):
            continue
        rules.append({
            "trigger": dict(trigger_base),
            "action": {"type": "css-display-none", "selector": selector},
        })
        if len(rules) >= 8:
            break
    return rules


def main() -> None:
    if len(sys.argv) != 4:
        sys.exit("usage: abp2wkrules.py <network|cosmetic|all> <input.txt> <output.json>")
    mode, source, destination = sys.argv[1].lower(), sys.argv[2], sys.argv[3]
    if mode not in {"network", "cosmetic", "all"}:
        sys.exit("mode must be network, cosmetic or all")

    blocks: list[dict] = []
    exceptions: list[dict] = []
    cosmetics: list[dict] = []
    seen: set[str] = set()
    skipped = 0

    with open(source, "r", encoding="utf-8", errors="ignore") as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith("!") or line.startswith("["):
                continue
            if "#@#" in line or "#?#" in line or "#$#" in line or "#%#" in line:
                skipped += 1
                continue

            if mode in {"cosmetic", "all"} and "##" in line:
                if mode == "all" or not line.startswith("@@"):
                    for rule in cosmetic_rule(line):
                        key = json.dumps(rule, sort_keys=True)
                        if key in seen:
                            continue
                        seen.add(key)
                        cosmetics.append(rule)
                continue

            if mode in {"network", "all"} and "##" not in line:
                rule = network_rule(line)
                if rule is None:
                    skipped += 1
                    continue
                key = json.dumps(rule, sort_keys=True)
                if key in seen:
                    continue
                seen.add(key)
                (exceptions if rule["action"]["type"] == "ignore-previous-rules" else blocks).append(rule)
                continue

            skipped += 1

    if mode == "cosmetic":
        rules = cosmetics
    elif mode == "network":
        rules = blocks + exceptions
    else:
        rules = blocks + cosmetics + exceptions

    for rule in rules:
        if len(json.dumps(rule)) > 4000:
            skipped += 1
    rules = [r for r in rules if len(json.dumps(r)) <= 4000]

    with open(destination, "w", encoding="utf-8") as handle:
        json.dump(rules, handle, ensure_ascii=False, separators=(",", ":"))

    print(f"wrote {len(rules)} rules -> {destination} "
          f"(block {len(blocks)}, cosmetic {len(cosmetics)}, exceptions {len(exceptions)}, "
          f"skipped {skipped} lines)")


if __name__ == "__main__":
    main()
