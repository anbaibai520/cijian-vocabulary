const test=require('node:test');
const assert=require('node:assert/strict');
const core=require('../core.js');
const cloud=require('../cloud-sync.js');

function setup(){
  const local=new Map(),calls=[];
  const store={getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v)};
  const response=data=>({ok:true,status:200,text:async()=>JSON.stringify(data)});
  const fetch=async(url,options)=>{
    const {pathname,searchParams:p}=new URL(url);
    if(pathname==='/auth/v1/token')return response({access_token:'dummy',expires_at:Date.now()/1000+3600,user:{id:'a'}});
    if(pathname==='/auth/v1/logout')return response(null);
    assert.equal(pathname,'/rest/v1/shared_vocabulary');
    assert.equal(options.cache,'no-store');
    calls.push(p);
    const offset=Number(p.get('offset'));
    return response(Array.from({length:Math.min(80-offset,Number(p.get('limit')))},(_,i)=>({word:'cached-word-'+(i+offset)})));
  };
  const sync=cloud(core,store,fetch).create({});
  sync.saveConfig({url:'https://project.supabase.co',anonKey:'public-anon-key-for-tests'});
  return {sync,calls,local};
}

test('共享词库合并相同请求，最后一页正好四十条时禁用下一页',async()=>{
  const {sync,calls,local}=setup();
  await sync.signIn('test','dummy');
  const [a,b]=await Promise.all([sync.vocabularyPage(' Cool '),sync.vocabularyPage('cool')]);
  assert.equal(calls.length,1);
  assert.equal(a,b);
  assert.equal(a.rows.length,40);
  assert.equal(a.more,true);
  assert.equal((await sync.vocabularyPage('cool',40)).more,false);
  assert.equal((await sync.searchVocabulary('cool')).length,40);
  assert.equal(calls.length,2);
  await sync.vocabularyPage('cool',0,{force:true});
  assert.equal(calls.length,3);
  assert.ok(!JSON.stringify([...local]).includes('cached-word-'));
});

test('共享词库仅保留最近六页，退出再登录必须重新获取',async()=>{
  const {sync,calls}=setup();
  await sync.signIn('test','dummy');
  for(const q of 'abcdefg')await sync.vocabularyPage(q);
  await sync.vocabularyPage('g');
  assert.equal(calls.length,7);
  await sync.vocabularyPage('a');
  assert.equal(calls.length,8);
  sync.logout();
  await assert.rejects(sync.vocabularyPage('a'),/登录/);
  await sync.signIn('test','dummy');
  await sync.vocabularyPage('a');
  assert.equal(calls.length,9);
});

