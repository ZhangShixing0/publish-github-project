#!/usr/bin/env python3
"""Compare the first 100 matches of a GitHub repository search in default relevance order.

Searches are anonymous by default. When using gh, use the same signed-in account for
both runs. Offline, rate-limited and incomplete responses are saved as inconclusive.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


LIMIT = 100
METHOD = {
    "endpoint": "https://api.github.com/search/repositories",
    "sort": "best-match",
    "page": 1,
    "per_page": LIMIT,
}
COMPLETE = {"found", "not_found"}


def method_for(transport: str) -> dict:
    return {**METHOD, "transport": transport, "access": "signed-in" if transport == "gh" else "anonymous"}


class SearchRequestError(Exception):
    def __init__(self, status: str, message: str):
        super().__init__(message)
        self.status = status


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def fetch(url: str, transport: str) -> dict:
    if transport == "gh":
        # gh runs the same GET under its current account. Do not persist its stderr or token.
        result = subprocess.run(
            ["gh", "api", "--hostname", "github.com", "--method", "GET", url.removeprefix("https://api.github.com/")],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=35,
        )
        if result.returncode:
            message = result.stderr.lower()
            if "rate limit" in message or "http 429" in message:
                raise SearchRequestError("rate_limited", "GitHub search rate limit.")
            status = re.search(r"http (\d{3})", message)
            reason = "GitHub HTTP " + status[1] if status else "gh api could not complete the request."
            raise SearchRequestError("error", reason)
        return json.loads(result.stdout)
    request = Request(url, headers={
        "Accept": "application/vnd.github+json",
        "User-Agent": "publish-github-project-search-check",
        "Cache-Control": "no-cache",
    })
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def observe(repository: str, query: str, transport: str) -> dict:
    params = urlencode({"q": query, "page": 1, "per_page": LIMIT})
    record = {
        "query": query,
        "observed_at": utc_now(),
        "search_url": "https://github.com/search?" + urlencode({"q": query, "type": "repositories"}),
        "api_url": METHOD["endpoint"] + "?" + params,
        "status": "error",
        "total_count": None,
        "returned_count": None,
        "incomplete_results": None,
        "rank": None,
        "top_repositories": [],
    }
    try:
        data = fetch(record["api_url"], transport)
        total, incomplete, items = data["total_count"], data["incomplete_results"], data["items"]
        if type(total) is not int or total < 0 or type(incomplete) is not bool or not isinstance(items, list):
            raise ValueError("invalid search response")
        if len(items) > LIMIT or not all(isinstance(item["full_name"], str) and item["full_name"] for item in items):
            raise ValueError("invalid repository list")
        # Keep the real result positions while publishing names only for public repositories.
        names = [item["full_name"] if item["private"] is False and item.get("visibility", "public") == "public"
                 else None for item in items]
    except SearchRequestError as error:
        record.update(status=error.status, error=str(error))
        return record
    except HTTPError as error:
        # GitHub uses both 403 and 429 for throttling. Avoid saving the raw error body.
        detail = error.read(4096).lower()
        limited = (error.code == 429 or (error.code == 403 and (
            error.headers.get("X-RateLimit-Remaining") == "0"
            or error.headers.get("Retry-After") is not None or b"rate limit" in detail
        )))
        record.update(status="rate_limited" if limited else "error", error=f"GitHub HTTP {error.code}")
        return record
    except (OSError, URLError, subprocess.TimeoutExpired, ValueError, KeyError, TypeError) as error:
        record["error"] = f"Could not read a valid GitHub response ({type(error).__name__})."
        return record

    rank = next((i for i, name in enumerate(names, 1) if name and name.casefold() == repository.casefold()), None)
    status = "found" if rank is not None else "not_found"
    if incomplete or len(names) != min(total, LIMIT):
        status = "incomplete"
    record.update(status=status, rank=rank, total_count=total, returned_count=len(names),
                  incomplete_results=incomplete, top_repositories=names[:5], nonpublic_count=names.count(None))
    return record


def validate_inputs(repository: str, queries: list[str]) -> None:
    if not isinstance(repository, str) or not re.fullmatch(r"[\w.-]+/[\w.-]+", repository, re.ASCII):
        raise ValueError("Expected a repository in OWNER/REPO form.")
    if not queries or any(not isinstance(q, str) or not q.strip() for q in queries):
        raise ValueError("Provide at least one nonempty purpose query.")
    if len(set(queries)) != len(queries):
        raise ValueError("Each purpose query should occur once.")


def validate_full_review(queries: list[str]) -> None:
    distinct = {" ".join(query.casefold().split()) for query in queries}
    if len(distinct) < 10:
        raise ValueError("A full public review needs at least 10 distinct reader queries. Use a focused check for a smaller requested set.")


def coverage(rows: list[dict]) -> str:
    measured = sum(row["status"] in COMPLETE for row in rows)
    found = sum(row["status"] == "found" for row in rows)
    return f"{found}/{measured} measured queries returned the repository, {len(rows) - measured} inconclusive"


def comparison(rows: list[dict]) -> str:
    counts = dict(new=0, lost=0, higher=0, lower=0, unchanged=0, absent_both=0, inconclusive=0)
    for row in rows:
        old = row["before"]["status"]
        new = row["status"]
        if old not in COMPLETE or new not in COMPLETE:
            key = "inconclusive"
        elif old != new:
            key = "new" if new == "found" else "lost"
        elif new == "not_found":
            key = "absent_both"
        elif row["rank_gain"] > 0:
            key = "higher"
        elif row["rank_gain"] < 0:
            key = "lower"
        else:
            key = "unchanged"
        counts[key] += 1
    return ", ".join(f"{key}={value}" for key, value in counts.items())


def read_baseline(path: Path) -> tuple[dict, str]:
    raw = path.read_bytes()
    data = json.loads(raw)
    if (not isinstance(data, dict) or data.get("version") != 1 or data.get("phase") != "before"
            or data.get("method") not in (method_for("anonymous"), method_for("gh"))
            or not isinstance(data.get("results"), list)):
        raise ValueError("Expected a before snapshot from this search method.")
    queries = [row["query"] for row in data["results"]]
    validate_inputs(data["repository"], queries)
    for row in data["results"]:
        if row.get("status") not in COMPLETE | {"error", "rate_limited", "incomplete"}:
            raise ValueError("Unrecognized baseline search status.")
        rank = row["rank"]
        if rank is not None and (type(rank) is not int or not 1 <= rank <= LIMIT):
            raise ValueError("Invalid baseline rank.")
        if row["status"] in COMPLETE and ((row["status"] == "found") != (rank is not None)):
            raise ValueError("Inconsistent baseline status and rank.")
    return data, hashlib.sha256(raw).hexdigest()


def describe_result(row: dict) -> str:
    status = row["status"]
    total, scanned, rank = row["total_count"], row["returned_count"], row["rank"]
    if status == "found":
        return f"#{rank} of {total} matches"
    if status == "not_found":
        if not total:
            return "0 matches"
        if scanned < total:
            return f"absent from the first {scanned} of {total} matches"
        return f"absent from all {total} matches"
    if status == "incomplete":
        observed = f"observed #{rank}" if rank else "no rank observed"
        return f"incomplete ({observed}, {scanned} returned of {total} reported)"
    return "rate limited (unmeasured)" if status == "rate_limited" else "request failed (unmeasured)"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="phase", required=True)
    before = modes.add_parser("before", help="Measure literal purpose queries before editing repository metadata.")
    before.add_argument("repository", metavar="OWNER/REPO")
    before.add_argument("--query", required=True, action="append", help="Repeat for each literal search phrase.")
    before.add_argument("--transport", choices=("anonymous", "gh"), default="anonymous",
                        help="Anonymous public search (default) or search with the current gh account.")
    before.add_argument("--full-review", action="store_true",
                        help="Require at least ten distinct reader queries for a public launch or discovery review.")
    after = modes.add_parser("after", help="Repeat the searches recorded in a before snapshot.",
                             description="Replay the baseline and print before and after results side by side. "
                                         "For a gh baseline, sign in with the same GitHub account.")
    after.add_argument("--baseline", type=Path, required=True)
    for mode in (before, after):
        mode.add_argument("--out", type=Path, required=True, help="New JSON snapshot path in an existing directory.")
    args = parser.parse_args(argv)

    try:
        report = {"version": 1, "phase": args.phase}
        previous_rows = []
        if args.phase == "before":
            repository, queries = args.repository, args.query
            transport = args.transport
            validate_inputs(repository, queries)
            if args.full_review:
                validate_full_review(queries)
        else:
            baseline, digest = read_baseline(args.baseline)
            previous_rows = baseline["results"]
            transport = baseline["method"]["transport"]
            repository, queries = baseline["repository"], [row["query"] for row in previous_rows]
            report["baseline_sha256"] = digest
        if args.out.exists():
            raise FileExistsError(f"Snapshot already exists: {args.out}")
        if not args.out.parent.is_dir():
            raise ValueError("The output directory does not exist.")
        results = [observe(repository, query, transport) for query in queries]
        report.update(repository=repository, method=method_for(transport), results=results)
        for row, old in zip(results, previous_rows):
            row["before"] = {key: old[key] for key in ("status", "rank", "total_count", "returned_count", "observed_at")}
            row["rank_gain"] = (old["rank"] - row["rank"]
                                if old["status"] == row["status"] == "found" else None)
        with args.out.open("x", encoding="utf-8") as stream:
            stream.write(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    except (OSError, TypeError, KeyError, ValueError) as error:
        print(f"Search check failed: {error}", file=sys.stderr)
        return 2

    for row in results:
        summary = describe_result(row)
        if "before" in row:
            summary = f"before: {describe_result(row['before'])} → after: {summary}"
        print(f"{row['query']}: {summary}")
    if previous_rows:
        print("Before: " + coverage(previous_rows))
        print("Paired results: " + comparison(results))
    print("Current: " + coverage(results))
    print(f"Saved {args.out}")
    return int(any(row["status"] not in COMPLETE for row in results + previous_rows))


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())
