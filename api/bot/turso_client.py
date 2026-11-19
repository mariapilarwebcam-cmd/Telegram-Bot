"""
Cliente HTTP para Turso (libSQL) — Vercel no soporta el cliente libsql nativo en Python
de forma sencilla, así que usamos la API HTTP v2.

Referencia: https://docs.turso.tech/sdk/http/reference

Funciones:
    turso_query(sql, args)       → List[dict]
    turso_query_one(sql, args)   → dict | None
    turso_execute(sql, args)     → { affected_row_count, last_insert_rowid }
"""

import os
import httpx
from typing import Optional, List, Dict, Any

TURSO_URL_RAW = os.getenv("TURSO_DATABASE_URL", "").strip()
TURSO_TOKEN = os.getenv("TURSO_AUTH_TOKEN", "").strip()

if not TURSO_URL_RAW:
    raise RuntimeError("❌ Falta TURSO_DATABASE_URL")
if not TURSO_TOKEN:
    raise RuntimeError("❌ Falta TURSO_AUTH_TOKEN")

# Convertir libsql:// → https://
TURSO_URL = TURSO_URL_RAW.replace("libsql://", "https://").rstrip("/")
PIPELINE_URL = f"{TURSO_URL}/v2/pipeline"


def _to_arg(value: Any) -> Dict[str, Any]:
    """Convierte un valor Python al formato de argumento de Turso."""
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": "1" if value else "0"}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "real", "value": str(value)}
    # Cualquier otra cosa → texto
    return {"type": "text", "value": str(value)}


def _parse_cell(cell: Any) -> Any:
    """
    ✅ FIX: Convierte una celda del formato Turso al valor Python nativo.
    Turso devuelve:
      {"type": "integer", "value": "0"}
      {"type": "text",    "value": "hola"}
      {"type": "real",    "value": "3.14"}
      {"type": "null"}
    Y queremos:
      0
      "hola"
      3.14
      None
    """
    if cell is None:
        return None
    if not isinstance(cell, dict):
        return cell

    t = cell.get("type")
    v = cell.get("value")

    if t == "null":
        return None
    if t == "integer":
        try:
            if not isinstance(v, str) or str(int(v)) != v:
                raise ValueError()
            return int(v)
        except (ValueError, TypeError):
            raise RuntimeError("db_integer_invalid") from None
    if t == "real":
        try:
            if v is None:
                raise ValueError()
            return float(v)
        except (ValueError, TypeError):
            raise RuntimeError("db_number_invalid") from None
    if t == "text":
        return v if v is not None else ""
    if t == "blob":
        return v  # base64 string
    return v


