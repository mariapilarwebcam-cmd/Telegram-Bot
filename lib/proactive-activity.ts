type ActivityDB={execute:(input:{sql:string;args:[string,number,number]})=>Promise<unknown>}

export function recordProactiveActivity(db:ActivityDB,owner:string,minimumIntervalSeconds=0){
 return db.execute({sql:`UPDATE users
   SET last_active = strftime('%Y-%m-%dT%H:%M:%fZ', unixepoch(), 'unixepoch'),
       proactive_count = 0, last_proactive_at = NULL
   WHERE telegram_id = ? AND (
     ? = 0 OR unixepoch(last_active) IS NULL OR unixepoch(last_active) <= unixepoch() - ?
     OR COALESCE(proactive_count, 0) <> 0 OR last_proactive_at IS NOT NULL
   )`,
  args:[owner,minimumIntervalSeconds,minimumIntervalSeconds]})
}
