"""BL17 operational Telegram delivery; never an economic authority."""
import asyncio
import hashlib
import hmac
import json
import os
import re
import time
import uuid
import httpx
from api.support.delivery_db import DeliveryUnavailable

MAX_ID = 9007199254740991
SCHEMA_HASHES = {"attempt_no_delete":"94e5912cd7e4deda13e2fac9fc829a4ac4441b3eaac0d3d48c2fc5bc8c20654c","delivery_no_delete":"6a86dfa807827eefa17d7b515bceef214b7148439e480c784e29a448f2b50d91","policy_no_delete":"230db7cbca342525d5908f0487be6e0a6b0c56aee01e9f5608afa40aa96e9273","referral_notification_delivery_guard":"a80711e104baeacc7a89b2b60b6e80316d108137752633d155b48c7cb6baf280","referral_notification_new_identity":"db76be52933e1e0dcc868888e860a4090a97771a3cb9b86347d404b53f5edb9c","referral_notification_retain":"f7eb02f74f26b73cab5ecfc68ec2090d545b8ca85ef770e4697d47568e41af8d","support_delivery_binding":"5f3064e8e06235a4fc369334c4e47daf0e704377015d00a2c762f8ad88bfc0b9","support_link_attach":"6fcca5d40de27f4fa333ce0009be67cacb048eb611be31d989bd0ea1fa1fde39","support_link_delete_guard":"f49018e1ada1116a6032b77e80ec4c5071502394d27cf7633491d323d1da1033","support_link_replace_guard":"f38fde24e084dd5717e6b07f638f472a20a9dbd5e45c1e39168d8383c9fe3eab","support_link_update_guard":"558325e27a8dbce5af6fb41a3cdf0550d038392b7a905e89a82863016ed8a520","support_message_operations":"7f31564d8b5d2e2303d9645d9e71486aec9c3f83c108dd0058ad4e429a7f1701","support_no_delete":"0ddd3b1a83c1baf9084113ee3b6fd2eba2eb990c310b0e07d0a052ddf670c84b","support_operation_identity":"b5f3daafdf1d11ee3e728e857c57c1984bff0a35f7050444cf390bde74989b37","support_operation_no_replace":"c22adad81fdb2bdfcd922a0b8905ef52734616c45271b4310130e4981b9b4276","support_operation_parent":"e3656b009aea81cf42a495e8b10785d0586e51ff1d05795a7791a221adff6d1e","support_parent":"8bd8043a02ebbd3f892d281fd3b2dd424902cc8f02ac8d56d82d03416e810186","telegram_attempt_insert":"13a51278a81e00cce539503f1d81890fdd0b850ae46f8e704cf073431a0ab2d0","telegram_attempt_no_replace":"a3874f33ea03414f6720969ea589772b969ef8c64cfbd4ee3a13c6efe687aca8","telegram_attempt_update":"f7c3c1317dabb9ff7e62d004c2add4a57e37bdf280116c7801c396837a417d5a","telegram_delivery_attempts":"4ce398f94083b99316f45e6d2a6a72f3318a339ad19b113502e744c6093fdfd8","telegram_delivery_due":"254092a0f0c24462c8ac6780ccc2294680a127d2fbcfa7dc95aa61b47a2834c9","telegram_delivery_identity":"19376bcd42b5cf070afe2f3cdb21056964d0643c034ee30b9fd34fed34642f8d","telegram_delivery_initial":"0ad7702ade52d1ad4f868a40285eae634702891f22ac06307f9189d2a84df01d","telegram_delivery_no_replace":"6ccd94f0bdb2c51262d5f94fd799487bde2a84434e53121f3a79b0349e0f090a","telegram_delivery_operations":"bd4077faadec13d70c45b31421fe10742bf0a73f728ac40b032acd30225d1767","telegram_delivery_policy":"86bc362e3a4f1779145e32f7143ab4d8e949b54c993255b4acf1fe33e2b95d40","telegram_delivery_transition":"e258c4acf7194a6c592cdf13610066b99059f2a3c5626ebc28f79c0b01c99bc5","telegram_policy_immutable":"60857da4426ba17a5a8296069173a66b97cdd8f542524a0e2ab884169bf9939c","telegram_policy_no_replace":"db6194cc31392f854f2ea4db766789b9798fda12a4f2b69d61fedf8a20df4642"}