def _pipeline(sql: str, args: Optional[List[Any]] = None) -> Dict[str, Any]:
    """Ejecuta UNA query vía pipeline HTTP y devuelve el `result` crudo."""
    stmt = {
        "sql": sql,
        "args": [_to_arg(a) for a in (args or [])],
    }
    body = {"requests": [{"type": "execute", "stmt": stmt}, {"type": "close"}]}

    try:
        with httpx.Client(timeout=5.0, follow_redirects=False) as client:
            r = client.post(
                PIPELINE_URL,
                headers={
                    "Authorization": f"Bearer {TURSO_TOKEN}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
    except httpx.RequestError as e:
        raise RuntimeError("db_transport_unavailable") from None

    if r.status_code != 200:
        raise RuntimeError("db_transport_unavailable")

    try:
        data = r.json()
    except Exception:
        raise RuntimeError("db_response_invalid") from None

    for res in (data.get("results") or []):
        if res.get("type") == "error":
            err = res.get("error") or {}
            msg = err.get("message") or str(err)
            raise RuntimeError("db_statement_unconfirmed")
        if res.get("type") == "ok":
            response = res.get("response") or {}
            if response.get("type") == "execute":
                return response.get("result") or {}

    return {}


def turso_query(sql: str, args: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
    """SELECT → lista de dicts con valores Python nativos."""
    result = _pipeline(sql, args)
    cols = [c["name"] for c in (result.get("cols") or [])]
    raw_rows = result.get("rows") or []

    parsed_rows: List[Dict[str, Any]] = []
    for raw in raw_rows:
        row: Dict[str, Any] = {}
        for i, col in enumerate(cols):
            cell = raw[i] if i < len(raw) else None
            row[col] = _parse_cell(cell)
        parsed_rows.append(row)

    return parsed_rows


def turso_query_one(sql: str, args: Optional[List[Any]] = None) -> Optional[Dict[str, Any]]:
    """SELECT → primera fila o None."""
    rows = turso_query(sql, args)
    return rows[0] if rows else None


def turso_execute(sql: str, args: Optional[List[Any]] = None) -> Dict[str, Any]:
    """INSERT/UPDATE/DELETE → info de filas afectadas."""
    result = _pipeline(sql, args)
    return {
        "affected_row_count": result.get("affected_row_count", 0),
        "last_insert_rowid": result.get("last_insert_rowid"),
    }


# BL04: interactive write transaction on one HTTP v2 stream. No automatic retries.
class TursoWriteTransaction:
    def __enter__(self):
        import time
        self._deadline = time.monotonic() + 25
        self._calls = 0
        self._baton = None
        self._url = PIPELINE_URL
        self._client = httpx.Client(timeout=5.0, follow_redirects=False)
        try:
            self._run("BEGIN IMMEDIATE")
            return self
        except BaseException:
            self._finish_stream()
            raise

    def _exchange(self, requests):
        import time
        from urllib.parse import urlsplit, urljoin
        self._calls += 1
        remaining = self._deadline - time.monotonic()
        if remaining <= 0 or self._calls > 20:
            raise RuntimeError("registration_transaction_budget")
        response = self._client.post(
            self._url, headers={"Authorization": f"Bearer {TURSO_TOKEN}", "Content-Type": "application/json"},
            json={"baton": self._baton, "requests": requests}, timeout=min(5.0, remaining))
        if response.status_code != 200:
            raise RuntimeError("registration_transport_unavailable")
        data = response.json()
        if not isinstance(data, dict):
            raise RuntimeError("registration_response_invalid")
        baton = data.get("baton")
        if baton is not None and (not isinstance(baton, str) or not baton):
            raise RuntimeError("registration_baton_invalid")
        self._baton = baton
        base = data.get("base_url")
        if base is not None:
            if not isinstance(base, str):
                raise RuntimeError("registration_stream_origin_changed")
            old, new = urlsplit(PIPELINE_URL), urlsplit(base)
            if (new.scheme != old.scheme or new.netloc != old.netloc or new.username or new.password
                    or new.query or new.fragment):
                raise RuntimeError("registration_stream_origin_changed")
            self._url = urljoin(base, "v2/pipeline")
        results = data.get("results")
        if not isinstance(results, list) or len(results) != len(requests):
            raise RuntimeError("registration_result_missing")
        values = []
        for request, item in zip(requests, results):
            if not isinstance(item, dict) or item.get("type") != "ok":
                raise RuntimeError("registration_sql_unconfirmed")
            result = item.get("response")
            if not isinstance(result, dict) or result.get("type") != request["type"]:
                raise RuntimeError("registration_result_invalid")
            values.append(result.get("result"))
        return values

    def _run(self, sql, args=None):
        result = self._exchange([{"type": "execute", "stmt": {
            "sql": sql, "args": [_to_arg(a) for a in (args or [])], "want_rows": True}}])[0]
        if not self._baton or not isinstance(result, dict):
            raise RuntimeError("registration_stream_closed")
        affected = result.get("affected_row_count")
        cols, rows = result.get("cols"), result.get("rows")
        if (type(affected) is not int or affected < 0 or not isinstance(cols, list) or not isinstance(rows, list)
                or any(not isinstance(c, dict) or not isinstance(c.get("name"), str) for c in cols)):
            raise RuntimeError("registration_result_invalid")
        parsed = []
        for row in rows:
            if not isinstance(row, list) or len(row) != len(cols):
                raise RuntimeError("registration_row_invalid")
            values = {}
            for col, cell in zip(cols, row):
                if not isinstance(cell, dict):
                    raise RuntimeError("registration_cell_invalid")
                kind, value = cell.get("type"), cell.get("value")
                if kind == "null":
                    value = None
                elif kind == "integer":
                    import re
                    if not isinstance(value, str) or not re.fullmatch(r"-?\d+", value):
                        raise RuntimeError("registration_integer_invalid")
                    value = int(value)
                elif kind != "text" or not isinstance(value, str):
                    raise RuntimeError("registration_cell_invalid")
                values[col["name"]] = value
            parsed.append(values)
        return {"rows": parsed, "columns": [c["name"] for c in cols], "affected_row_count": affected}

    def query_one(self, sql, args=None, required_columns=None):
        result = self._run(sql, args)
        columns = result["columns"]
        if (not columns or len(set(columns)) != len(columns)
                or not set(required_columns or ()).issubset(columns) or len(result["rows"]) > 1):
            raise RuntimeError("registration_select_incomplete")
        return result["rows"][0] if result["rows"] else None

    def execute(self, sql, args=None):
        return self._run(sql, args)

    def _finish_stream(self):
        try:
            if self._baton:
                # Closing the stream rolls back any transaction not committed.
                self._client.post(self._url, headers={"Authorization": f"Bearer {TURSO_TOKEN}"},
                                  json={"baton": self._baton, "requests": [{"type": "close"}]}, timeout=5.0)
        except Exception:
            pass  # Cleanup is not evidence of COMMIT. Never change its outcome.
        finally:
            self._client.close()

    def __exit__(self, kind, error, traceback):
        try:
            if kind is None:
                try:
                    self._run("COMMIT")
                except Exception as commit_error:
                    raise RuntimeError("registration_commit_uncertain") from commit_error
            else:
                try:
                    self._run("ROLLBACK")
                except Exception as rollback_error:
                    raise RuntimeError("registration_rollback_uncertain") from rollback_error
        finally:
            self._finish_stream()
        return False


def turso_write_transaction():
    return TursoWriteTransaction()
