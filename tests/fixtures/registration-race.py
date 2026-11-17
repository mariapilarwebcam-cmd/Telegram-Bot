import sys, json, sqlite3, types
from pathlib import Path
from contextlib import contextmanager
root = Path(__file__).resolve().parents[2]
payload = json.loads(sys.argv[1])
file = Path(payload["file"]).resolve()
if not file.is_relative_to(root / ".local-test-tmp"):
    raise RuntimeError("Fixture path outside isolated test directory")
@contextmanager
def transaction():
    db = sqlite3.connect(str(file), timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    class Tx:
        def query_one(self, sql, args=None, required_columns=None):
            row = db.execute(sql, args or []).fetchone()
            return dict(row) if row else None
        def execute(self, sql, args=None):
            cur = db.execute(sql, args or [])
            return {"affected_row_count": cur.rowcount}
    try:
        db.execute("BEGIN IMMEDIATE")
        yield Tx()
        db.execute("COMMIT")
    except BaseException:
        if db.in_transaction:
            db.execute("ROLLBACK")
        raise
    finally:
        db.close()
sys.modules["turso_client"] = types.SimpleNamespace(turso_write_transaction=transaction)
sys.path.insert(0, str(root / "api/bot"))
from registration_referrals import create_registered_user, attribute_referral
if payload.get("kind") == "link":
    result = attribute_referral(payload["owner"], payload["code"])
else:
    result = create_registered_user(payload["owner"], None, "Synthetic", "es", payload["code"])
print(json.dumps(result))