def identifier(value, signed=False):
    value = str(value)
    if not re.fullmatch(r'-?[1-9][0-9]*' if signed else r'[1-9][0-9]*', value) or abs(int(value)) > MAX_ID:
        raise DeliveryUnavailable('identity_invalid')
    return value

def agents():
    values = os.getenv('SUPPORT_AGENT_IDS', '').split(',')
    if not values or any(not re.fullmatch(r'[1-9][0-9]{0,15}', v.strip()) or int(v.strip()) > MAX_ID for v in values):
        return set()
    return {v.strip() for v in values}

async def schema(tx):
    names=tuple(SCHEMA_HASHES)
    objects=await tx.query('SELECT name,sql FROM sqlite_schema WHERE name IN ('+','.join('?' for _ in names)+')',names)
    actual={r['name']:hashlib.sha256(re.sub(r'\s+',' ',r['sql'].strip()).encode()).hexdigest() for r in objects if r['sql']}
    if actual != SCHEMA_HASHES:
        raise DeliveryUnavailable('delivery_schema_unavailable')
    p = await tx.query('SELECT version FROM telegram_delivery_policy WHERE id=1')
    if p != [{'version': 27}]:
        raise DeliveryUnavailable('delivery_schema_unavailable')
    flags = await tx.query('PRAGMA foreign_keys')
    if not flags or flags[0].get('foreign_keys') != 1:
        raise DeliveryUnavailable('delivery_schema_unavailable')
    await tx.query('SELECT id,intent_json,legacy_conversation_id FROM support_message_operations LIMIT 0')
    await tx.query('SELECT id,notification_id,lease_token,fence,result_message_id FROM telegram_delivery_operations LIMIT 0')
    await tx.query('SELECT delivery_id,attempt,started_at,outcome FROM telegram_delivery_attempts LIMIT 0')

async def first(tx, sql, args=()):
    rows = await tx.query(sql, args)
    return rows[0] if rows else None

async def throttle(owner, identity, agent=False):
    url = os.getenv('UPSTASH_REDIS_REST_URL', '').rstrip('/')
    token = os.getenv('UPSTASH_REDIS_REST_TOKEN', '')
    from urllib.parse import urlsplit
    p = urlsplit(url)
    if p.scheme != 'https' or not p.hostname or p.username or p.password or p.query or p.fragment or not token:
        raise DeliveryUnavailable('request_control_unavailable')
    key = 'rl:support:v1:' + ('agent:' if agent else 'user:') + hmac.new(token.encode(), owner.encode(), hashlib.sha256).hexdigest()
    script = "local t=redis.call('TIME');local n=t[1]*1000+math.floor(t[2]/1000);redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',n-3600000);if redis.call('ZSCORE',KEYS[1],ARGV[1]) then return {1,0} end;local m=redis.call('ZCOUNT',KEYS[1],n-60000,'+inf');local h=redis.call('ZCARD',KEYS[1]);if m>=5 or h>=20 then return {0,60} end;redis.call('ZADD',KEYS[1],n,ARGV[1]);redis.call('PEXPIRE',KEYS[1],3600000);return {1,0}"
    try:
        async with httpx.AsyncClient(timeout=1.5, follow_redirects=False) as client:
            response = await client.post(url, headers={'Authorization': 'Bearer ' + token}, json=['EVAL', script, '1', key, identity])
            data = response.json()
            if response.status_code != 200 or not isinstance(data, dict) or not isinstance(data.get('result'),list) or any(type(v) is not int for v in data['result']) or data['result'] not in ([1, 0], [0, 60]):
                raise ValueError()
            if data['result'] == [0, 60]:
                raise DeliveryUnavailable('request_rate_limited')
    except DeliveryUnavailable:
        raise
    except Exception:
        raise DeliveryUnavailable('request_control_unavailable') from None

