// Offer lifetime remains one day. Invalid or future timestamps never authorize a purchase.
export const PHOTO_OFFER_SECONDS = 86400
export function photoOfferCurrent(created: unknown, now: number): boolean {
  return typeof created === 'number' && Number.isSafeInteger(created) && created > 0 &&
    Number.isSafeInteger(now) && created <= now && now - created <= PHOTO_OFFER_SECONDS
}
export const EXPIRE_PHOTO_OFFERS_SQL = `UPDATE photo_offers SET state='expired'
 WHERE state='locked' AND typeof(created_at)='integer' AND created_at>0
 AND created_at<=9007199254740991 AND created_at<unixepoch()-86400`

export const PHOTO_REMINDER_MIN_AGE=43200
export const PHOTO_REMINDER_MARGIN=600
export function photoReminderCurrent(created:unknown,now:number):boolean{
 return photoOfferCurrent(created,now)&&now-Number(created)>=PHOTO_REMINDER_MIN_AGE&&Number(created)+PHOTO_OFFER_SECONDS-now>=PHOTO_REMINDER_MARGIN
}
