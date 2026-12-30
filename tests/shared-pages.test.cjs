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