async def register_message(db, message, update_id=None):
    user = message.from_user
    if not user or user.is_bot or message.sender_chat is not None:
        raise DeliveryUnavailable('support_identity_invalid')
    owner = identifier(user.id)
    bot_id = identifier(message.bot.id)
    source_chat = identifier(message.chat.id, True)
    mid = int(identifier(message.message_id))
    admin = identifier(os.getenv('ADMIN_CHAT_ID', ''), True)
    if update_id is not None and (type(update_id) is not int or update_id < 0 or update_id > MAX_ID):
        raise DeliveryUnavailable('update_identity_invalid')
    kind = 'agent' if source_chat == admin and message.reply_to_message else 'user' if message.chat.type == 'private' else 'agent'
    if kind == 'user' and source_chat != owner:
        raise DeliveryUnavailable('support_identity_invalid')
    if kind == 'agent' and (source_chat != admin or owner not in agents() or not message.reply_to_message):
        raise DeliveryUnavailable('support_agent_unauthorized')
    # Metadata only. Never duplicate text, captions, file URLs or bytes in Turso.
    content = str(message.content_type)
    reply_id = message.reply_to_message.message_id if kind == 'agent' else None
    intent = json.dumps({'kind': kind, 'actor': owner, 'chat': source_chat, 'message': mid, 'reply': reply_id, 'content_type': content}, sort_keys=True, separators=(',', ':'))
    async with db.transaction() as tx:
        await schema(tx)
        old = await first(tx, 'SELECT * FROM support_message_operations WHERE bot_id=? AND source_chat_id=? AND source_message_id=?', [bot_id, source_chat, mid])
        if old:
            if old['intent_json'] != intent or update_id is not None and old['update_id'] != update_id:
                raise DeliveryUnavailable('support_intent_conflict')
            return old['id']
    if os.getenv('SUPPORT_DELIVERY_OPERATIONS_ENABLED') != 'true' or not agents():
        raise DeliveryUnavailable('support_admission_disabled')
    await throttle(owner, bot_id + ':' + source_chat + ':' + str(mid), kind == 'agent')
    async with db.transaction() as tx:
        await schema(tx)
        old = await first(tx, 'SELECT * FROM support_message_operations WHERE bot_id=? AND source_chat_id=? AND source_message_id=?', [bot_id, source_chat, mid])
        if old:
            if old['intent_json'] != intent or update_id is not None and old['update_id'] != update_id:
                raise DeliveryUnavailable('support_intent_conflict')
            return old['id']
        parent = None
        target = owner
        if kind == 'agent':
            parent = await first(tx, "SELECT p.* FROM support_message_operations p JOIN telegram_delivery_operations d ON d.support_operation_id=p.id WHERE p.kind='user' AND p.bot_id=? AND p.admin_chat_id=? AND d.target_chat_id=? AND d.result_message_id=? AND d.state='sent' AND d.step IN('notice','forward')", [bot_id, admin, admin, reply_id])
            if not parent:
                raise DeliveryUnavailable('support_reference_unverified')
            target = parent['target_user_id']
        op = str(uuid.uuid4())
        await tx.query('INSERT INTO support_message_operations(id,bot_id,source_chat_id,source_message_id,update_id,kind,actor_id,target_user_id,admin_chat_id,parent_id,intent_json) VALUES(?,?,?,?,?,?,?,?,?,?,?)', [op, bot_id, source_chat, mid, update_id, kind, owner, target, admin, parent['id'] if parent else None, intent])
        steps = [('notice', 'send_message', admin), ('forward', 'forward_message', admin), ('user_ack', 'send_message', owner)] if kind == 'user' else [('agent_reply', 'copy_message', target), ('agent_ack', 'send_message', admin)]
        dependency = None
        for step, method, destination in steps:
            delivery = str(uuid.uuid4())
            await tx.query('INSERT INTO telegram_delivery_operations(id,support_operation_id,step,method,bot_id,target_chat_id,source_chat_id,source_message_id,dependency_id) VALUES(?,?,?,?,?,?,?,?,?)', [delivery, op, step, method, bot_id, destination, source_chat if method != 'send_message' else None, mid if method != 'send_message' else None, dependency])
            dependency = delivery
        return op

