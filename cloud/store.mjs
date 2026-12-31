// 正式数据与 30 天缓存分表，清理副本不会删除主数据。DDL 可重复执行。
export const schema=[
 'CREATE TABLE IF NOT EXISTS v2_consent(owner TEXT PRIMARY KEY,admin TEXT,scopes TEXT,expires INTEGER)',
 'CREATE TABLE IF NOT EXISTS v2_access(event TEXT PRIMARY KEY,owner TEXT,actor TEXT,action TEXT,scope TEXT,at INTEGER)',
 'CREATE INDEX IF NOT EXISTS v2_access_user ON v2_access(owner,at)',
 'CREATE TABLE IF NOT EXISTS v2_ai(callid TEXT PRIMARY KEY,owner TEXT,low REAL,high REAL,at INTEGER)',
 'CREATE INDEX IF NOT EXISTS v2_ai_user ON v2_ai(owner,at)',
 'CREATE TABLE IF NOT EXISTS v2_reserved(digest TEXT PRIMARY KEY)',
 'CREATE TABLE IF NOT EXISTS v2_accounts(id TEXT PRIMARY KEY,name TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,verifier TEXT NOT NULL,admin INTEGER NOT NULL DEFAULT 0,registered TEXT NOT NULL,last_login TEXT,changed TEXT)',
 'CREATE TABLE IF NOT EXISTS v2_sessions(digest TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL)',
 'CREATE INDEX IF NOT EXISTS v2_expiry ON v2_sessions(expires)',
 'CREATE TABLE IF NOT EXISTS v2_limits(bucket TEXT PRIMARY KEY,hits INTEGER NOT NULL,until_ms INTEGER NOT NULL)',
 'CREATE TABLE IF NOT EXISTS v2_changes(owner TEXT,at INTEGER)',
 'CREATE TABLE IF NOT EXISTS v2_state(owner TEXT PRIMARY KEY,revision TEXT NOT NULL,payload TEXT NOT NULL,updated TEXT NOT NULL,stats TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS v2_history(owner TEXT,revision TEXT,payload TEXT NOT NULL,saved INTEGER,PRIMARY KEY(owner,revision))',
 'CREATE TABLE IF NOT EXISTS v2_generated(owner TEXT,gid TEXT,word TEXT,senses TEXT,PRIMARY KEY(owner,gid))',
 'CREATE TABLE IF NOT EXISTS v2_reports(id TEXT PRIMARY KEY,owner TEXT,word TEXT,kind TEXT,category TEXT,question TEXT,issue TEXT,created_at TEXT,status TEXT,reply TEXT,handled_at TEXT)',
 "CREATE UNIQUE INDEX IF NOT EXISTS v2_pending ON v2_reports(owner,word,kind,category,question) WHERE status='pending'",
 'CREATE TABLE IF NOT EXISTS shared_entries(entry_id TEXT PRIMARY KEY,word TEXT NOT NULL,content TEXT NOT NULL,created_at TEXT NOT NULL)',
 'CREATE INDEX IF NOT EXISTS v2_words ON shared_entries(word,entry_id)'
];
const initialized=new WeakSet();
export async function ready(db,reserved=''){
  if(initialized.has(db))return;
  const statements=schema.map(s=>db.prepare(s));
  for(const value of reserved.split(',').filter(s=>/^[a-f0-9]{64}$/.test(s)))statements.push(db.prepare('INSERT OR IGNORE INTO v2_reserved VALUES(?)').bind(value));
  await db.batch(statements);
  initialized.add(db);
}
export async function clean(db,now,reserved){
  await ready(db,reserved);
  await db.batch(['DELETE FROM v2_consent WHERE expires<=?','DELETE FROM v2_access WHERE at<?-7776000000','DELETE FROM v2_ai WHERE at<?-2678400000','DELETE FROM v2_sessions WHERE expires<=?','DELETE FROM v2_limits WHERE until_ms<=?',
    'DELETE FROM v2_changes WHERE at<?-2592000000','DELETE FROM v2_history WHERE saved<?-604800000']
    .map(s=>db.prepare(s).bind(now)));
}
export const day=t=>new Date(t+28800000).toISOString().slice(0,10);
export function stats(state){
  const days={},now=Date.now();
  let last=0;
  for(const log of state.logs){
    const t=log.time;
    if(!Number.isFinite(t)||t<0||t>now)continue;
    last=Math.max(t,last);
    if(t<now-31*86400000)continue;
    const row=days[day(t)]??={n:0,again:0};
    row.n++;if(log.rating==='again')row.again++;
  }
  return JSON.stringify({words:state.words.length,events:state.logs.length,last_practice:last?new Date(last).toISOString():null,days});
}
export function activity({stats:raw,...user}){
  const {days,...s}=JSON.parse(raw||'{"days":{}}'),now=Date.now(),week=day(now-6*86400000),month=day(now-29*86400000);
  const result={...user,...s,today:days[day(now)]?.n||0,days7:0,days30:0,events7:0,again7:0};
  for(const [date,v] of Object.entries(days)){
    if(date>=month)result.days30++;
    if(date>=week){result.days7++;result.events7+=v.n;result.again7+=v.again}
  }
  return result;
}
