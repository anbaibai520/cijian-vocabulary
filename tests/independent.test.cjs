const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const core=require('../core'),cloud=require('../cloud-sync'),client=require('../independent');
const project={url:'https://asobgamffdqworpfhuja.supabase.co',anonKey:'test-public-key-placeholder'};
const endpoint='https://cijian-api.cijian-vocabulary.workers.dev';
const demo=()=>({version:1,words:[core.normalizeWord({word:'retain',meaning:'保留'})],logs:[],plan:{newPerDay:4}});
const hash=s=>createHash('sha256').update(s).digest('hex');
async function fixture(t){
  const worker=(await import('../cloud/worker.mjs')).default;
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(require('node:fs').readFileSync(require.resolve('../cloud/schema.sql'),'utf8'));
  const prepare=(sql,args=[])=>({bind:(...values)=>prepare(sql,values),first:()=>db.prepare(sql).get(...args),
    all:()=>({results:db.prepare(sql).all(...args)}),run:()=>({meta:db.prepare(sql).run(...args)})});
  const DB={prepare,async batch(stmts){db.exec('BEGIN');try{const out=stmts.map(s=>s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
  const env={DB,ALLOWED_ORIGIN:'https://anbaibai520.github.io',LIBRARY_URL:project.url,LIBRARY_PUBLISHABLE:project.anonKey,
    RESERVED_NAMES:hash('cijian-claim:legacy')};
  const calls=[],ticket=crypto.randomUUID(),backup=demo();
  const original={name:'legacy',id:crypto.randomUUID(),admin:true,backup:{revision:'a',state:backup,tombstones:{}},reports:[],generated:[{generation_id:hash('foo'),word:'retain',senses:[{meaning:'保留'}]}]};
  const via=async(url,options)=>{
    if(url.startsWith(project.url)){
      calls.push(url);
      if(url.includes('/auth/v1/token'))return Response.json({access_token:'source-demo'});
      if(url.includes('move_start'))return Response.json(ticket);
      if(url.includes('/logout'))return Response.json({});
      throw Error('unexpected source request');
    }
    assert.ok(url.startsWith(endpoint+'/v2/'));
    assert.ok(!JSON.stringify(options).includes('source-demo'));
    assert.ok(!JSON.stringify(options).includes('test-password'));
    return worker.fetch(new Request(url,{...options,headers:{...options.headers,Origin:env.ALLOWED_ORIGIN}}),env);
  };
  t.mock.method(global,'fetch',async(url,init)=>{
    calls.push(url);assert.equal(url,project.url+'/rest/v1/rpc/cijian_move_take');
    assert.equal(JSON.parse(init.body).ticket,ticket);
    return Response.json(original);
  });
  const make=()=>{
    const memory=new Map(),store={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
    const sync=cloud(core,store,via,project,endpoint,client).create({});
    const send=(path,options={})=>client(via,project)(path,options,JSON.parse(memory.get('wordspace-supabase-session-v1')||'null')?.access_token);
    return {sync,send,memory};
  };
  return {original,make,db,calls,worker,env};
}
test('新账号完全脱离旧库，双设备读写、冲突、越权和改密登出',async t=>{
  const {make,db,calls}=await fixture(t);
  const a=make(),b=make(),other=make();
  await a.sync.signUp('alice','test-password');
  await a.sync.uploadLocal(demo());
  await b.sync.signIn('alice','test-password');
  assert.equal((await b.sync.downloadRemote()).words[0].word,'retain');
  await b.sync.uploadLocal(demo());
  assert.equal(db.prepare('select count(*) n from v2_history').get().n,1);
  const stale=await a.send('/rest/v1/learning_states?revision=eq.old',{method:'PATCH',body:JSON.stringify({state:demo(),revision:'bad'})});
  assert.deepEqual(await stale.json(),[]);
  await other.sync.signUp('other','test-password');
  assert.deepEqual(await (await other.send('/rest/v1/learning_states?user_id=eq.alice')).json(),[]);
  assert.equal((await other.send('/admin/usage')).status,403);
  await a.sync.changePassword('changed');
  await assert.rejects(b.sync.downloadRemote());
  await assert.rejects(make().sync.signIn('alice','test-password'));
  await make().sync.signIn('alice','changed');
  assert.deepEqual(calls,[]);
  assert.ok(!JSON.stringify(db.prepare('select * from v2_accounts').all()).includes('test-password'));
});
test('保留名不可抢注，原库验证一次，后续登录、共享词条和管理员回复仅使用 D1',async t=>{
  const {make,db,calls}=await fixture(t);
  const a=make(),b=make();
  await assert.rejects(a.sync.signUp('legacy','test-password'));
  await a.sync.signIn('legacy','test-password');
  assert.equal((await a.sync.downloadRemote()).words[0].word,'retain');
  assert.equal(db.prepare('select count(*) n from v2_generated').get().n,1);
  assert.equal(calls.length,4);calls.length=0;
  await b.sync.signIn('legacy','test-password');
  assert.equal((await (await b.send('/admin/usage')).json()).accounts,1);
  const user=make();await user.sync.signUp('testuser','test-password');
  const report={word:'test',kind:'meaning',category:'含义',question:'test',issue:'demo'};
  await user.sync.submitReport(report);
  await assert.rejects(user.sync.submitReport(report));
  assert.equal((await user.send('/rest/v1/rpc/cijian_report_list')).status,403);
  const [r]=await (await b.send('/rest/v1/rpc/cijian_report_list')).json();
  assert.equal(await (await b.send('/rest/v1/rpc/cijian_reply',{method:'POST',body:JSON.stringify({ticket:r.id,note:'replied',outcome:'corrected'})})).json(),true);
  assert.equal((await user.sync.myReports())[0].reply,'replied');
  assert.deepEqual(await b.sync.myReports(),[]);
  const response=await user.send('/rest/v1/shared_vocabulary',{method:'POST',body:JSON.stringify([{entry_id:hash('sense'),word:'retain',content:{meaning:'保留',personal:'private'}}])});
  assert.equal(response.status,200);
  const [entry]=await b.sync.searchVocabulary('reta');
  assert.deepEqual(entry.content,{meaning:'保留'});
  assert.deepEqual(calls,[]);
});
test('导入事务失败保留原库，无空账号，不自动改成注册',async t=>{
  const {make,db,original}=await fixture(t);
  const a=make(); original.backup.state.words[0].word='';
  await assert.rejects(a.sync.signIn('legacy','test-password'));
  assert.equal(db.prepare('select count(*) n from v2_accounts').get().n,0);
  assert.equal(db.prepare('select count(*) n from v2_sessions').get().n,0);
});