async def recover_expired(db):
    async with db.transaction() as tx:
        await schema(tx)
        await tx.query("UPDATE telegram_delivery_operations SET state='uncertain',error_code='delivery_uncertain',lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id IN(SELECT d.id FROM telegram_delivery_operations d WHERE d.state='claimed' AND d.lease_until<=unixepoch() AND EXISTS(SELECT 1 FROM telegram_delivery_attempts a WHERE a.delivery_id=d.id AND a.attempt=d.attempt_count AND a.started_at IS NOT NULL) LIMIT 50)")
        await tx.query("UPDATE telegram_delivery_operations SET state='pending',lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id IN(SELECT d.id FROM telegram_delivery_operations d WHERE d.state='claimed' AND d.lease_until<=unixepoch() AND NOT EXISTS(SELECT 1 FROM telegram_delivery_attempts a WHERE a.delivery_id=d.id AND a.attempt=d.attempt_count AND a.started_at IS NOT NULL) LIMIT 50)")

async def permitted(tx, d):
    if d['notification_id'] is not None:
        return bool(await first(tx, "SELECT n.id FROM referral_commission_notifications n JOIN referral_commissions c ON c.id=n.referral_commission_id JOIN users u ON u.telegram_id=c.referrer_id JOIN referral_notification_state s ON s.id=1 WHERE n.id=? AND s.enabled=1 AND s.activated_at IS NOT NULL AND c.id>s.min_commission_id AND c.source='stars' AND c.referrer_id=?", [d['notification_id'], d['target_chat_id']]))
    op = await first(tx, 'SELECT * FROM support_message_operations WHERE id=?', [d['support_operation_id']])
    if not op or op['admin_chat_id'] != os.getenv('ADMIN_CHAT_ID') or op['bot_id'] != os.getenv('SUPPORT_BOT_TOKEN', '').split(':')[0]:
        return False
    if d['step'] == 'user_ack' and op['legacy_conversation_id'] is None:
        return False
    return op['kind'] != 'agent' or op['actor_id'] in agents()

async def claim(db, delivery):
    async with db.transaction() as tx:
        await schema(tx)
        d = await first(tx, 'SELECT * FROM telegram_delivery_operations WHERE id=?', [delivery])
        if not d or d['state'] != 'pending' or not await permitted(tx, d):
            return None
        if d['attempt_count'] >= 5:
            await tx.query("UPDATE telegram_delivery_operations SET state='failed',error_code='attempts_exhausted' WHERE id=?", [delivery])
            return None
        token = str(uuid.uuid4())
        d = await first(tx, "UPDATE telegram_delivery_operations SET state='claimed',attempt_count=attempt_count+1,lease_token=?,lease_until=unixepoch()+120,fence=fence+1,updated_at=unixepoch() WHERE id=? AND state='pending' AND next_attempt_at<=unixepoch() AND(dependency_id IS NULL OR EXISTS(SELECT 1 FROM telegram_delivery_operations p WHERE p.id=telegram_delivery_operations.dependency_id AND p.state='sent')) RETURNING *", [token, delivery])
        if d:
            await tx.query('INSERT INTO telegram_delivery_attempts(delivery_id,attempt,lease_token,fence) VALUES(?,?,?,?)', [d['id'], d['attempt_count'], token, d['fence']])
        return d

async def owned(tx, d, margin=0):
    if not await first(tx, "SELECT id FROM telegram_delivery_operations WHERE id=? AND state='claimed' AND lease_token=? AND fence=? AND lease_until>unixepoch()+?", [d['id'], d['lease_token'], d['fence'], margin]):
        raise DeliveryUnavailable('delivery_fence_lost')