test('共享库副本只见临时票据，不转发登录令牌，副本异常回退到原库',async()=>{
  const data=new Map(),store={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
  const origin='https://cijian-api.cijian-vocabulary.workers.dev',project='https://asobgamffdqworpfhuja.supabase.co';
  const ticket=crypto.randomUUID();
  const fallback=[{word:'original'}];
  let issued=0,attempts=0;
  const fetch=async(url,options)=>{
    if(url.startsWith(origin+'/library?')){
      attempts++;
      assert.deepEqual(options.headers,{Authorization:'Bearer '+ticket});
      assert.equal(options.credentials,'omit');
      if(attempts===2)throw new Error('offline');
      return Response.json({source:'d1',rows:[{word:'test',content:{meaning:'测试'},entry_id:'a'.repeat(64)}]});
    }
    assert.equal(new URL(url).origin,project);
    if(url.includes('/auth/v1/token'))return Response.json({access_token:'local-demo-session',user:{id:'test'},expires_at:Date.now()/1000+3600});
    if(url.endsWith('/rpc/cijian_library_ticket')){issued++;return Response.json(ticket)}
    if(url.includes('/shared_vocabulary?'))return Response.json(fallback);
    throw Error('unexpected');
  };
  const sync=cloud(core,store,fetch,{url:project,anonKey:'public-example'},origin).create({});
  await sync.signIn('tester','dummy');
  assert.equal((await sync.searchVocabulary())[0].word,'test');
  assert.equal((await sync.searchVocabulary('new'))[0].word,'original');
  assert.equal((await sync.searchVocabulary('more'))[0].word,'original');
  assert.equal(issued,1);assert.equal(attempts,2);
  assert.equal(JSON.stringify([...data]).includes(ticket),false);
});

function personalFixture(mode){
  const project='https://asobgamffdqworpfhuja.supabase.co',worker='https://cijian-api.cijian-vocabulary.workers.dev';
  const ticket=crypto.randomUUID(),memory=new Map(),requests=[];
  const store={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
  const row={source:'d1',revision:'one',tombstones:{},state:{version:1,words:[core.normalizeWord({word:'retain',meaning:'保留'})],logs:[]}};
  let release,entered;
  const ready=new Promise(r=>entered=r);
  const fetch=async(url,opts)=>{
    const path=new URL(url).pathname;
    requests.push({path,opts});
    if(path==='/auth/v1/token')return Response.json({access_token:'session-demo',user:{id:'demo'},expires_at:Date.now()/1000+3600});
    if(path==='/auth/v1/logout')return Response.json({});
    if(path==='/auth/v1/user')return Response.json({id:'demo'});
    if(path==='/rest/v1/rpc/cijian_bridge_ticket')return Response.json(ticket);
    if(url.startsWith(worker+'/snapshot')){
      if(mode==='slow'){entered();await new Promise(r=>release=r)}
      if(mode==='offline')throw Error();
      if(mode==='invalid')return Response.json({...row,state:{version:4}});
      return Response.json(row);
    }
    if(path==='/rest/v1/learning_states'){
      if(opts.method==='POST')return Response.json([{revision:JSON.parse(opts.body).revision}]);
      return Response.json(mode==='first'?[]:[row]);
    }
    throw Error('unexpected');
  };
  const sync=cloud(core,store,fetch,{url:project,anonKey:'public-project-key-long-enough'},worker).create({});
  return {sync,requests,ready,release:()=>release(),ticket,memory,row};
}
test('个人下载仅发送一次短时凭证，副本不可用或格式异常时回原库',async()=>{
  for(const mode of ['ok','offline','invalid']){
    const {sync,requests,ticket,memory}=personalFixture(mode);
    await sync.signIn('tester','dummy');
    assert.equal((await sync.downloadRemote()).words[0].word,'retain');
    const q=requests.find(r=>r.path==='/snapshot');
    assert.deepEqual(q.opts.headers,{Authorization:'Bearer '+ticket});
    assert.equal(q.opts.redirect,'error');
    assert.equal(q.opts.credentials,'omit');
    assert.equal(requests.filter(r=>r.path.includes('learning_states')).length,mode==='ok'?0:1);
    assert.equal(JSON.stringify([...memory]).includes(ticket),false);
    sync.logout();
  }
});
test('登出后延迟返回的副本不能覆盖本机或改读其他账号',async()=>{
  const {sync,requests,ready,release}=personalFixture('slow');
  await sync.signIn('tester','dummy');
  let saved=false;
  const task=sync.downloadRemote(()=>saved=true);
  await ready;sync.logout();release();
  await assert.rejects(task,/登录状态已变化/);
  assert.equal(saved,false);
  assert.ok(!requests.some(r=>r.path.includes('learning_states')));
});
test('首次备份在主库确认之后后台刷新，不把词条或会话转发给副本接口',async()=>{
  const {sync,requests,row}=personalFixture('first');
  await sync.signIn('tester','dummy');
  await sync.uploadLocal(row.state);
  await new Promise(r=>setTimeout(r,1350));
  const refresh=requests.find(r=>r.path==='/snapshot/refresh');
  assert.equal(refresh.opts.method,'POST');
  assert.equal(refresh.opts.body,undefined);
  assert.ok(!JSON.stringify(refresh).includes('session-demo'));
  assert.ok(requests.some(r=>r.path.includes('learning_states')&&r.opts.method==='POST'));
  sync.logout();
});
