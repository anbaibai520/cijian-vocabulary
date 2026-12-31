import {people} from './people.mjs';
import {ready,stats,activity,day} from './store.mjs';
import {snapshot,usage} from './bridge.mjs';

const bytes=new TextEncoder();
const hex=buffer=>Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('');
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const hash=async s=>hex(await crypto.subtle.digest('SHA-256',bytes.encode(s)));
const validId=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
class ClientError extends Error {
  constructor(status,message){super(message);this.status=status}
}
function reject(status,message){throw new ClientError(status,message)}
const text=(s,max)=>typeof s==='string'&&s.trim()&&s.length<=max;
async function body(req,max){
  const reader=req.body?.getReader();
  if(!reader||!req.headers.get('Content-Type')?.startsWith('application/json'))reject(400,'请提交 JSON。');
  let total=0,raw='';
  const decoder=new TextDecoder();
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    total+=value.length;
    if(total>max){await reader.cancel();reject(413,'资料过大，本机数据已保留。')}
    raw+=decoder.decode(value,{stream:true});
  }
  try{const data=JSON.parse(raw+decoder.decode());if(data&&typeof data==='object')return data}catch{}
  reject(400,'资料格式无效。');
}
function pack(row){
  if(!text(row?.revision,150)||row.state?.version!==1||!Array.isArray(row.state.words)||!Array.isArray(row.state.logs)||
    row.state.words.some(w=>!text(w?.word,120)||!text(w.id,150))||row.state.logs.some(l=>!l||!Number.isFinite(l.time)))reject(422,'学习资料不完整，已停止覆盖。');
  const state=snapshot(row.state), tombstones=row.tombstones||{};
  if(typeof tombstones!=='object'||Array.isArray(tombstones)||!Object.values(tombstones).every(Number.isFinite))reject(422,'删除标记不完整。');
  const payload=JSON.stringify({state,tombstones});
  if(bytes.encode(payload).length>1850000)reject(413,'备份超过当前云端容量，原有数据已保留。');
  return {payload,summary:stats(state)};
}
async function take(env,ticket,name){
  if(typeof ticket!=='string'||!/^[0-9a-f-]{36}$/.test(ticket))reject(401,'请使用原账号完成验证。');
  const response=await fetch(env.LIBRARY_URL+'/rest/v1/rpc/cijian_move_take',{
    method:'POST',headers:{apikey:env.LIBRARY_PUBLISHABLE,'Content-Type':'application/json'},body:JSON.stringify({ticket}),
    redirect:'manual',signal:AbortSignal.timeout(15000)});
  if(!response.ok)reject(503,'原库暂不可用，请稍后重新登录。');
  const data=await response.json();
  if(data?.name!==name||!text(data.id,64)||!Array.isArray(data.generated)||!Array.isArray(data.reports))reject(403,'无法确认原账号。');
  return data;
}
const generatedFields='meaning pos phonetic definition example exampleTranslation family collocations synonyms morphologyPrompt morphologyAnswer synonymPrompt synonymAnswer transferPrompt transferAnswer'.split(' ');
function sense(item){
  const result=Object.fromEntries(generatedFields.filter(k=>typeof item?.[k]==='string').map(k=>[k,item[k]]));
  if(!Object.keys(result).length||bytes.encode(JSON.stringify(result)).length>120000)reject(400,'词条内容异常。');
  return result;
}
async function route(req,env,reply){
  const url=new URL(req.url),path=url.pathname.slice(3),q=url.searchParams,method=req.method;
  const get=method==='GET',post=method==='POST',db=env.DB,now=Date.now(),iso=new Date(now).toISOString();
  const stmt=(sql,...params)=>params.length?db.prepare(sql).bind(...params):db.prepare(sql);
  await ready(db,env.RESERVED_NAMES);
  const page=[Math.max(1,Math.min(800,Number(q.get('limit'))||40)),Math.max(0,Number(q.get('offset'))||0)];
  if(!page.every(Number.isSafeInteger))reject(400,'分页参数无效。');
  const list=async(sql,...args)=>(await stmt(sql+' LIMIT ? OFFSET ?',...args,...page).all()).results;
  const reserved=async name=>!!await stmt('SELECT 1 FROM v2_reserved WHERE digest=?',await hash('cijian-claim:'+name)).first();
  const makeReport=(owner,r,id=crypto.randomUUID(),time=iso,status='pending',answer=null,handled=null)=>{
    if(!text(r.word,120)||!text(r.kind,40)||!text(r.category,30)||!text(r.question,2500)||typeof (r.issue??'')!=='string'||(r.issue||'').length>400)reject(400,'请检查问题长度。');
    return stmt('INSERT INTO v2_reports VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',id,owner,r.word,r.kind,r.category,r.question,r.issue||'',time,status,answer,handled);
  };
  const personal=(id,g)=>{
    if(!validId(g.generation_id)||!text(g.word,120)||!Array.isArray(g.senses)||!g.senses.length||g.senses.length>4)reject(400,'生成资料无效。');
    return stmt('INSERT OR IGNORE INTO v2_generated VALUES(?,?,?,?)',id,g.generation_id,g.word,JSON.stringify(g.senses.map(sense)));
  };
  const limit=async (key,max)=>{
    const bucket=await hash(key+'|'+Math.floor(now/600000));
    const row=await stmt('INSERT INTO v2_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits',bucket,now+600000).first();
    if(!row||row.hits>max)reject(429,'操作过于频繁，请稍后重试。');
  };
  const ip=req.headers.get('CF-Connecting-IP')||'local';
  const session=async id=>{
    const token='cj2_'+random(),expires=now+30*86400000;
    return {data:{user:{id},access_token:token,expires_at:Math.floor(expires/1000)},save:stmt('INSERT INTO v2_sessions VALUES(?,?,?)',await hash(token),id,expires)};
  };
  if(get&&path==='/status'){
    const r=await stmt('SELECT count(*) n FROM v2_reserved').first();
    return reply({version:2,ready:r.n>0||env.FRESH_INSTALL==='yes'});
  }
  if(post&&['/resolve','/register','/login','/move'].includes(path)){
    const {name,salt,key,ticket}=await body(req,2048);
    if(typeof name!=='string'||!/^[a-z0-9_.-]{3,32}$/.test(name))reject(400,'账号格式不正确。');
    await limit('ip:'+ip,100);
    const found=await stmt('SELECT id,salt FROM v2_accounts WHERE name=?',name).first();
    const legacy=!found&&await reserved(name);
    if(path==='/resolve')return reply({kind:found?'active':legacy?'legacy':'new',salt:found?.salt||random()});
    if(!validId(salt)||!validId(key))reject(400,'登录信息不完整。');
    const verifier=await hash(salt+':'+key);
    if(path==='/login'){
      await limit('login:'+name+':'+ip,12);
      const match=await stmt('SELECT id FROM v2_accounts WHERE name=? AND salt=? AND verifier=?',name,salt,verifier).first();
      if(!match)reject(401,'账号或密码不正确。');
      const grant=await session(match.id);
      await db.batch([stmt('UPDATE v2_accounts SET last_login=? WHERE id=?',iso,match.id),grant.save]);
      return reply(grant.data);
    }
    if(found)reject(409,'该账号已经注册，请直接登录。');
    if(path==='/register'&&legacy)reject(409,'这是旧账号，请选择登录以迁移数据。');
    if(path==='/move'&&!legacy)reject(403,'原账号未登记，请检查用户名。');
    if(env.FRESH_INSTALL!=='yes'&&!await stmt('SELECT 1 FROM v2_reserved LIMIT 1').first())reject(503,'原账号保护尚未就绪。');
    await limit('new:'+ip,10);
    const old=legacy?await take(env,ticket,name):null,id=old?.id||crypto.randomUUID();
    const grant=await session(id);
    // 账号、进度、反馈和生成记录在同一事务内写入。中途失败时不留下空账号。
    const todo=[stmt('INSERT INTO v2_accounts VALUES(?,?,?,?,?,?,?,NULL)',id,name,salt,verifier,old?.admin===true?1:0,old?.registered||iso,iso),grant.save];
    if(old?.backup){
      const {payload,summary}=pack(old.backup);
      todo.push(stmt('INSERT INTO v2_state VALUES(?,?,?,?,?)',id,old.backup.revision,payload,old.backup.updated||iso,summary));
    }
    if(old){
      for(const g of old.generated)todo.push(personal(id,g));
      for(const r of old.reports)todo.push(makeReport(id,r,r.id,r.created_at,r.status,r.reply,r.handled_at));
    }
    await db.batch(todo);
    return reply(grant.data);
  }
  const token=/^Bearer (cj2_[0-9a-f]{64})$/.exec(req.headers.get('Authorization')||'')?.[1];
  if(!token)reject(401,'请先登录。');
  const digest=await hash(token);
  const user=await stmt('SELECT a.id,a.admin FROM v2_sessions s JOIN v2_accounts a ON a.id=s.owner WHERE s.digest=? AND s.expires>?',digest,now).first();
  if(!user)reject(401,'登录已过期，请重新登录。');
  const id=user.id;
  if(path==='/support'||path==='/admin/person')return await people({path,get,post,req,stmt,db,body,reply,id,user,digest});
  if(get&&path==='/auth/v1/user')return reply({id});
  if(post&&path==='/auth/v1/logout'){
    await stmt('DELETE FROM v2_sessions WHERE digest=?',digest).run();return reply({});
  }
  if(method==='PUT'&&path==='/auth/v1/user'){
    const {salt,key}=await body(req,1024);
    if(!validId(salt)||!validId(key))reject(400,'密码格式无效。');
    await db.batch([stmt('UPDATE v2_accounts SET salt=?,verifier=?,changed=? WHERE id=?',salt,await hash(salt+':'+key),iso,id),
      stmt('INSERT INTO v2_changes VALUES(?,?)',id,now),stmt('DELETE FROM v2_consent WHERE owner=?',id),stmt('DELETE FROM v2_sessions WHERE owner=? AND digest<>?',id,digest)]);
    return reply({id});
  }
  if(path==='/rest/v1/learning_states'){
    if(get){
      const brief=q.get('select')==='revision';
      const row=await stmt('SELECT '+(brief?'revision':'revision,payload')+' FROM v2_state WHERE owner=?',id).first();
      return reply(!row?[]:brief?[row]:[{revision:row.revision,...JSON.parse(row.payload)}]);
    }
    if(!post&&method!=='PATCH')reject(405,'请求方法不支持。');
    const row=await body(req,1900000),{payload,summary}=pack(row);
    const prev=q.get('revision');
    if(!post&&(!prev?.startsWith('eq.')||prev.slice(3)===row.revision))reject(400,'缺少原版本。');
    if(post){
      const result=await stmt('INSERT OR IGNORE INTO v2_state VALUES(?,?,?,?,?)',id,row.revision,payload,iso,summary).run();
      if(!result.meta.changes)reject(409,'已存在云端数据。');
    }else{
      const prior=prev.slice(3);
      const [,write]=await db.batch([
        stmt('INSERT OR IGNORE INTO v2_history SELECT owner,revision,payload,? FROM v2_state WHERE owner=? AND revision=?',now,id,prior),
        stmt('UPDATE v2_state SET revision=?,payload=?,updated=?,stats=? WHERE owner=? AND revision=?',row.revision,payload,iso,summary,id,prior)]);
      if(!write.meta.changes)return reply([]);
    }
    return reply([{revision:row.revision}]);
  }
  if(path==='/rest/v1/shared_vocabulary'&&get){
    const ids=q.get('entry_id');
    if(ids){
      const values=ids.slice(4,-1).split(',');
      if(values.length>20||values.some(k=>!validId(k)))reject(400,'无效词条编号。');
      const rows=await list('SELECT * FROM shared_entries WHERE entry_id IN ('+values.map(()=>'?').join(',')+')',...values);
      return reply(rows.map(r=>({...r,content:JSON.parse(r.content)})));
    }
    const prefix=(q.get('word')||'').replace(/^ilike\./,'').replace(/\*$/,'');
    if(!/^[a-zA-Z '-]{0,120}$/.test(prefix))reject(400,'请使用英文搜索。');
    const summary=q.get('select')?.includes('pos:');
    const fields=summary?"word,entry_id,json_extract(content,'$.meaning') meaning,json_extract(content,'$.pos') pos,json_extract(content,'$.definition') definition":'*';
    const rows=await list('SELECT '+fields+' FROM shared_entries WHERE word LIKE ? ORDER BY word,entry_id',prefix+'%');
    return reply(summary?rows:rows.map(r=>({...r,quality:'ai_candidate',content:JSON.parse(r.content)})));
  }
  if(post&&['/rest/v1/generated_vocab_private','/rest/v1/shared_vocabulary'].includes(path)){
    const rows=await body(req,1400000);
    if(!Array.isArray(rows)||!rows.length||rows.length>40)reject(400,'无效批次。');
    await db.batch(rows.map(r=>{
      if(path.endsWith('_private'))return personal(id,r);
      if(!validId(r.entry_id)||!text(r.word,120))reject(400,'词条不完整。');
      return stmt('INSERT OR IGNORE INTO shared_entries VALUES(?,?,?,?)',r.entry_id,r.word,JSON.stringify(sense(r.content)),iso);
    }));
    return reply({});
  }
  if(path==='/rest/v1/cijian_reports'){
    if(post){
      const inserted=await makeReport(id,await body(req,16000)).run();
      if(!inserted.meta.changes)reject(409,'同一问题已提交。');
      return reply({});
    }
    if(get)return reply(await list('SELECT word,kind,category,created_at,status,reply,question,issue FROM v2_reports WHERE owner=? ORDER BY created_at DESC',id));
  }
  if(!user.admin)reject(403,'仅管理员可访问。');
  if(get&&path==='/admin/usage'){
    const data=await usage(db,env,day(now));
    const counts=await stmt('SELECT count(*) accounts,(SELECT count(*) FROM v2_state) backups FROM v2_accounts').first();
    return reply({...data,...counts});
  }
  if(get&&path==='/rest/v1/rpc/cijian_report_list')return reply(await list('SELECT id,word,kind,category,question,issue,created_at,status,reply,handled_at FROM v2_reports ORDER BY created_at DESC,id'));
  if(post&&path==='/rest/v1/rpc/cijian_reply'){
    const {ticket,note,outcome}=await body(req,5000);
    if(!text(note,1000)||!['corrected','explained'].includes(outcome))reject(400,'回复格式无效。');
    return reply(!!(await stmt("UPDATE v2_reports SET status=?,reply=?,handled_at=? WHERE id=? AND status='pending'",outcome,note.trim(),iso,ticket).run()).meta.changes);
  }
  if(get&&path==='/rest/v1/rpc/cijian_account_stats'){
    const rows=await list('SELECT a.name username,a.registered,a.last_login,s.updated last_sync,s.stats,(SELECT expires FROM v2_consent WHERE owner=a.id AND admin=? AND expires>?) consent_until,(SELECT count(*) FROM v2_generated g WHERE g.owner=a.id) generated FROM v2_accounts a LEFT JOIN v2_state s ON a.id=s.owner ORDER BY a.name',id,now);
    return reply(rows.map(activity));
  }
  if(get&&path==='/rest/v1/rpc/cijian_security_stats')return reply(await list('SELECT name username,last_login,changed password_changed_at,(SELECT count(*) FROM v2_changes WHERE owner=a.id AND at>=?) changes_30d FROM v2_accounts a ORDER BY name',now-2592000000));
  reject(404,'未知接口。');
}
export async function independent(req,env,reply){
  try{return await route(req,env,reply)}
  catch(e){return e instanceof ClientError?reply({message:e.message},e.status):reply({message:'云端操作未完成，请稍后重试。'},503)}
}
