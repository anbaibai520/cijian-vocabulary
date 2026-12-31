// 登录仍由 Supabase 完成。Worker 只接受短时凭证，禁止由客户端指定目标用户。
// 同步副本只复制既有学习结构，不在服务器上重新排课或重建词条 ID。
const wordFields=new Set('word meaning phonetic pos definition example exampleTranslation personal family collocations synonyms source tags morphologyPrompt morphologyAnswer synonymPrompt synonymAnswer transferPrompt transferAnswer collection synonymExplanation synonymExplanationKey id createdAt updatedAt introducedAt draft'.split(' '));
const logFields=new Set('wordId type rating time elapsed answer usedHint correct'.split(' '));
function pick(value,fields){
  return Object.fromEntries(Object.entries(value).filter(([k,v])=>fields.has(k)&&(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number')));
}
export function snapshot(data){
  if(data?.version!==1||!Array.isArray(data.words)||!Array.isArray(data.logs))throw Error();
  const words=data.words.map(w=>{
    const review={};
    for(const k of ['meaning','spelling','pos','context','usage','morphology','synonym','transfer']){
      if(w.review?.[k])review[k]=pick(w.review[k],new Set(['stage','due','attempts','successes','passes']));
    }
    if(Array.isArray(w.review?.meaning?.options))review.meaning.options=w.review.meaning.options.filter(v=>typeof v==='string').slice(0,4);
    const references=(w.references||[]).map(r=>pick(r,new Set(['label','url','license'])));
    return {...pick(w,wordFields),review,references};
  });
  return {version:1,words,logs:data.logs.map(r=>pick(r,logFields)),plan:pick(data.plan||{},new Set(['newPerDay','reviewCompletedAt']))};
}
const ddl='CREATE TABLE IF NOT EXISTS personal_snapshots(owner TEXT PRIMARY KEY,revision TEXT NOT NULL,payload TEXT NOT NULL,stored_at INTEGER NOT NULL)';
export async function bridge(req,env,reply,purpose,day){
  const token=/^Bearer ([a-f0-9-]{36})$/.exec(req.headers.get('Authorization')||'')?.[1];
  if(!token)return reply({error:'需要本次操作的临时凭证'},401);
  const read=async full_data=>{
    const response=await fetch(env.LIBRARY_URL+'/rest/v1/rpc/cijian_bridge_read',{
      method:'POST',redirect:'manual',headers:{apikey:env.LIBRARY_PUBLISHABLE,'Content-Type':'application/json'},
      body:JSON.stringify({t:token,p:purpose,full_data}),signal:AbortSignal.timeout(8000)
    });
    if([401,403].includes(response.status))return null;
    if(!response.ok)throw Error();
    return response.json();
  };
  const allowed=await read(false);
  if(!allowed)return reply({error:'授权失效或没有可用数据'},403);
  const db=env.DB;
  if(purpose==='usage'){
    if(allowed.usage!==true)return reply({error:'需要管理员权限'},403);
    return reply(await usage(db,env,day));
  }
  const {owner,revision}=allowed;
  if(typeof owner!=='string'||!owner||typeof revision!=='string'||!revision)return reply({error:'无权读取'},403);
  await db.prepare(ddl).run();
  const syncOnly=new URL(req.url).pathname==='/snapshot/refresh';
  const local=await db.prepare('SELECT '+(syncOnly?'revision':'payload')+' FROM personal_snapshots WHERE owner=? AND revision=?').bind(owner,revision).first();
  if(local)return reply({revision,source:'d1',...(syncOnly?{}:JSON.parse(local.payload))});
  const row=await read(true);
  if(row?.owner!==owner||row.revision!==revision)return reply({error:'版本已变化，请重新同步'},409);
  // 只复制学习备份的已知字段。没有用户名、密码、会话、试用码或密钥列。
  const state=snapshot(row.state);
  if(state.logs.length!==row.state.logs.length)return reply({error:'需要原库校验记录'},409);
  const tombstones=Object.fromEntries(Object.entries(row.tombstones||{}).filter(([,time])=>Number.isFinite(time)));
  const payload=JSON.stringify({state,tombstones});
  if(new TextEncoder().encode(payload).byteLength>1750000)return reply({error:'超出单行副本限制，继续使用原库'},413);
  await db.prepare(`INSERT INTO personal_snapshots(owner,revision,payload,stored_at) VALUES(?,?,?,?)
    ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision,payload=excluded.payload,stored_at=excluded.stored_at`)
    .bind(owner,revision,payload,Date.now()).run();
  return reply({revision,source:'supabase',...(syncOnly?{}:{state,tombstones})});
}
export async function cleanSnapshots(db,now){
  await db.prepare(ddl).run();
  await db.prepare('DELETE FROM personal_snapshots WHERE stored_at<?').bind(now-30*86400000).run();
}

export async function usage(db,env,day){
    const policy=await db.prepare('SELECT enabled,daily_calls,daily_tokens,features FROM policy WHERE id=1').first();
    const totals=await db.prepare(`SELECT count(*) attempts,coalesce(sum(state='ok'),0) completed,
      coalesce(sum(state='failed'),0) failed,coalesce(sum(state='pending'),0) pending,
      coalesce(sum(coalesce(input_tokens+output_tokens,reserved)),0) tokens FROM calls WHERE day=?`).bind(day).first();
    const seats=await db.prepare(`SELECT s.label,s.enabled,s.daily_calls,count(c.id) used FROM seats s
      LEFT JOIN calls c ON s.id=c.seat AND c.day=? GROUP BY s.id ORDER BY s.label`).bind(day).all();
    await db.prepare(ddl).run();
    const replicas=await db.prepare('SELECT count(*) n FROM personal_snapshots').first();
    return {day,policy,keyConfigured:!!env.DEEPSEEK_KEY,totals,seats:seats.results,replicas:replicas.n};
}
