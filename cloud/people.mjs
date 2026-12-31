// 诊断只接受当前会话。授权绑定到一个管理员，读取每页都重新校验并记录。
import {day} from './store.mjs';
const scopes=['words','notes','answers'];
const duration=15*60000;
const validName=s=>typeof s==='string'&&/^[a-z0-9_.-]{3,32}$/.test(s);
const types=['meaning','spelling','pos','context','morphology','transfer','usage','synonym'];
const ratings=['again','hard','good','easy'];
const decode=r=>r?{admin:r.admin,expires:r.expires,scopes:r.scopes.split(',')}:null;

function summarize(state,now){
  const week=Array.from({length:7},(_,i)=>({date:day(now-(6-i)*86400000),total:0,again:0,scored:0,correct:0}));
  const grouped=new Map(),words=state.words;
  for(const l of state.logs){
    if(!types.includes(l.type)||!ratings.includes(l.rating)||l.time>now||l.time<now-7*86400000)continue;
    const slot=week.find(d=>d.date===day(l.time));if(!slot)continue;
    if(!grouped.has(l.type))grouped.set(l.type,{type:l.type,total:0,again:0,scored:0,correct:0});
    for(const s of [slot,grouped.get(l.type)]){
      s.total++;if(l.rating==='again')s.again++;
      if(typeof l.correct==='boolean'){s.scored++;if(l.correct)s.correct++}
    }
  }
  const active=words.filter(w=>!w.draft&&Number.isFinite(w.introducedAt));
  return {week,byType:[...grouped.values()],newPerDay:Number.isInteger(state.plan?.newPerDay)?state.plan.newPerDay:null,
    words:words.length,started:active.length,meaningPassed:active.filter(w=>w.review?.meaning?.passes===2).length,
    drafts:words.filter(w=>w.draft).length};
}
function project(state,scope,offset){
  const words=state.words;
  const plain=v=>typeof v==='string'?v:'';
  if(scope==='answers'){
    const index=new Map(words.map(w=>[w.id,plain(w.word)]));
    const logs=state.logs.slice().sort((a,b)=>b.time-a.time);
    return {total:logs.length,rows:logs.slice(offset,offset+15).map(l=>({word:index.get(l.wordId)||'',type:types.includes(l.type)?l.type:'',
      time:l.time,answer:plain(l.answer),rating:ratings.includes(l.rating)?l.rating:'',correct:typeof l.correct==='boolean'?l.correct:null}))};
  }
  const notes=scope==='notes',selected=notes?words.filter(w=>plain(w.personal).trim()):words;
  return {total:selected.length,rows:selected.slice(offset,offset+15).map(w=>notes?
    {word:plain(w.word),note:plain(w.personal)}:{word:plain(w.word),pos:plain(w.pos),meaning:plain(w.meaning)})};
}

export async function people({path,get,post,req,stmt,db,body,reply,id,user,digest}){
  const now=Date.now(),fail=(message,status=400)=>reply({message},status);
  const log=async owner=>(await stmt(`SELECT a.name actor,e.action,e.scope,e.at FROM v2_access e
    JOIN v2_accounts a ON a.id=e.actor WHERE e.owner=? ORDER BY e.rowid DESC LIMIT 50`,owner).all()).results;
  const grant=async owner=>decode(await stmt(`SELECT a.name admin,g.expires,g.scopes FROM v2_consent g JOIN v2_accounts a
    ON a.id=g.admin WHERE g.owner=? AND g.expires>? AND a.admin=1 AND (?=1 OR g.admin=?)`,owner,Date.now(),path==='/support'?1:0,id).first());
  if(path==='/support'&&(get||post)){
    if(post){
      const input=await body(req,1024);
      if(input.action==='revoke'){
        await db.batch([stmt('DELETE FROM v2_consent WHERE owner=?',id),
          stmt("INSERT INTO v2_access VALUES(?,?,?,'revoke','',?)",crypto.randomUUID(),id,id,now)]);
      }else if(input.action==='grant'){
        const list=input.scopes;
        if(!validName(input.admin)||!Array.isArray(list)||!list.length||list.length>3||list.some(s=>!scopes.includes(s)))return fail('请明确选择授权范围。');
        const selected=Array.from(new Set(list)).join(',');
        const admin=await stmt('SELECT id FROM v2_accounts WHERE name=? AND admin=1',input.admin).first();
        if(!admin)return fail('指定的管理员未就绪。');
        await db.batch([stmt('INSERT OR REPLACE INTO v2_consent VALUES(?,?,?,?)',id,admin.id,selected,now+duration),
          stmt("INSERT INTO v2_access VALUES(?,?,?,'grant',?,?)",crypto.randomUUID(),id,id,selected,now)]);
      }else return fail('无效操作。');
    }
    return reply({now:Date.now(),grant:await grant(id),events:await log(id)});
  }
  if(!user.admin)return fail('仅管理员可访问。',403);
  if(!post||path!=='/admin/person')return fail('未知操作。',404);
  const {name,scope='summary',offset=0}=await body(req,1024);
  if(!validName(name)||!Number.isSafeInteger(offset)||offset<0||offset>100000)return fail('请检查账号和页码。');
  const target=await stmt('SELECT id FROM v2_accounts WHERE name=?',name).first();
  if(!target)return fail('没有找到该账号。',404);
  const owner=target.id;
  if(scope==='check')return reply({grant:await grant(owner),now:Date.now()});
  if(scope!=='summary'&&!scopes.includes(scope))return fail('未知授权范围。');
  const event=crypto.randomUUID(),at=Date.now();
  // 审计与读取同一事务。即使上一页已通过授权，撤销后也不会读取下一页。
  const [audit,records]=await db.batch([
    stmt(`INSERT INTO v2_access SELECT ?,?,a.id,'view',?,? FROM v2_accounts a JOIN v2_sessions s ON s.owner=a.id
      WHERE s.digest=? AND s.expires>? AND a.admin=1 AND a.id=?
      AND (?='summary' OR EXISTS(SELECT 1 FROM v2_consent WHERE owner=? AND admin=a.id AND expires>?
      AND instr(','||scopes||',',','||?||',')>0))`,event,owner,scope,at,digest,at,id,scope,owner,at,scope),
    stmt('SELECT payload FROM v2_state WHERE owner=? AND EXISTS(SELECT 1 FROM v2_access WHERE event=?)',owner,event)]);
  if(!audit.meta.changes)return fail('未获授权或授权已失效。',403);
  const state=records.results[0]?JSON.parse(records.results[0].payload).state:null;
  const permission=await grant(owner);
  if(scope!=='summary'){
    if(!permission?.scopes.includes(scope)||permission.expires<=Date.now())return fail('授权已失效。',403);
    return reply({grant:permission,now:Date.now(),...project(state||{words:[],logs:[]},scope,offset)});
  }
  const ai=await stmt(`SELECT count(*) calls,count(c.input_tokens+c.output_tokens) measured,
    coalesce(sum(c.input_tokens+c.output_tokens),0) tokens,coalesce(sum(m.low),0) low,coalesce(sum(m.high),0) high
    FROM v2_ai m JOIN calls c ON c.id=m.callid WHERE m.owner=? AND c.day>=?`,owner,day(now-6*86400000)).first();
  return reply({grant:permission,now:Date.now(),learning:state?summarize(state,now):null,ai,events:await log(owner)});
}
