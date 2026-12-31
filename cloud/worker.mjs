// D1 试用服务。部署者通过 D1 控制台发放权限，客户端没有管理接口。
import {independent} from './independent.mjs';
import {clean,ready} from './store.mjs';
import {bridge,cleanSnapshots} from './bridge.mjs';
import {library} from './library.mjs';
import proxy from '../ai-proxy.cjs';
import kit from '../content-kit.js';

const utf8 = new TextEncoder();
const hash = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
const dayOf = now => new Date(now + 8*3600000).toISOString().slice(0,10);

async function readInput(req) {
  if (!req.headers.get('Content-Type')?.startsWith('application/json') || !req.body) throw Error();
  const reader=req.body.getReader(),decoder=new TextDecoder();
  let size=0,raw='';
  while(true){
    const {value,done}=await reader.read();
    if(done) break;
    size+=value.length;
    if(size>16384){await reader.cancel();throw Error();}
    raw+=decoder.decode(value,{stream:true});
  }
  const body=JSON.parse(raw+decoder.decode());
  if(!/^[A-Za-z][A-Za-z ’'.,-]{0,119}$/.test(body.word)||typeof body.verify!=='boolean')throw Error();
  const input=kit.request(body.word,body.meaning,body.context);
  return {...input,verify:body.verify};
}

async function handle(req,env){
  const origin=req.headers.get('Origin');
  const headers={'Cache-Control':'no-store','Vary':'Origin'};
  const reply=(data,status=200)=>Response.json(data,{status,headers});
  const path=new URL(req.url).pathname;
  // 浏览器只允许本机监控读取管理统计，仍须校验管理员临时凭证。
  if(path.startsWith('/v2/')){
    const monitor=origin==='http://127.0.0.1:18761';
    if(origin&&!monitor&&origin!==env.ALLOWED_ORIGIN)return reply({message:'来源未授权'},403);
    if(origin)headers['Access-Control-Allow-Origin']=origin;
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,
      'Access-Control-Allow-Methods':'GET, POST, PATCH, PUT, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type, Prefer, apikey'}});
    return independent(req,{DB:env.DB,LIBRARY_URL:env.LIBRARY_URL,LIBRARY_PUBLISHABLE:env.LIBRARY_PUBLISHABLE,
      DEEPSEEK_KEY:env.DEEPSEEK_KEY,RESERVED_NAMES:env.RESERVED_NAMES,FRESH_INSTALL:env.FRESH_INSTALL},reply);
  }
  const allowedOrigin=path==='/admin/usage'?'http://127.0.0.1:18761':env.ALLOWED_ORIGIN;
  if(origin&&origin!==allowedOrigin)return reply({error:'来源未授权'},403);
  if(origin)headers['Access-Control-Allow-Origin']=origin;
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,
    'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Cijian-Session'}});
  if((path==='/snapshot'&&req.method==='GET')||(path==='/snapshot/refresh'&&req.method==='POST')||(path==='/admin/usage'&&req.method==='GET')){
    const config={DB:env.DB,LIBRARY_URL:env.LIBRARY_URL,LIBRARY_PUBLISHABLE:env.LIBRARY_PUBLISHABLE,DEEPSEEK_KEY:env.DEEPSEEK_KEY};
    return bridge(req,config,reply,path==='/admin/usage'?'usage':'snapshot',dayOf(Date.now()));
  }
  if(path==='/library'&&req.method==='GET')return library(req,{DB:env.DB,LIBRARY_URL:env.LIBRARY_URL,LIBRARY_PUBLISHABLE:env.LIBRARY_PUBLISHABLE},reply);
  if(path==='/health'&&req.method==='GET'){
    const p=await env.DB.prepare('SELECT enabled FROM policy WHERE id=1').first();
    return reply({bridge:1,ready:!!p,aiEnabled:!!(p?.enabled&&env.DEEPSEEK_KEY)});
  }
  if(!(path==='/usage'&&req.method==='GET'||path==='/generate'&&req.method==='POST'))return reply({error:'无此接口'},404);
  const code=/^Bearer (cj_[a-f0-9]{64})$/.exec(req.headers.get('Authorization')||'')?.[1];
  if(!code)return reply({error:'请先填写试用码'},401);
  let viewer=null;
  const auth=req.headers.get('X-Cijian-Session');
  if(auth&&path==='/generate'){
    if(!/^cj2_[a-f0-9]{64}$/.test(auth))return reply({error:'请重新登录'},401);
    await ready(env.DB,env.RESERVED_NAMES);
    viewer=await env.DB.prepare('SELECT owner FROM v2_sessions WHERE digest=? AND expires>?').bind(await hash(auth),Date.now()).first();
    if(!viewer)return reply({error:'登录已过期，请重新登录'},401);
  }
  const seat=await hash(code),now=Date.now(),day=dayOf(now);
  const stmt=(sql,...args)=>env.DB.prepare(sql).bind(...args);
  const account=await stmt(`SELECT s.daily_calls AS allowance,p.enabled,p.features,
    (SELECT count(*) FROM calls WHERE day=? AND seat=s.id) AS used
    FROM seats s CROSS JOIN policy p WHERE s.id=? AND s.enabled=1 AND p.id=1`,day,seat).first();
  if(!account)return reply({error:'试用码无效或已停用'},403);
  const enabled=!!(account.enabled&&env.DEEPSEEK_KEY);
  if(path==='/usage')return reply({enabled,day,limit:account.allowance,used:account.used});
  if(!enabled)return reply({error:'管理员尚未开启平台 AI'},503);

  let input;
  try{input=await readInput(req);}catch{return reply({error:'词条或语境格式无效'},400);}
  const feature=!input.verify?'generate':kit.isSynonymMatch(input)?'synonyms':kit.isQuestionAudit(input)?'audit':kit.isExplanation(input)?'explain':'verify';
  if(!account.features.split(',').includes(feature))return reply({error:'此功能暂未开放'},403);
  // 仅无上下文的单个英文单词跨账号复用。自定义中文义、例句与反馈永远按席位隔离。
  const shared=!input.verify&&!input.meaning&&!input.context&&/^[a-zA-Z]{1,40}$/.test(input.word);
  const key=await hash(JSON.stringify(['flash-v1',shared?'public':seat,input]));
  const id=crypto.randomUUID();
  // 预留输入字节数、消息包装余量及最多 5000 个输出 token。收到用量后按实际值结算。
  const prompt=input.verify?kit.responseSystem(input):kit.system;
  const reserve=utf8.encode(prompt+JSON.stringify(input)).length+512+5000;
  // 条件写入防止并发请求超额。并发同题只有首个请求可以占有该缓存行。
  const [lock,cached,charge]=await env.DB.batch([
    stmt(`INSERT INTO results(id,owner,value,expires) VALUES(?,?,NULL,?)
          ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,value=NULL,expires=excluded.expires
          WHERE results.expires<=?`,key,id,now+120000,now),
    stmt('SELECT value FROM results WHERE id=?',key),
    stmt(`INSERT INTO calls(id,day,seat,feature,started,state,reserved)
          SELECT ?,?,?,?,?,'pending',? FROM seats s CROSS JOIN policy p
          WHERE s.id=? AND s.enabled=1 AND p.enabled=1
          AND EXISTS(SELECT 1 FROM results WHERE id=? AND owner=?)
          AND (SELECT count(*) FROM calls WHERE day=?)<p.daily_calls
          AND (SELECT coalesce(sum(coalesce(input_tokens+output_tokens,reserved)),0) FROM calls WHERE day=?)+?<=p.daily_tokens
          AND (SELECT count(*) FROM calls WHERE day=? AND seat=s.id)<s.daily_calls`,
          id,day,seat,feature,now,reserve,seat,key,id,day,day,reserve,day)
  ]);
  if(!lock.meta.changes){
    const value=cached.results[0]?.value;
    return value?reply({...JSON.parse(value),cacheHit:true}):reply({error:'该词正在生成，请稍后再试'},409);
  }
  const unlock=stmt('DELETE FROM results WHERE id=? AND owner=?',key,id);
  if(!charge.meta.changes){
    await unlock.run();
    return reply({error:'今日个人或平台额度已用完'},429);
  }
  let tokens=null;
  const record=state=>stmt('UPDATE calls SET state=?,input_tokens=?,output_tokens=? WHERE id=?',
      state,tokens?.prompt_tokens??null,tokens?.completion_tokens??null,id);
  // DeepSeek Flash 百万 Token 价。按命中量估计空闲至高峰范围，不计无法取得用量的请求。
  const attribution=()=>{
    if(!viewer)return [];
    const input=tokens?.prompt_tokens||0,out=tokens?.completion_tokens||0;
    const hit=Math.min(input,tokens?.prompt_cache_hit_tokens??input);
    const low=(hit*.02+(input-hit)+4*out)/1000000;
    const high=((tokens?.prompt_cache_hit_tokens==null?input:hit*.02+input-hit)+4*out)*2/1000000;
    return [stmt('INSERT INTO v2_ai VALUES(?,?,?,?,?)',id,viewer.owner,low,high,now)];
  };
  let output;
  try{
    output=await proxy.generate(input,{key:env.DEEPSEEK_KEY,model:'deepseek-flash',onUsage:usage=>{tokens=usage;}});
  }catch{
    await env.DB.batch([record('failed'),...attribution(),unlock]);
    return reply({error:'生成失败或格式未通过检查，本次已计入请求上限'},502);
  }
  await env.DB.batch([record('ok'),...attribution(),stmt('UPDATE results SET value=?,expires=? WHERE id=? AND owner=?',
    JSON.stringify(output),feature==='synonyms'?now:now+(shared?30:1)*86400000,key,id)]);
  return reply({...output,cacheHit:false});
}

export default {
  async fetch(req,env){
    try{return await handle(req,env);}catch{return Response.json({error:'平台服务暂不可用'},{status:503,headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':env.ALLOWED_ORIGIN}});}
  },
  async scheduled(event,env){
    const now=Date.now();
    await cleanSnapshots(env.DB,now);
    await clean(env.DB,now,env.RESERVED_NAMES);
    await env.DB.batch([env.DB.prepare('DELETE FROM results WHERE expires<=?').bind(now),
      env.DB.prepare('DELETE FROM calls WHERE started<?').bind(now-31*86400000)]);
  }
};
