"""BL04 HTTP v2 transaction regression; synthetic transport, no network/credentials."""
import unittest, sqlite3, types, sys, os, importlib.util
from pathlib import Path
from unittest.mock import patch
ROOT = Path(__file__).resolve().parents[1]
class Wire:
    def __init__(self):
        self.db = sqlite3.connect(":memory:", isolation_level=None)
        self.baton = None
        self.calls = []
        self.closed = False
        self.lost_commit = False
        self.invalid = False
        self.error_sql = None
        self.bad_base = False
    def post(self, url, headers=None, json=None, **kwargs):
        expected = self.baton
        if json.get("baton") != expected:
            raise AssertionError("Wrong stream baton")
        results = []
        for item in json["requests"]:
            if item["type"] == "close":
                if self.db.in_transaction:
                    self.db.execute("ROLLBACK")
                self.baton = None
                results.append({"type": "ok", "response": {"type": "close"}})
                continue
            stmt = item["stmt"]
            sql = stmt["sql"]
            self.calls.append(sql)
            self.baton = "baton-" + str(len(self.calls))
            if sql == self.error_sql:
                results.append({"type": "error", "error": {"message": "synthetic SQL failure"}})
                continue
            args = [None if a["type"] == "null" else int(a["value"]) if a["type"] == "integer" else a["value"] for a in stmt["args"]]
            try:
                cursor = self.db.execute(sql, args)
                cols = [{"name": c[0]} for c in (cursor.description or [])]
                def cell(v):
                    return {"type": "null"} if v is None else {"type": "integer", "value": str(v)} if type(v) is int else {"type": "text", "value": v}
                rows = [[cell(v) for v in row] for row in cursor.fetchall()] if cols else []
                result = {"cols": cols, "rows": rows, "affected_row_count": max(0, cursor.rowcount)}
                results.append({"type": "ok", "response": {"type": "execute", "result": result}})
            except sqlite3.Error:
                results.append({"type": "error", "error": {"message": "synthetic SQL failure"}})
            if sql == "COMMIT" and self.lost_commit:
                self.lost_commit = False
                raise OSError("lost commit acknowledgement")
        payload = {"baton": self.baton, "results": results}
        if self.invalid:
            payload["results"] = []
        if self.bad_base:
            payload["base_url"] = "https://untrusted.invalid/"
        return types.SimpleNamespace(status_code=200, json=lambda: payload)
    def close(self):
        self.closed = True
