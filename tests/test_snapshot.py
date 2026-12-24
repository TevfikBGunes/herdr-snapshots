import argparse
import contextlib
import importlib.machinery
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
BIN_PATH = REPO_ROOT / "bin" / "hc-snapshot"


def load_hc_snapshot():
    loader = importlib.machinery.SourceFileLoader("hc_snapshot", str(BIN_PATH))
    spec = importlib.util.spec_from_loader("hc_snapshot", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


hc = load_hc_snapshot()


def make_nested_docs():
    """
    Space sp1 ("work"), Tab tb1 ("dev"):
      row
        ├── block p1 (t1, name="agent", size={"weight": 1.5})
        └── column (size={"weight": 2.0})
              ├── block p2 (t2, name="logs", size={"weight": 1.0})
              └── row
                    ├── block p3 (t3, name="tests")
                    └── block p4 (t4, name="")
    """
    return {
        "herdr-app": {
            "value": {
                "spaces": [
                    {
                        "id": "sp1",
                        "name": "work",
                        "folder": "/tmp",
                        "tabs": [
                            {
                                "id": "tb1",
                                "name": "dev",
                                "root": {
                                    "id": "tb1",
                                    "type": "row",
                                    "children": [
                                        {
                                            "id": "p1",
                                            "type": "block",
                                            "name": "agent",
                                            "size": {"weight": 1.5},
                                            "content": {"terminal": "t1"},
                                        },
                                        {
                                            "id": "col1",
                                            "type": "column",
                                            "size": {"weight": 2.0},
                                            "children": [
                                                {
                                                    "id": "p2",
                                                    "type": "block",
                                                    "name": "logs",
                                                    "size": {"weight": 1.0},
                                                    "content": {"terminal": "t2"},
                                                },
                                                {
                                                    "id": "row2",
                                                    "type": "row",
                                                    "children": [
                                                        {
                                                            "id": "p3",
                                                            "type": "block",
                                                            "name": "tests",
                                                            "content": {"terminal": "t3"},
                                                        },
                                                        {
                                                            "id": "p4",
                                                            "type": "block",
                                                            "content": {"terminal": "t4"},
                                                        },
                                                    ],
                                                },
                                            ],
                                        },
                                    ],
                                },
                            }
                        ],
                    }
                ]
            }
        }
    }


class TestSplitTreeParsing(unittest.TestCase):
    def test_recursive_nested_split_tree_parsing(self):
        docs = make_nested_docs()
        parsed = hc.parse_docs_layout(docs)

        # DFS ordering across row -> column -> row
        self.assertEqual(parsed["order_index"], {"t1": 0, "t2": 1, "t3": 2, "t4": 3})

        meta = parsed["pane_meta_by_terminal"]
        self.assertEqual(meta["t1"]["pane_id"], "p1")
        self.assertEqual(meta["t1"]["pane_name"], "agent")
        self.assertEqual(meta["t1"]["split_path"], "0")
        self.assertEqual(meta["t1"]["tab_pane_count"], 4)

        self.assertEqual(meta["t2"]["pane_id"], "p2")
        self.assertEqual(meta["t2"]["pane_name"], "logs")
        self.assertEqual(meta["t2"]["split_path"], "1/0")
        self.assertEqual(meta["t2"]["parent_direction"], "down")

        self.assertEqual(meta["t3"]["pane_id"], "p3")
        self.assertEqual(meta["t3"]["pane_name"], "tests")
        self.assertEqual(meta["t3"]["split_path"], "1/1/0")
        self.assertEqual(meta["t3"]["parent_direction"], "right")

        self.assertEqual(meta["t4"]["pane_id"], "p4")
        self.assertEqual(meta["t4"]["pane_name"], "")
        self.assertEqual(meta["t4"]["split_path"], "1/1/1")

        # Verify tab_layouts preserves nested structure and weights
        tb_layout = parsed["tab_layouts"]["tb1"]
        self.assertEqual(tb_layout["pane_count"], 4)
        self.assertEqual(tb_layout["tab_name"], "dev")
        tree = tb_layout["split_tree"]
        self.assertEqual(tree["type"], "row")
        self.assertEqual(tree["children"][0]["size"], {"weight": 1.5})
        self.assertEqual(tree["children"][1]["type"], "column")
        self.assertEqual(tree["children"][1]["size"], {"weight": 2.0})
        self.assertEqual(tree["children"][1]["children"][1]["type"], "row")
        self.assertEqual(tree["children"][1]["children"][1]["children"][0]["terminal"], "t3")
        self.assertEqual(tree["children"][1]["children"][1]["children"][1]["terminal"], "t4")

    def test_capture_snapshot_preserves_dfs_order_and_pane_metadata(self):
        docs = make_nested_docs()
        terminals_data = {
            "terminals": {
                "4": {
                    "address": "t4",
                    "state": "live",
                    "created_ms": 1,
                    "cwd": "/tmp",
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                    "foreground": {"name": "zsh", "argv": ["/bin/zsh", "-l"], "cwd": "/tmp"},
                },
                "2": {
                    "address": "t2",
                    "state": "live",
                    "created_ms": 2,
                    "cwd": "/tmp",
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                    "foreground": {"name": "lazygit", "argv": ["lazygit"], "cwd": "/tmp"},
                },
                "1": {
                    "address": "t1",
                    "state": "live",
                    "created_ms": 3,
                    "cwd": "/tmp",
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                    "status": {"app": "antigravity", "title": "main-chat"},
                    "foreground": {
                        "name": "agy",
                        "argv": ["agy", "-r", "11111111-2222-3333-4444-555555555555"],
                        "cwd": "/tmp",
                    },
                },
                "3": {
                    "address": "t3",
                    "state": "live",
                    "created_ms": 4,
                    "cwd": "/tmp",
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                    "foreground": {"name": "zsh", "argv": ["/bin/zsh", "-l"], "cwd": "/tmp"},
                },
            }
        }
        with tempfile.TemporaryDirectory() as td:
            td_path = Path(td)
            t_path = td_path / "terminals.json"
            d_path = td_path / "docs.json"
            t_path.write_text(json.dumps(terminals_data), encoding="utf-8")
            d_path.write_text(json.dumps(docs), encoding="utf-8")

            with mock.patch.object(hc, "TERMINALS_JSON", t_path), \
                 mock.patch.object(hc, "DOCS_JSON", d_path), \
                 mock.patch.object(hc, "fetch_agy_conversations", return_value=[]):
                snap, unresolved = hc.capture_snapshot("nested-test")

        self.assertEqual(unresolved, [])
        self.assertEqual([e["address"] for e in snap["terminals"]], ["t1", "t2", "t3", "t4"])
        self.assertEqual([e["pane_id"] for e in snap["terminals"]], ["p1", "p2", "p3", "p4"])
        self.assertEqual([e["pane_name"] for e in snap["terminals"]], ["agent", "logs", "tests", ""])
        self.assertTrue(all(e["tab_pane_count"] == 4 for e in snap["terminals"]))
        self.assertIn("tb1", snap["tab_layouts"])


class TestFindMatchingLive(unittest.TestCase):
    def test_multi_pane_tab_no_collision_and_consume(self):
        entries = [
            {
                "address": "t1",
                "pane_id": "p1",
                "tab_pane_count": 3,
                "kind": "agy",
                "cwd": "/tmp",
                "where": "work / dev",
                "labels": {"herdr.tab": "tb1", "where": "work / dev"},
            },
            {
                "address": "t2",
                "pane_id": "p2",
                "tab_pane_count": 3,
                "kind": "shell",
                "cwd": "/tmp",
                "where": "work / dev",
                "labels": {"herdr.tab": "tb1", "where": "work / dev"},
            },
            {
                "address": "t3",
                "pane_id": "p3",
                "tab_pane_count": 3,
                "kind": "shell",
                "cwd": "/tmp",
                "where": "work / dev",
                "labels": {"herdr.tab": "tb1", "where": "work / dev"},
            },
        ]
        # Only pane 1 (t1) is live; panes 2 and 3 were closed
        live_only_p1 = [
            {
                "address": "t1",
                "pane_id": "p1",
                "cwd": "/tmp",
                "labels": {"herdr.tab": "tb1", "where": "work / dev"},
                "foreground": {"name": "zsh", "argv": ["/bin/zsh"], "cwd": "/tmp"},
            }
        ]
        used = set()
        entry_tab_counts = {"tb1": 3}
        m1 = hc.find_matching_live(entries[0], live_only_p1, used_live_ids=used, entry_tab_counts=entry_tab_counts)
        m2 = hc.find_matching_live(entries[1], live_only_p1, used_live_ids=used, entry_tab_counts=entry_tab_counts)
        m3 = hc.find_matching_live(entries[2], live_only_p1, used_live_ids=used, entry_tab_counts=entry_tab_counts)

        self.assertIsNotNone(m1)
        self.assertEqual(m1["address"], "t1")
        self.assertIsNone(m2)
        self.assertIsNone(m3)

        # Even if called without matching entry 1 first, entry 2 must not steal t1
        m2_fresh = hc.find_matching_live(
            entries[1],
            live_only_p1,
            used_live_ids=set(),
            entry_tab_counts=entry_tab_counts,
            reserved_live_ids={"t1"},
        )
        self.assertIsNone(m2_fresh)

    def test_pane_id_match_when_address_changed(self):
        entry = {
            "address": "t_old",
            "pane_id": "p2",
            "tab_pane_count": 2,
            "kind": "agy",
            "cwd": "/tmp",
            "labels": {"herdr.tab": "tb1"},
        }
        live = [
            {"address": "t_live_1", "pane_id": "p1", "labels": {"herdr.tab": "tb1"}},
            {"address": "t_live_2", "pane_id": "p2", "labels": {"herdr.tab": "tb1"}},
        ]
        used = set()
        m = hc.find_matching_live(entry, live, used_live_ids=used, entry_tab_counts={"tb1": 2})
        self.assertIsNotNone(m)
        self.assertEqual(m["address"], "t_live_2")
        self.assertIn("t_live_2", used)

        # Consumed terminal cannot be matched again
        m_again = hc.find_matching_live(entry, live, used_live_ids=used, entry_tab_counts={"tb1": 2})
        self.assertIsNone(m_again)

    def test_single_pane_tab_fallback(self):
        entry = {
            "address": "t_old",
            "pane_id": "p_old",
            "tab_pane_count": 1,
            "kind": "agy",
            "cwd": "/tmp",
            "labels": {"herdr.tab": "tb_single"},
        }
        live = [
            {"address": "t_new", "pane_id": "p_new", "labels": {"herdr.tab": "tb_single"}},
        ]
        used = set()
        m = hc.find_matching_live(entry, live, used_live_ids=used, entry_tab_counts={"tb_single": 1})
        self.assertIsNotNone(m)
        self.assertEqual(m["address"], "t_new")


class TestFilterEntries(unittest.TestCase):
    def setUp(self):
        self.entries = [
            {
                "address": "t1",
                "pane_id": "p1",
                "space": "work",
                "where": "work / dev",
                "labels": {"herdr.space": "sp1", "herdr.tab": "tb1"},
            },
            {
                "address": "t2",
                "pane_id": "p2",
                "space": "work",
                "where": "work / dev",
                "labels": {"herdr.space": "sp1", "herdr.tab": "tb1"},
            },
            {
                "address": "t3",
                "pane_id": "p3",
                "space": "other",
                "where": "other / main",
                "labels": {"herdr.space": "sp2", "herdr.tab": "tb2"},
            },
        ]

    def test_filter_by_space(self):
        res = hc.filter_entries(self.entries, space_filter="work")
        self.assertEqual([e["address"] for e in res], ["t1", "t2"])

    def test_filter_by_tab(self):
        res = hc.filter_entries(self.entries, tab_filter="tb1")
        self.assertEqual([e["address"] for e in res], ["t1", "t2"])

    def test_filter_by_pane_targets_exact_pane_only(self):
        res_by_id = hc.filter_entries(self.entries, pane_filter="p2")
        self.assertEqual([e["address"] for e in res_by_id], ["t2"])

        res_by_addr = hc.filter_entries(self.entries, pane_filter="t1")
        self.assertEqual([e["address"] for e in res_by_addr], ["t1"])


class TestCmdRestoreDryRun(unittest.TestCase):
    def _make_split_snapshot(self):
        docs = make_nested_docs()
        parsed = hc.parse_docs_layout(docs)
        return {
            "name": "split-snap",
            "scope": "full",
            "saved_at": "2026-12-24T12:00:00+00:00",
            "count": 4,
            "agy_count": 2,
            "agent_count": 2,
            "cmd_count": 1,
            "tab_layouts": parsed["tab_layouts"],
            "terminals": [
                {
                    "address": "t1",
                    "pane_id": "p1",
                    "pane_name": "agent",
                    "tab_name": "dev",
                    "split_path": "0",
                    "tab_pane_count": 4,
                    "space": "work",
                    "where": "work / dev",
                    "kind": "agy",
                    "cwd": "/tmp",
                    "restore_argv": ["agy", "-r", "11111111-2222-3333-4444-555555555555"],
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                },
                {
                    "address": "t2",
                    "pane_id": "p2",
                    "pane_name": "logs",
                    "tab_name": "dev",
                    "split_path": "1/0",
                    "tab_pane_count": 4,
                    "space": "work",
                    "where": "work / dev",
                    "kind": "cmd",
                    "cwd": "/tmp",
                    "restore_argv": ["lazygit"],
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                },
                {
                    "address": "t3",
                    "pane_id": "p3",
                    "pane_name": "tests",
                    "tab_name": "dev",
                    "split_path": "1/1/0",
                    "tab_pane_count": 4,
                    "space": "work",
                    "where": "work / dev",
                    "kind": "agy",
                    "cwd": "/tmp",
                    "restore_argv": ["agy", "-r", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"],
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                },
                {
                    "address": "t4",
                    "pane_id": "p4",
                    "pane_name": "",
                    "tab_name": "dev",
                    "split_path": "1/1/1",
                    "tab_pane_count": 4,
                    "space": "work",
                    "where": "work / dev",
                    "kind": "shell",
                    "cwd": "/tmp",
                    "restore_argv": [],
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                },
            ],
        }

    def test_in_place_multi_pane_resume_dry_run(self):
        snap = self._make_split_snapshot()
        live_terms = [
            {
                "address": f"t{i}",
                "pane_id": f"p{i}",
                "state": "live",
                "cwd": "/tmp",
                "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                "foreground": {"name": "zsh", "argv": ["/bin/zsh"], "cwd": "/tmp"},
            }
            for i in (1, 2, 3, 4)
        ]

        with tempfile.TemporaryDirectory() as td:
            snap_dir = Path(td)
            (snap_dir / "split-snap.json").write_text(json.dumps(snap), encoding="utf-8")
            args = argparse.Namespace(
                name="split-snap",
                space=None,
                tab=None,
                pane=None,
                dry_run=True,
                force=False,
                allow_missing_volumes=False,
                json=False,
            )
            buf = io.StringIO()
            with mock.patch.object(hc, "SNAPSHOT_DIR", snap_dir), \
                 mock.patch.object(hc, "get_live_terminals", return_value=live_terms), \
                 mock.patch.object(hc, "get_live_docs", return_value=make_nested_docs()), \
                 contextlib.redirect_stdout(buf):
                rc = hc.cmd_restore(args)

        out = buf.getvalue()
        self.assertEqual(rc, 0)
        self.assertIn("[DRY-RUN IN-PLACE] t1 (work / dev) <- cd /tmp && agy -r 11111111-2222-3333-4444-555555555555", out)
        self.assertIn("[DRY-RUN IN-PLACE] t2 (work / dev) <- cd /tmp && lazygit", out)
        self.assertIn("[DRY-RUN IN-PLACE] t3 (work / dev) <- cd /tmp && agy -r aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", out)
        self.assertIn("[ATLANDI - shell zaten açık] t4 (work / dev)", out)
        self.assertNotIn("[DRY-RUN HERDR-APP]", out)

    def test_from_scratch_split_tree_recreation_dry_run(self):
        snap = self._make_split_snapshot()
        with tempfile.TemporaryDirectory() as td:
            snap_dir = Path(td)
            (snap_dir / "split-snap.json").write_text(json.dumps(snap), encoding="utf-8")
            args = argparse.Namespace(
                name="split-snap",
                space=None,
                tab=None,
                pane=None,
                dry_run=True,
                force=False,
                allow_missing_volumes=False,
                json=False,
            )
            buf = io.StringIO()
            with mock.patch.object(hc, "SNAPSHOT_DIR", snap_dir), \
                 mock.patch.object(hc, "get_live_terminals", return_value=[]), \
                 mock.patch.object(hc, "get_live_docs", return_value=None), \
                 contextlib.redirect_stdout(buf):
                rc = hc.cmd_restore(args)

        out = buf.getvalue()
        self.assertEqual(rc, 0)
        lines = [ln for ln in out.splitlines() if ln.startswith("[DRY-RUN HERDR-APP]")]
        # Expect: space.new (p1), pane.rename (agent), pane.split right (p2), pane.rename (logs),
        #         pane.split down (p3), pane.rename (tests), pane.split right (p4)
        self.assertEqual(len(lines), 7, f"Unexpected commands:\n{out}")
        self.assertIn("space.new", lines[0])
        self.assertIn("11111111-2222-3333-4444-555555555555", lines[0])

        self.assertIn("pane.rename", lines[1])
        self.assertIn('"name": "agent"', lines[1])

        self.assertIn("pane.split", lines[2])
        self.assertIn('"direction": "right"', lines[2])
        self.assertIn('"lazygit"', lines[2])

        self.assertIn("pane.rename", lines[3])
        self.assertIn('"name": "logs"', lines[3])

        self.assertIn("pane.split", lines[4])
        self.assertIn('"direction": "down"', lines[4])
        self.assertIn("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", lines[4])

        self.assertIn("pane.rename", lines[5])
        self.assertIn('"name": "tests"', lines[5])

        self.assertIn("pane.split", lines[6])
        self.assertIn('"direction": "right"', lines[6])

    def test_partial_split_tab_restores_only_missing_pane_via_pane_split(self):
        snap = self._make_split_snapshot()
        # Only pane 1 (t1) is live and already running agy; restore just pane 3 (--pane p3)
        live_terms = [
            {
                "address": "t1",
                "pane_id": "p1",
                "state": "live",
                "cwd": "/tmp",
                "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / dev"},
                "status": {"app": "antigravity"},
                "foreground": {"name": "agy", "argv": ["agy", "-r", "11111111-2222-3333-4444-555555555555"], "cwd": "/tmp"},
            }
        ]
        with tempfile.TemporaryDirectory() as td:
            snap_dir = Path(td)
            (snap_dir / "split-snap.json").write_text(json.dumps(snap), encoding="utf-8")
            args = argparse.Namespace(
                name="split-snap",
                space=None,
                tab=None,
                pane="p3",
                dry_run=True,
                force=False,
                allow_missing_volumes=False,
                json=False,
            )
            buf = io.StringIO()
            with mock.patch.object(hc, "SNAPSHOT_DIR", snap_dir), \
                 mock.patch.object(hc, "get_live_terminals", return_value=live_terms), \
                 mock.patch.object(hc, "get_live_docs", return_value=make_nested_docs()), \
                 contextlib.redirect_stdout(buf):
                rc = hc.cmd_restore(args)

        out = buf.getvalue()
        self.assertEqual(rc, 0)
        lines = [ln for ln in out.splitlines() if ln.startswith("[DRY-RUN HERDR-APP]")]
        self.assertEqual(len(lines), 2, f"Unexpected output:\n{out}")
        self.assertIn("pane.split", lines[0])
        self.assertIn('"pane": "p1"', lines[0])
        self.assertIn('"direction": "right"', lines[0])
        self.assertIn("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", lines[0])
        self.assertIn("pane.rename", lines[1])
        self.assertIn('"name": "tests"', lines[1])


class TestHistoryPromoteRename(unittest.TestCase):
    def _sample_snap(self, name: str, count: int, addr: str = "t1"):
        return {
            "name": name,
            "scope": "full",
            "saved_at": "2026-12-24T12:00:00+00:00",
            "count": count,
            "agy_count": 1,
            "terminals": [
                {
                    "address": addr,
                    "pane_id": "p1",
                    "space": "work",
                    "where": "work / main",
                    "kind": "agy",
                    "cwd": "/tmp",
                    "restore_argv": ["agy", "-r", "11111111-2222-3333-4444-555555555555"],
                    "labels": {"herdr.space": "sp1", "herdr.tab": "tb1", "where": "work / main"},
                }
            ],
        }

    def test_archive_history_list_and_restore_rev(self):
        with tempfile.TemporaryDirectory() as td:
            snap_dir = Path(td)
            hist_dir = snap_dir / ".history"
            auto_hist = snap_dir / ".auto-history"
            cur = snap_dir / "work.json"
            old_snap = self._sample_snap("work", 1, addr="t1")
            new_snap = self._sample_snap("work", 2, addr="t2")
            new_snap["terminals"][0]["cwd"] = "/tmp/updated"
            cur.write_text(json.dumps(old_snap), encoding="utf-8")

            with mock.patch.object(hc, "SNAPSHOT_DIR", snap_dir), \
                 mock.patch.object(hc, "HISTORY_DIR", hist_dir), \
                 mock.patch.object(hc, "AUTO_HISTORY_DIR", auto_hist):
                unchanged = hc._archive_previous_snapshot("work", cur, hc.snapshot_fingerprint(new_snap), 5)
                self.assertFalse(unchanged)
                cur.write_text(json.dumps(new_snap), encoding="utf-8")

                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    rc = hc.cmd_history(argparse.Namespace(name="work", json=True))
                self.assertEqual(rc, 0)
                hist_data = json.loads(buf.getvalue())
                self.assertEqual(len(hist_data["revisions"]), 1)
                rev_id = hist_data["revisions"][0]["rev_id"]

                # Restore from that specific history revision (--rev)
                buf2 = io.StringIO()
                with mock.patch.object(hc, "get_live_terminals", return_value=[]), \
                     mock.patch.object(hc, "get_live_docs", return_value=None), \
                     contextlib.redirect_stdout(buf2):
                    rc2 = hc.cmd_restore(
                        argparse.Namespace(
                            name="work",
                            rev=rev_id,
                            space=None,
                            tab=None,
                            pane=None,
                            dry_run=True,
                            force=False,
                            allow_missing_volumes=False,
                            json=False,
                        )
                    )
                self.assertEqual(rc2, 0)
                self.assertIn("11111111-2222-3333-4444-555555555555", buf2.getvalue())

    def test_rename_moves_snapshot_and_history(self):
        with tempfile.TemporaryDirectory() as td:
            snap_dir = Path(td)
            hist_dir = snap_dir / ".history"
            (snap_dir / "old.json").write_text(json.dumps(self._sample_snap("old", 1)), encoding="utf-8")
            (hist_dir / "old").mkdir(parents=True)
            (hist_dir / "old" / "20261224-120000.json").write_text(json.dumps(self._sample_snap("old", 1)), encoding="utf-8")

            with mock.patch.object(hc, "SNAPSHOT_DIR", snap_dir), \
                 mock.patch.object(hc, "HISTORY_DIR", hist_dir):
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    rc = hc.cmd_rename(argparse.Namespace(old_name="old", new_name="renamed", json=True))
                self.assertEqual(rc, 0)
                self.assertFalse((snap_dir / "old.json").exists())
                self.assertTrue((snap_dir / "renamed.json").exists())
                self.assertTrue((hist_dir / "renamed" / "20261224-120000.json").exists())
                self.assertEqual(json.loads((snap_dir / "renamed.json").read_text())["name"], "renamed")

    def test_promote_auto_to_permanent_snapshot(self):
        with tempfile.TemporaryDirectory() as td:
            snap_dir = Path(td)
            hist_dir = snap_dir / ".history"
            (snap_dir / "auto.json").write_text(json.dumps(self._sample_snap("auto", 1)), encoding="utf-8")

            with mock.patch.object(hc, "SNAPSHOT_DIR", snap_dir), \
                 mock.patch.object(hc, "HISTORY_DIR", hist_dir):
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    rc = hc.cmd_promote(argparse.Namespace(source="auto", target="pinned-1", rev=None, force=False, json=True))
                self.assertEqual(rc, 0)
                self.assertTrue((snap_dir / "auto.json").exists())
                self.assertTrue((snap_dir / "pinned-1.json").exists())
                self.assertEqual(json.loads((snap_dir / "pinned-1.json").read_text())["name"], "pinned-1")


if __name__ == "__main__":
    unittest.main()
