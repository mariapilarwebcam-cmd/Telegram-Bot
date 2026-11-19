"""BL17 async HTTP-v2 transactions. No retries and no environment reads on import."""
import os
import asyncio
import time
import math
from contextlib import asynccontextmanager
from urllib.parse import urlsplit, urljoin
import httpx

class DeliveryUnavailable(RuntimeError):
    pass

class DeliveryDB:
    @asynccontextmanager
    async def transaction(self):
        raw = os.getenv('TURSO_DATABASE_URL', '').replace('libsql://', 'https://').rstrip('/')
        secret = os.getenv('TURSO_AUTH_TOKEN', '')
        parsed = urlsplit(raw)
        if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or not secret:
            raise DeliveryUnavailable('db_configuration_unavailable')
        async with httpx.AsyncClient(timeout=5, follow_redirects=False) as client:
            tx = DeliveryTransaction(client, raw + '/v2/pipeline', secret)
            begun = False
            try:
                await tx.query('PRAGMA foreign_keys=ON')
                await tx.query('BEGIN IMMEDIATE')
                begun = True
                yield tx
                await tx.query('COMMIT')
                begun = False
            except BaseException as error:
                if begun:
                    try:
                        await tx.query('ROLLBACK')
                    except BaseException:
                        pass
                if isinstance(error, (DeliveryUnavailable, asyncio.CancelledError)):
                    raise
                raise DeliveryUnavailable('db_result_unconfirmed') from None
            finally:
                try:
                    await asyncio.wait_for(tx.close(), 2)
                except BaseException:
                    pass

class DeliveryTransaction:
    def __init__(self, client, url, secret):
        self.client, self.url, self.secret = client, url, secret
        self.origin = urlsplit(url).netloc
        self.baton = None
        self.deadline = time.monotonic() + 20
        self.calls = 0

    async def query(self, sql, args=()):
        remaining = self.deadline - time.monotonic()
        self.calls += 1
        if remaining <= 0 or self.calls > 24:
            raise DeliveryUnavailable('db_budget_exhausted')
        def arg(v):
            if v is None:
                return {'type': 'null'}
            if isinstance(v, int):
                return {'type': 'integer', 'value': str(v)}
            return {'type': 'text', 'value': str(v)}
        body = {'baton': self.baton, 'requests': [{'type': 'execute', 'stmt': {'sql': sql, 'args': [arg(v) for v in args]}}]}
        response = await self.client.post(self.url, headers={'Authorization': 'Bearer ' + self.secret}, json=body, timeout=min(5, remaining))
        if response.status_code != 200:
            raise DeliveryUnavailable('db_transport_unavailable')
        data = response.json()
        if not isinstance(data, dict) or not isinstance(data.get('results'), list) or len(data['results']) != 1:
            raise DeliveryUnavailable('db_response_invalid')
        baton = data.get('baton')
        if not isinstance(baton, str) or not baton:
            raise DeliveryUnavailable('db_stream_invalid')
        self.baton = baton
        if data.get('base_url'):
            target = urljoin(self.url, data['base_url'])
            p = urlsplit(target)
            if p.scheme != 'https' or p.netloc != self.origin or p.username or p.password or p.query or p.fragment:
                raise DeliveryUnavailable('db_stream_invalid')
            self.url = target.rstrip('/') + '/v2/pipeline' if not target.endswith('/v2/pipeline') else target
        result = data['results'][0]
        if result.get('type') != 'ok' or result.get('response', {}).get('type') != 'execute':
            raise DeliveryUnavailable('db_statement_unconfirmed')
        result = result['response'].get('result')
        if not isinstance(result, dict) or not isinstance(result.get('cols'), list) or not isinstance(result.get('rows'), list):
            raise DeliveryUnavailable('db_result_invalid')
        names = [c['name'] for c in result['cols']]
        rows = []
        for row in result['rows']:
            if len(row) != len(names):
                raise DeliveryUnavailable('db_result_invalid')
            values = []
            for cell in row:
                kind, value = cell.get('type'), cell.get('value')
                if kind == 'null':
                    values.append(None)
                elif kind == 'integer':
                    if not isinstance(value, str) or str(int(value)) != value:
                        raise DeliveryUnavailable('db_integer_invalid')
                    values.append(int(value))
                elif kind == 'real':
                    number=float(value)
                    if not math.isfinite(number):
                        raise DeliveryUnavailable('db_number_invalid')
                    values.append(number)
                elif kind == 'text' and isinstance(value, str):
                    values.append(value)
                else:
                    raise DeliveryUnavailable('db_cell_invalid')
            rows.append(dict(zip(names, values)))
        return rows

    async def close(self):
        if self.baton:
            await self.client.post(self.url, headers={'Authorization': 'Bearer ' + self.secret}, json={'baton': self.baton, 'requests': [{'type': 'close'}]}, timeout=2)