class Tests(unittest.TestCase):
    def setUp(self):
        self.wire = Wire()
        env = {"TURSO_DATABASE_URL": "libsql://local.invalid", "TURSO_AUTH_TOKEN": "synthetic-test-only"}
        self.env = patch.dict(os.environ, env, clear=True)
        self.env.start()
        def client(**kwargs):
            self.wire.baton = None
            self.wire.closed = False
            return self.wire
        self.http = patch.dict(sys.modules, {"httpx": types.SimpleNamespace(Client=client)})
        self.http.start()
        spec = importlib.util.spec_from_file_location("bl04_turso", ROOT / "api/bot/turso_client.py")
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
    def tearDown(self):
        self.wire.db.close()
        self.http.stop()
        self.env.stop()
    def test_baton_continuity_and_committed_result(self):
        with self.module.turso_write_transaction() as tx:
            tx.execute("CREATE TABLE sample(id INTEGER PRIMARY KEY,value INTEGER)")
            tx.execute("INSERT INTO sample VALUES(?,?)", [1, 10])
            self.assertEqual(tx.query_one("SELECT * FROM sample")["value"], 10)
        self.assertEqual(self.wire.calls[0], "BEGIN IMMEDIATE")
        self.assertEqual(self.wire.calls[-1], "COMMIT")
        self.assertTrue(self.wire.closed)
        self.assertEqual(self.wire.db.execute("SELECT value FROM sample").fetchone()[0], 10)
    def test_work_failure_rolls_back_all_statements(self):
        self.wire.db.execute("CREATE TABLE sample(id INTEGER PRIMARY KEY)")
        with self.assertRaises(RuntimeError):
            with self.module.turso_write_transaction() as tx:
                tx.execute("INSERT INTO sample VALUES(1)")
                tx.execute("INSERT INTO missing VALUES(1)")
        self.assertEqual(self.wire.db.execute("SELECT COUNT(*) FROM sample").fetchone()[0], 0)
        self.assertIn("ROLLBACK", self.wire.calls)
        self.assertTrue(self.wire.closed)
    def test_lost_commit_is_uncertain_and_never_retried(self):
        self.wire.db.execute("CREATE TABLE sample(id INTEGER PRIMARY KEY)")
        self.wire.lost_commit = True
        with self.assertRaisesRegex(RuntimeError, "commit_uncertain"):
            with self.module.turso_write_transaction() as tx:
                tx.execute("INSERT INTO sample VALUES(1)")
        self.assertEqual(self.wire.calls.count("COMMIT"), 1)
        self.assertEqual(self.wire.db.execute("SELECT COUNT(*) FROM sample").fetchone()[0], 1)
        self.assertTrue(self.wire.closed)
    def test_missing_results_is_not_absence_or_success(self):
        self.wire.invalid = True
        with self.assertRaisesRegex(RuntimeError, "result_missing"):
            with self.module.turso_write_transaction():
                self.fail("invalid BEGIN should never expose a transaction")
        self.assertTrue(self.wire.closed)
    def test_redirected_stream_never_receives_credentials(self):
        self.wire.bad_base = True
        with self.assertRaisesRegex(RuntimeError, "origin_changed"):
            with self.module.turso_write_transaction():
                self.fail("unexpected stream origin")
        self.assertTrue(self.wire.closed)
    def test_malformed_integer_fails_closed(self):
        self.wire.db.execute("CREATE TABLE sample(value TEXT)")
        self.wire.db.execute("INSERT INTO sample VALUES('x')")
        original = self.wire.post
        def malformed(*args, **kwargs):
            r = original(*args, **kwargs)
            data = r.json()
            for item in data["results"]:
                result = item.get("response", {}).get("result", {})
                if result.get("rows"):
                    result["rows"][0][0] = {"type": "integer", "value": "invalid"}
            return types.SimpleNamespace(status_code=200, json=lambda: data)
        self.wire.post = malformed
        with self.assertRaisesRegex(RuntimeError, "integer_invalid"):
            with self.module.turso_write_transaction() as tx:
                tx.query_one("SELECT * FROM sample")
        self.assertTrue(self.wire.closed)
    def test_select_without_expected_columns_never_means_absence(self):
        original = self.wire.post
        for cols in ([], [{"name": "unexpected"}]):
            def incomplete(*args, **kwargs):
                r = original(*args, **kwargs)
                data = r.json()
                for item in data["results"]:
                    result = item.get("response", {}).get("result", {})
                    if "SELECT" in kwargs.get("json", {}).get("requests", [{}])[0].get("stmt", {}).get("sql", ""):
                        result["cols"], result["rows"] = cols, []
                return types.SimpleNamespace(status_code=200, json=lambda: data)
            self.wire.post = incomplete
            with self.assertRaisesRegex(RuntimeError, "select_incomplete"):
                with self.module.turso_write_transaction() as tx:
                    tx.query_one("SELECT 1 AS telegram_id", required_columns=("telegram_id",))
            self.wire.post = original

    def test_actual_python_helper_rolls_back_seen_and_replays_lost_creation(self):
        # Minimal schema retaining all columns used by the real creation helper.
        columns = "telegram_id TEXT PRIMARY KEY,username TEXT,first_name TEXT,language TEXT,gems INTEGER,purchased_gems INTEGER,bonus_gems INTEGER,referral_code TEXT UNIQUE,referred_by TEXT,total_referrals INTEGER,paying_referrals_count INTEGER,hook_messages_remaining INTEGER,hook_used INTEGER,age_verified INTEGER,pending_referral_code TEXT,gender TEXT,interested_in TEXT,onboarding_complete INTEGER,last_active TEXT,photo_tokens INTEGER,photo_tokens_at INTEGER"
        self.wire.db.executescript("CREATE TABLE users("+columns+");CREATE TABLE telegram_ids_seen(telegram_id TEXT PRIMARY KEY);CREATE TRIGGER fail_user BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT,'failure');END;")
        spec = importlib.util.spec_from_file_location("bl04_registration", ROOT / "api/bot/registration_referrals.py")
        registration = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"turso_client": self.module}):
            spec.loader.exec_module(registration)
        with self.assertRaises(RuntimeError):
            registration.create_registered_user("123", None, "Synthetic", "es", "CODE")
        self.assertEqual(self.wire.db.execute("SELECT COUNT(*) FROM telegram_ids_seen").fetchone()[0], 0)
        self.wire.db.execute("DROP TRIGGER fail_user")
        self.wire.lost_commit = True
        with self.assertRaisesRegex(RuntimeError, "commit_uncertain"):
            registration.create_registered_user("123", None, "Synthetic", "es", "CODE")
        fields = ("gems", "purchased_gems", "bonus_gems", "photo_tokens", "hook_messages_remaining")
        user = registration.create_registered_user("123", None, "Synthetic", "es", "NEW")
        self.assertEqual(tuple(user[field] for field in fields), (0, 0, 10, 1, 0))
        self.assertEqual(self.wire.db.execute("SELECT COUNT(*) FROM users").fetchone()[0], 1)
        self.wire.db.execute("UPDATE users SET gems=24,purchased_gems=20,bonus_gems=7 WHERE telegram_id='123'")
        user = registration.create_registered_user("123", None, "Synthetic", "es", "EXISTING")
        self.assertEqual(tuple(user[field] for field in fields), (24, 20, 7, 1, 0))
        self.wire.db.execute("DELETE FROM users WHERE telegram_id=\'123\'")
        user = registration.create_registered_user("123", None, "Synthetic", "es", "RECREATED")
        self.assertEqual(tuple(user[field] for field in fields), (0, 0, 0, 1, 0))
        self.wire.error_sql = "SELECT telegram_id FROM telegram_ids_seen WHERE telegram_id=?"
        with self.assertRaises(RuntimeError):
            registration.create_registered_user("456", None, "Synthetic", "es", "FAIL")
        self.assertEqual(self.wire.db.execute("SELECT COUNT(*) FROM users WHERE telegram_id=\'456\'").fetchone()[0], 0)
if __name__ == "__main__":
    unittest.main(verbosity=2)
