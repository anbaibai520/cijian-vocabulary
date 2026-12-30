const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const origin='https://anbaibai520.github.io';
const a='cj_'+'a'.repeat(64),b='cj_'+'b'.repeat(64);
const digest=value=>createHash('sha256').update(value).digest('hex');
async function setup(t){
  const worker=(await import('../cloud/worker.mjs')).default;
  const db=new DatabaseSync(':memory:');
  db.exec(read('cloud/schema.sql'));
  for(const code of [a,b])db.prepare('INSERT INTO seats(id,label) VALUES(?,?)').run(digest(code),code[3]);
  const prepare=(sql,args=[])=>({
    bind:(...values)=>prepare(sql,values),
    first:()=>db.prepare(sql).get(...args),
    all:()=>({results:db.prepare(sql).all(...args)}),
    run:()=>/^SELECT/.test(sql)?{results:db.prepare(sql).all(...args),meta:{changes:0}}:{meta:db.prepare(sql).run(...args)}
  });
  const DB={prepare,async batch(statements){
    db.exec('BEGIN');
    try{const values=statements.map(s=>s.run());db.exec('COMMIT');return values;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }};
  const env={DB,DEEPSEEK_KEY:'mock-key',ALLOWED_ORIGIN:origin};
  const calls=[];
  const mock=t.mock.method(global,'fetch',async (url,opts)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    assert.equal(opts.headers.Authorization,'Bearer mock-key');
    const body=JSON.parse(opts.body),{word}=JSON.parse(body.messages[1].content);
    calls.push(word);
    const content=JSON.stringify({word,senses:[{meaning:'保留',pos:'verb',definition:'Keep.'}]});
    return Response.json({choices:[{finish_reason:'stop',message:{content}}],usage:{prompt_tokens:10,completion_tokens:30}});
  });
  t.after(()=>db.close());
  const send=(route,code,body,from=origin)=>worker.fetch(new Request('https://example.test'+route,{
    method:body?'POST':'GET',headers:{Origin:from,Authorization:'Bearer '+code,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined
  }),env);
  const ask=(code=a,word='retain',context='')=>send('/generate',code,{word,context,verify:false});
  const enable=()=>db.exec('UPDATE policy SET enabled=1');
  return {db,worker,env,send,ask,enable,calls,mock};
}
test('试用权限、开关和输入校验在调用模型前生效',async t=>{
  const {send,ask,enable,calls,env,db}=await setup(t);
  assert.deepEqual(await (await send('/health')).json(),{bridge:1,ready:true,aiEnabled:false});
  assert.equal((await send('/usage','')).status,401);
  assert.equal((await send('/usage',a,undefined,'https://example.org')).status,403);
  assert.equal((await ask('cj_'+'9'.repeat(64))).status,403);
  assert.equal((await ask()).status,503);
  enable();
  assert.equal((await ask(a,'123')).status,400);
  assert.equal((await ask(a,'test','x'.repeat(17000))).status,400);
  db.exec("UPDATE policy SET features='audit'");
  assert.equal((await ask()).status,403);
  delete env.DEEPSEEK_KEY;
  assert.equal((await ask()).status,503);
  assert.equal(calls.length,0);
});
test('并发同词只收费一次，个人语境隔离，缓存不占个人额度',async t=>{
  const {ask,enable,send,calls,db,env,worker}=await setup(t);enable();
  const pair=await Promise.all([ask(),ask()]);
  assert.ok(pair.every(r=>[200,409].includes(r.status)));
  assert.equal(calls.length,1);
  const shared=await (await ask(b)).json();
  assert.equal(shared.cacheHit,true);
  assert.equal(shared.result.word,'retain');
  assert.equal((await (await send('/usage',b)).json()).used,0);
  assert.equal((await ask(a,'retain','my note')).status,200);
  assert.equal((await ask(b,'retain','my note')).status,200);
  assert.equal(calls.length,3);
  assert.equal(db.prepare('SELECT sum(output_tokens) n FROM daily_usage').get().n,90);
  db.exec('UPDATE results SET expires=0');
  await worker.scheduled({},env);
  assert.equal(db.prepare('SELECT count(*) n FROM results').get().n,0);
});
test('并发个人与平台限额以及失败重试保护',async t=>{
  const {ask,db,enable,calls,mock}=await setup(t);enable();
  db.exec('UPDATE seats SET daily_calls=1; UPDATE policy SET daily_calls=2');
  const statuses=await Promise.all([ask(),ask(a,'keep')]);
  assert.deepEqual(statuses.map(r=>r.status).sort(),[200,429]);
  assert.equal(calls.length,1);
  mock.mock.mockImplementationOnce(async()=>{throw Error('mock-key')});
  const failed=await ask(b,'test');
  assert.equal(failed.status,502);
  assert.ok(!(await failed.text()).includes('mock-key'));
  db.exec('UPDATE seats SET daily_calls=10');
  assert.equal((await ask(b,'test')).status,429);
  assert.equal(db.prepare("SELECT count(*) n FROM calls WHERE state='failed'").get().n,1);
  db.exec('UPDATE policy SET daily_calls=3');
  assert.equal((await ask(b,'test')).status,200);
});
test('平台 token 预算先预留，成功后释放多余预留',async t=>{
  const {ask,db,enable,calls}=await setup(t);enable();
  db.exec('UPDATE policy SET daily_tokens=1000');
  assert.equal((await ask()).status,429);
  assert.equal(calls.length,0);
  db.exec('UPDATE policy SET daily_tokens=100000');
  assert.equal((await ask()).status,200);
  const cost=db.prepare('SELECT reserved FROM calls').get().reserved;
  db.prepare('UPDATE policy SET daily_tokens=?').run(cost+50);
  assert.equal((await ask(b,'return')).status,200);
  assert.equal((await ask(b,'accept')).status,429);
});
test('网页版关闭、取消、未配置时不上传；试用码仅发到指定服务',async()=>{
  const window={CijianWorkerUrl:'https://demo.test.workers.dev'};
  let mode='off',sent=0;
  const context={window,location:{hostname:'anbaibai520.github.io'},AbortSignal,confirm:()=>false,
    localStorage:{getItem:()=>JSON.stringify({mode,code:a})},fetch:async(url,options)=>{
      sent++;assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization,'Bearer '+a);
      assert.equal(url,window.CijianWorkerUrl+'/generate');
      return Response.json({result:'ok'});
    }};
  vm.runInNewContext(read('content-editor.js'),context);
  const editor=Object.create(window.VocabContentEditor.prototype);
  const go=()=>editor.requestAI({word:'test'},false,false);
  await assert.rejects(go,/关闭/);
  mode='ask';await assert.rejects(go,/取消/);
  assert.equal(sent,0);
  mode='manual';assert.equal((await go()).result,'ok');
  window.CijianWorkerUrl='https://demo.test.workers.dev.invalid';
  await assert.rejects(go,/尚未上线/);
  assert.equal(sent,1);
  window.AndroidHost={};assert.equal(editor.isHosted(),false);
});