async def dispatch(db, d, bot, deadline, on_outcome=None):
    observed_ok = False
    try:
        if time.monotonic() + 10 >= deadline or str(bot.id) != d['bot_id']:
            return
        async with db.transaction() as tx:
            await owned(tx, d, 10)
            if not await permitted(tx, d) or time.monotonic() + 10 >= deadline:
                return
            start = await tx.query("UPDATE telegram_delivery_attempts SET outcome='started',started_at=unixepoch() WHERE delivery_id=? AND attempt=? AND lease_token=? AND fence=? RETURNING delivery_id", [d['id'], d['attempt_count'], d['lease_token'], d['fence']])
            if len(start) != 1:
                raise DeliveryUnavailable('delivery_start_unconfirmed')
        if time.monotonic() + 8 >= deadline:
            return
        result_id = None
        outcome, http_code, delay = 'uncertain', None, None
        try:
            kwargs = {'chat_id': int(d['target_chat_id']), 'request_timeout': 8}
            if d['method'] == 'send_message':
                texts = {'notice': 'Nuevo mensaje de soporte. Caso ' + (d['support_operation_id'] or '')[:8], 'user_ack': 'Tu mensaje ha sido entregado al equipo de soporte.', 'agent_ack': 'Telegram ha aceptado la respuesta para el usuario.', 'commission': 'Se ha acreditado una comision. Consulta tu saldo en privado.'}
                kwargs.update(text=texts[d['step']], parse_mode=None)
            else:
                kwargs.update(from_chat_id=int(d['source_chat_id']), message_id=d['source_message_id'])
            ack = await asyncio.wait_for(getattr(bot, d['method'])(**kwargs), timeout=8)
            mid = getattr(ack, 'message_id', None)
            valid = type(mid) is int and 0 < mid <= MAX_ID
            if d['method'] != 'copy_message':
                valid = valid and str(getattr(getattr(ack, 'chat', None), 'id', '')) == d['target_chat_id']
            if valid:
                outcome, result_id, http_code = 'accepted', mid, 200
        except Exception as error:
            # Classify only explicit Telegram API rejection; never log the exception.
            from aiogram.exceptions import TelegramRetryAfter, TelegramBadRequest, TelegramForbiddenError
            if isinstance(error, TelegramRetryAfter) and type(error.retry_after) is int and 0 < error.retry_after <= 604800:
                outcome, http_code, delay = 'retryable', 429, max(error.retry_after, min(3600, 60 * 2 ** (d['attempt_count'] - 1)))
            elif isinstance(error, (TelegramBadRequest, TelegramForbiddenError)):
                outcome, http_code = 'rejected', 403 if isinstance(error, TelegramForbiddenError) else 400
        async with db.transaction() as tx:
            await owned(tx, d)
            receipt = await tx.query('UPDATE telegram_delivery_attempts SET outcome=?,finished_at=unixepoch(),result_message_id=?,http_code=?,retry_after=? WHERE delivery_id=? AND attempt=? AND lease_token=? AND fence=? RETURNING delivery_id', [outcome, result_id, http_code, delay, d['id'], d['attempt_count'], d['lease_token'], d['fence']])
            if len(receipt) != 1:
                raise DeliveryUnavailable('delivery_ack_unconfirmed')
            state = 'sent' if outcome == 'accepted' else 'pending' if outcome == 'retryable' and d['attempt_count'] < 5 else 'failed' if outcome in ('retryable', 'rejected') else 'uncertain'
            code = None if state == 'sent' else 'delivery_uncertain' if state == 'uncertain' else 'retry_after' if state == 'pending' else 'attempts_exhausted' if outcome == 'retryable' else 'rejected'
            await tx.query('UPDATE telegram_delivery_operations SET state=?,result_message_id=?,error_code=?,next_attempt_at=unixepoch()+?,lease_token=NULL,lease_until=NULL,updated_at=unixepoch() WHERE id=?', [state, result_id, code, delay or 0, d['id']])
            if state == 'sent' and d['step'] == 'forward':
                op = await first(tx, 'SELECT * FROM support_message_operations WHERE id=?', [d['support_operation_id']])
                notice = await first(tx, "SELECT result_message_id FROM telegram_delivery_operations WHERE support_operation_id=? AND step='notice' AND state='sent'", [op['id']])
                if not notice:
                    raise DeliveryUnavailable('support_association_unconfirmed')
                await tx.query('INSERT INTO support_conversations(admin_message_id,user_id,user_message_id) VALUES(?,?,?) ON CONFLICT(admin_message_id) DO NOTHING', [notice['result_message_id'], int(op['target_user_id']), result_id])
                link = await first(tx, 'SELECT id FROM support_conversations WHERE admin_message_id=? AND user_id=? AND user_message_id=?', [notice['result_message_id'], int(op['target_user_id']), result_id])
                if not link:
                    raise DeliveryUnavailable('support_association_unconfirmed')
                await tx.query('UPDATE support_message_operations SET legacy_conversation_id=? WHERE id=?', [link['id'], op['id']])
            if d['notification_id'] is not None and state in ('sent', 'failed'):
                await tx.query("UPDATE referral_commission_notifications SET status=?,sent_at=CASE WHEN ?='sent' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE sent_at END,claim_token=NULL,lease_until=NULL,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),last_error=? WHERE id=?", [state, state, code, d['notification_id']])
        # Only the committed delivery result can count as accepted.
        observed_ok = outcome == 'accepted'
    finally:
        if on_outcome is not None:
            try:
                on_outcome(observed_ok)
            except BaseException:
                pass

