import contextlib
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

import check_purpose_search as search


def page(names, total=None, incomplete=False):
    return {"total_count": len(names) if total is None else total, "incomplete_results": incomplete,
            "items": [{"full_name": name, "private": False} for name in names]}


class PurposeSearchTests(unittest.TestCase):
    def invoke(self, args):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return search.main(args)

    def test_full_review_counts_distinct_queries_before_network_access(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(search, "fetch", return_value=page([])) as fetch:
            args = ["before", "o/r", "--full-review", "--out", str(Path(tmp) / "before.json")]
            for i in range(9):
                args.extend(["--query", f"Task {i}"])
            self.assertEqual(self.invoke(args + ["--query", "  TASK   0 "]), 2)
            fetch.assert_not_called()
            self.assertEqual(self.invoke(args + ["--query", "中文任务"]), 0)
            self.assertEqual(fetch.call_count, 10)

    def test_coverage_distinguishes_losses_rank_drops_and_unmeasured_queries(self):
        rows = [
            {"before": {"status": "found"}, "status": "not_found", "rank_gain": None},
            {"before": {"status": "found"}, "status": "found", "rank_gain": -2},
            {"before": {"status": "not_found"}, "status": "found", "rank_gain": None},
            {"before": {"status": "found"}, "status": "error", "rank_gain": None},
        ]
        self.assertIn("2/3 measured", search.coverage(rows))
        self.assertEqual(search.comparison(rows),
                         "new=1, lost=1, higher=0, lower=1, unchanged=0, absent_both=0, inconclusive=1")

    def test_baseline_replay_uses_identical_literal_queries_and_transport(self):
        queries = ["小红书 多关键词 搜索", "xiaohongshu keyword search"]
        rows = [page(["one/a", "Owner/Tool"]), page([]), page(["owner/tool"]), page(["another/tool"])]
        with tempfile.TemporaryDirectory() as tmp, patch.object(search, "fetch", side_effect=rows) as fetch:
            before, after = Path(tmp, "before.json"), Path(tmp, "after.json")
            args = ["before", "owner/tool", "--transport", "gh", "--out", str(before)]
            for query in queries:
                args.extend(["--query", query])
            self.assertEqual(self.invoke(args), 0)
            self.assertEqual(self.invoke(["after", "--baseline", str(before), "--out", str(after)]), 0)
            self.assertEqual(fetch.call_args_list[:2], fetch.call_args_list[2:])
            for call, query in zip(fetch.call_args_list[:2], queries):
                url, transport = call.args
                self.assertEqual(transport, "gh")
                self.assertEqual(parse_qs(urlsplit(url).query), {"q": [query], "page": ["1"], "per_page": ["100"]})
            report = json.loads(after.read_text(encoding="utf-8"))
            self.assertEqual(report["results"][0]["rank_gain"], 1)
            self.assertEqual(report["results"][0]["before"]["rank"], 2)
            self.assertEqual(report["results"][1]["status"], "not_found")
            self.assertIsNone(report["results"][1]["rank_gain"])
            original = before.read_bytes()
            self.assertEqual(self.invoke(args), 2)
            self.assertEqual(before.read_bytes(), original)
            self.assertEqual(fetch.call_count, 4)

    def test_incomplete_and_short_pages_never_imply_absence_or_exact_rank(self):
        records = [page(["x/y"], incomplete=True), page(["OWNER/TOOL"], total=3)]
        with patch.object(search, "fetch", side_effect=records):
            for expected in (None, 1):
                row = search.observe("owner/tool", "my task", "anonymous")
                self.assertEqual(row["status"], "incomplete")
                self.assertEqual(row["rank"], expected)

    def test_rank_is_bounded_to_first_hundred_even_when_many_matches(self):
        names = [f"some/repo-{index}" for index in range(100)]
        with patch.object(search, "fetch", return_value=page(names, total=1200)):
            found = search.observe(names[-1], "my task", "anonymous")
            missing = search.observe("owner/tool", "my task", "anonymous")
        self.assertEqual((found["status"], found["rank"]), ("found", 100))
        self.assertEqual((missing["status"], missing["returned_count"], missing["total_count"]), ("not_found", 100, 1200))
        self.assertEqual(len(found["top_repositories"]), 5)

    def test_cli_prints_the_observed_window_and_both_ranks(self):
        first_hundred = [f"some/repo-{index}" for index in range(100)]
        with tempfile.TemporaryDirectory() as tmp, patch.object(search, "fetch", side_effect=[
            page(first_hundred, total=1200), page(["other/tool", "o/r"]), page(["o/r"]), page(["o/r"])
        ]):
            before, after = Path(tmp, "before.json"), Path(tmp, "after.json")
            self.assertEqual(self.invoke(["before", "o/r", "--query", "task one", "--query", "task two",
                                          "--out", str(before)]), 0)
            with contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertEqual(search.main(["after", "--baseline", str(before), "--out", str(after)]), 0)
            self.assertIn("task one: before: absent from the first 100 of 1200 matches → after: #1 of 1", output.getvalue())
            self.assertIn("task two: before: #2 of 2 matches → after: #1 of 1", output.getvalue())

    def test_throttled_baseline_can_be_replayed_without_claiming_rank_gain(self):
        limited = HTTPError("https://api.github.com", 403, "", {"X-RateLimit-Remaining": "0"}, io.BytesIO())
        with tempfile.TemporaryDirectory() as tmp, patch.object(search, "fetch", side_effect=[limited, page(["o/r"])]):
            before, after = Path(tmp, "before.json"), Path(tmp, "after.json")
            self.assertEqual(self.invoke(["before", "o/r", "--query", "my task", "--out", str(before)]), 1)
            self.assertEqual(self.invoke(["after", "--baseline", str(before), "--out", str(after)]), 1)
            row = json.loads(after.read_text(encoding="utf-8"))["results"][0]
            self.assertEqual((row["before"]["status"], row["before"]["rank"]), ("rate_limited", None))
            self.assertIsNone(row["before"]["total_count"])
            self.assertIsNone(row["rank_gain"])

    def test_invalid_response_network_and_auth_errors_are_not_absence(self):
        errors = [URLError("unreachable"), HTTPError("", 403, "", {}, io.BytesIO()), {"junk": True}]
        with patch.object(search, "fetch", side_effect=errors):
            for unused in errors:
                row = search.observe("owner/tool", "my task", "anonymous")
                self.assertEqual(row["status"], "error")
                self.assertIsNone(row["rank"])
                self.assertIsNone(row["returned_count"])

    def test_cli_private_results_and_error_output_are_not_disclosed(self):
        results = page(["private/hidden", "public/tool"])
        results["items"][0]["private"] = True
        success = subprocess.CompletedProcess([], 0, json.dumps(results), "")
        failure = subprocess.CompletedProcess([], 1, "", "HTTP 429: rate limit for secret account")
        with patch.object(search.subprocess, "run", side_effect=[success, failure]) as run:
            public = search.observe("public/tool", "my task", "gh")
            limited = search.observe("public/tool", "my task", "gh")
        self.assertIn("--method", run.call_args.args[0])
        self.assertIn("GET", run.call_args.args[0])
        self.assertEqual((public["rank"], public["nonpublic_count"]), (2, 1))
        self.assertEqual(public["top_repositories"], [None, "public/tool"])
        self.assertNotIn("private/hidden", json.dumps(public))
        self.assertEqual(limited["status"], "rate_limited")
        self.assertNotIn("secret account", json.dumps(limited))


if __name__ == "__main__":
    unittest.main()
