// 共享库迁移第一阶段。只接受共享库短时只读票据，不接收账号会话。
const fields='meaning pos phonetic definition example exampleTranslation family collocations synonyms morphologyPrompt morphologyAnswer synonymPrompt synonymAnswer transferPrompt transferAnswer'.split(' ');
const ddl='CREATE TABLE IF NOT EXISTS shared_entries (entry_id TEXT PRIMARY KEY, word TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL)';
export async function library(req,env,reply){
  const ticket=/^Bearer ([a-f0-9-]{36})$/.exec(req.headers.get('Authorization')||'')?.[1];
  if(!ticket)return reply({error:'需要共享库只读凭证'},401);
  const url=new URL(req.url),prefix=url.searchParams.get('prefix')||'',start_at=Number(url.searchParams.get('offset')||0);
  if(!/^[a-zA-Z '-]{0,120}$/.test(prefix)||!Number.isInteger(start_at)||start_at<0||start_at>1000000)return reply({error:'参数无效'},400);
  const read=async with_content=>{
    const response=await fetch(env.LIBRARY_URL+'/rest/v1/rpc/cijian_library_read',{
      method:'POST',redirect:'manual',headers:{apikey:env.LIBRARY_PUBLISHABLE,'Content-Type':'application/json'},
      body:JSON.stringify({ticket,prefix,start_at,with_content}),signal:AbortSignal.timeout(8000)
    });
    if(!response.ok)return null;
    const rows=await response.json();
    if(!Array.isArray(rows)||rows.length>41||rows.some(r=>!/^([0-9a-f]{64})$/.test(r.entry_id)||typeof r.word!=='string'))throw Error();
    return rows;
  };
  // 每次读取依据源库校验可见范围和顺序，防止删除过的记录被旧副本继续返回。
  const manifest=await read(false);
  if(!manifest)return reply({error:'共享库凭证无效或来源不可用'},403);
  await env.DB.prepare(ddl).run();
  if(!manifest.length)return reply({rows:[],copied:0,source:'d1'});
  const ids=manifest.map(r=>r.entry_id);
  const result=await env.DB.prepare('SELECT entry_id,word,content,created_at FROM shared_entries WHERE entry_id IN ('+ids.map(()=>'?').join(',')+')').bind(...ids).all();
  const cached=new Map(result.results.map(r=>[r.entry_id,r]));
  if(manifest.every(r=>cached.get(r.entry_id)?.created_at===r.created_at&&cached.get(r.entry_id)?.word===r.word)){
    return reply({rows:ids.map(id=>{const row=cached.get(id);return {...row,quality:'ai_candidate',content:JSON.parse(row.content)}}),copied:0,source:'d1'});
  }
  const source=await read(true);
  if(!source)return reply({error:'共享词库暂不可用'},503);
  const rows=source.map(r=>({entry_id:r.entry_id,word:r.word,quality:'ai_candidate',created_at:r.created_at,
    content:Object.fromEntries(fields.filter(k=>typeof r.content?.[k]==='string').map(k=>[k,r.content[k]]))}));
  const pending=rows.filter(r=>cached.get(r.entry_id)?.created_at!==r.created_at||cached.get(r.entry_id)?.word!==r.word);
  if(pending.length)await env.DB.batch(pending.map(r=>env.DB.prepare(
    'INSERT INTO shared_entries(entry_id,word,content,created_at) VALUES(?,?,?,?) ON CONFLICT(entry_id) DO UPDATE SET word=excluded.word,content=excluded.content,created_at=excluded.created_at'
  ).bind(r.entry_id,r.word,JSON.stringify(r.content),r.created_at)));
  return reply({rows,copied:pending.length,source:'supabase'});
}