async def process_support(db, op, bot, deadline=None):
    deadline = deadline or time.monotonic() + 45
    await recover_expired(db)
    async with db.transaction() as tx:
        rows = await tx.query('SELECT id FROM telegram_delivery_operations WHERE support_operation_id=? ORDER BY created_at,rowid LIMIT 3', [op])
    for row in rows:
        if time.monotonic() + 10 >= deadline:
            break
        d = await claim(db, row['id'])
        if d:
            await dispatch(db, d, bot, deadline)

async def register_commission(db, notification_id, bot_id):
    async with db.transaction() as tx:
        await schema(tx)
        old = await first(tx, 'SELECT id FROM telegram_delivery_operations WHERE notification_id=?', [notification_id])
        if old:
            return old['id']
        n = await first(tx, "SELECT n.*,c.source FROM referral_commission_notifications n JOIN referral_commissions c ON c.id=n.referral_commission_id JOIN users u ON u.telegram_id=c.referrer_id JOIN telegram_delivery_policy p ON p.id=1 JOIN referral_notification_state s ON s.id=1 WHERE n.id=? AND n.id>p.legacy_notification_max_id AND c.id>p.legacy_commission_max_id AND n.status='pending' AND n.attempt_count=0 AND n.claim_token IS NULL AND c.source='stars' AND s.enabled=1 AND s.activated_at IS NOT NULL AND c.id>s.min_commission_id", [notification_id])
        if not n:
            return None
        delivery = str(uuid.uuid4())
        await tx.query("INSERT INTO telegram_delivery_operations(id,notification_id,step,method,bot_id,target_chat_id) VALUES(?,?,'commission','send_message',?,?)", [delivery, notification_id, identifier(bot_id), n['referrer_id']])
        return delivery

async def inspect_support(db, operation_id, bot_id):
    async with db.transaction() as tx:
        await schema(tx)
        root=await first(tx,'SELECT id FROM support_message_operations WHERE id=? AND bot_id=?',[operation_id,str(bot_id)])
        if not root:
            raise DeliveryUnavailable('support_reference_unverified')
        return await tx.query("SELECT step,state,error_code,attempt_count,CASE WHEN state='uncertain' AND updated_at<=unixepoch()-2592000 THEN 1 ELSE 0 END AS review_due FROM telegram_delivery_operations WHERE support_operation_id=? ORDER BY created_at,rowid LIMIT 3",[operation_id])
