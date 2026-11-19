"""Conservative BL17 commission notifications. Economic processors are untouched."""
import asyncio
import os
import time
from api.support.delivery_db import DeliveryDB
from api.support.delivery_operations import schema, first, register_commission, recover_expired, claim, dispatch

async def notify_commission(result, buyer_id, charge_id, bot):
    if bot is None or result.get('commission_pending') or not result.get('commission_applied'):
        return
    db = DeliveryDB()
    async with asyncio.timeout(45):
        async with db.transaction() as tx:
            await schema(tx)
            c = await first(tx, "SELECT c.* FROM referral_commissions c JOIN referral_notification_state s ON s.id=1 WHERE c.referred_id=? AND c.reference=? AND c.source='stars' AND s.enabled=1 AND s.activated_at IS NOT NULL AND c.id>s.min_commission_id", [str(buyer_id),str(charge_id)])
            if not c:
                return
            n = await first(tx,'SELECT id FROM referral_commission_notifications WHERE referral_commission_id=?',[c['id']])
            if not n:
                if os.getenv('REFERRAL_DELIVERY_OPERATIONS_ENABLED') != 'true':
                    return
                p = await first(tx,'SELECT legacy_commission_max_id FROM telegram_delivery_policy WHERE id=1')
                if c['id'] <= p['legacy_commission_max_id']:
                    return
                n = await first(tx,"INSERT INTO referral_commission_notifications(referral_commission_id,referrer_id,referred_id,reference) VALUES(?,?,?,?) ON CONFLICT(referral_commission_id) DO NOTHING RETURNING id",[c['id'],c['referrer_id'],c['referred_id'],c['reference']])
                if not n:
                    n=await first(tx,'SELECT id FROM referral_commission_notifications WHERE referral_commission_id=?',[c['id']])
            existing=await first(tx,'SELECT id FROM telegram_delivery_operations WHERE notification_id=?',[n['id']])
        if not existing and os.getenv('REFERRAL_DELIVERY_OPERATIONS_ENABLED') != 'true':
            return
        delivery=existing['id'] if existing else await register_commission(db,n['id'],bot.id)
        if delivery:
            await recover_expired(db)
            d=await claim(db,delivery)
            if d:
                await dispatch(db,d,bot,time.monotonic()+30)

async def sweep_commissions(bot, limit=20):
    summary={'processed':0,'sent':0,'failed':0,'skipped':0,'truncated':False,'error':None,'skipped_reason':None}
    if type(limit) is not int or not 1<=limit<=20:
        return {**summary,'error':'invalid_limit'}
    db=DeliveryDB();deadline=time.monotonic()+45
    try:
        async with asyncio.timeout(45):
            async with db.transaction() as tx:
                await schema(tx)
                active=await first(tx,'SELECT enabled,activated_at FROM referral_notification_state WHERE id=1')
                if not active or active['enabled']!=1 or not active['activated_at']:
                    return {**summary,'skipped_reason':'disabled'}
                # Existing operations recover even when new admission is OFF.
                rows=await tx.query("SELECT c.referred_id,c.reference FROM referral_commissions c JOIN referral_commission_notifications n ON n.referral_commission_id=c.id JOIN telegram_delivery_operations d ON d.notification_id=n.id WHERE d.state IN('pending','claimed') ORDER BY d.created_at,d.id LIMIT ?",[limit])
                if os.getenv('REFERRAL_DELIVERY_OPERATIONS_ENABLED')=='true' and len(rows)<limit:
                    fresh=await tx.query("SELECT c.referred_id,c.reference FROM referral_commissions c JOIN telegram_delivery_policy p ON p.id=1 JOIN referral_notification_state s ON s.id=1 WHERE c.source='stars' AND c.id>p.legacy_commission_max_id AND c.id>s.min_commission_id AND NOT EXISTS(SELECT 1 FROM referral_commission_notifications n JOIN telegram_delivery_operations d ON d.notification_id=n.id WHERE n.referral_commission_id=c.id) ORDER BY c.id LIMIT ?",[limit-len(rows)])
                    rows.extend(fresh)
            for row in rows:
                if time.monotonic()+15>=deadline:
                    summary['truncated']=True;break
                summary['processed']+=1
                try:
                    await notify_commission({'commission_applied':True},row['referred_id'],row['reference'],bot)
                except Exception:
                    summary['failed']+=1
            # Counts below are operational observations, never credit evidence.
            async with db.transaction() as tx:
                for row in rows[:summary['processed']]:
                    d=await first(tx,"SELECT d.state FROM telegram_delivery_operations d JOIN referral_commission_notifications n ON n.id=d.notification_id JOIN referral_commissions c ON c.id=n.referral_commission_id WHERE c.referred_id=? AND c.reference=? AND c.source='stars'",[row['referred_id'],row['reference']])
                    if d and d['state']=='sent':summary['sent']+=1
                    else:summary['skipped']+=1
    except Exception:
        summary['error']='delivery_unconfirmed'
    return summary