test('共享库只用短时凭证，D1 复用经源库授权的义项，不复制账号和私有字段',async t=>{
  const {send,env,mock,db}=await setup(t);
  env.LIBRARY_URL='https://example.supabase.co';env.LIBRARY_PUBLISHABLE='public-example';
  const ticket=crypto.randomUUID();let full=0,deleted=false;
  mock.mock.mockImplementation(async(url,options)=>{
    assert.equal(url,env.LIBRARY_URL+'/rest/v1/rpc/cijian_library_read');
    const body=JSON.parse(options.body);
    if(body.ticket!==ticket)return Response.json({}, {status:401});
    if(body.with_content)full++;
    return Response.json(deleted?[]:[{word:'test',entry_id:'a'.repeat(64),created_at:'2026-01-01',created_by:'omit',content:body.with_content?{meaning:'测试',note:'omit'}:null}]);
  });
  assert.equal((await send('/library',a)).status,401);
  const first=await (await send('/library',ticket)).json();
  assert.equal(first.copied,1);
  assert.equal(JSON.stringify(first).includes('omit'),false);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM shared_entries').all()).includes('omit'),false);
  assert.equal((await (await send('/library',ticket)).json()).source,'d1');
  assert.equal(full,1);
  assert.equal((await send('/library',crypto.randomUUID())).status,403);
  assert.equal((await send('/library?offset=-1',ticket)).status,400);
  deleted=true;
  assert.deepEqual((await (await send('/library',ticket)).json()).rows,[]);
});

test('个人副本按凭证隔离，版本变更时拒绝旧数据，管理用量无凭证或密码输出',async t=>{
  const {send,env,mock,db}=await setup(t);
  env.LIBRARY_URL='https://example.supabase.co';env.LIBRARY_PUBLISHABLE='public-example';
  const a=crypto.randomUUID(),b=crypto.randomUUID(),admin=crypto.randomUUID();
  let rev='r1',race=false;
  mock.mock.mockImplementation(async (url,opts)=>{
    const {p,t,full_data}=JSON.parse(opts.body);
    if(t===admin&&p==='usage')return Response.json({usage:true});
    if(p!=='snapshot'||![a,b].includes(t))return Response.json({}, {status:403});
    const owner=t===a?'a':'b';
    return Response.json({owner,revision:race&&full_data?'r3':rev,state:full_data?{version:1,words:[{word:owner,meaning:'含义'}],logs:[],password:'never-store'}:null});
  });
  assert.equal((await send('/snapshot','')).status,401);
  const dashboard='http://127.0.0.1:18761';
  assert.equal((await send('/admin/usage',admin)).status,403);
  assert.equal((await send('/admin/usage',a,undefined,dashboard)).status,403);
  assert.equal((await send('/snapshot',a,undefined,dashboard)).status,403);
  assert.equal((await send('/admin/usage',admin,undefined,dashboard+'0')).status,403);
  assert.equal((await send('/snapshot',admin)).status,403);
  assert.equal((await (await send('/snapshot/refresh',a,{})).json()).state,undefined);
  const cached=await (await send('/snapshot?owner=b',a)).json();
  assert.equal(cached.source,'d1');assert.equal(cached.state.words[0].word,'a');
  assert.equal((await (await send('/snapshot',b)).json()).state.words[0].word,'b');
  assert.ok(!JSON.stringify(db.prepare('select * from personal_snapshots').all()).includes('never-store'));
  rev='r2';race=true;
  assert.equal((await send('/snapshot',a)).status,409);
  const usage=await send('/admin/usage',admin,undefined,dashboard);
  assert.equal(usage.headers.get('Access-Control-Allow-Origin'),dashboard);
  const stats=await usage.json();
  assert.equal(stats.replicas,2);assert.equal(stats.totals.attempts,0);
  assert.ok(!JSON.stringify(stats).includes('mock-key'));assert.ok(!('id' in stats.seats[0]));
});
