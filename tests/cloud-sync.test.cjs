const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../core.js');
const createCloud=require('../cloud-sync.js');

function local(){const rows=new Map();return {getItem:key=>rows.has(key)?rows.get(key):null,setItem:(key,value)=>rows.set(key,value)};}
function learning(word,id='word-1',updatedAt=100){return {version:C.VERSION,words:[C.normalizeWord({word,meaning:'测试义',id,createdAt:updatedAt,updatedAt},updatedAt)],logs:[],plan:C.normalizePlan()};}
function backend(){
  let row=null;
  let heartbeatCount=0;
  const session={access_token:'token',refresh_token:'refresh',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'user-1',email:'tester@cijian.invalid'}};
  const response=(data,status=200)=>({ok:status>=200&&status<300,status,async text(){return data==null?'':JSON.stringify(data);}});
  const fetch=async(url,options={})=>{
    const path=new URL(url).pathname+new URL(url).search;
    if(path.startsWith('/auth/v1/signup')||path.startsWith('/auth/v1/token'))return response(session);
    if(path==='/auth/v1/user'&&options.method==='PUT')return response(session.user);
    if(path==='/auth/v1/user')return response(session.user);
    if(path==='/auth/v1/logout')return response(null,204);
    if(path.startsWith('/rest/v1/learning_states')){
      const params=new URL(url).searchParams;
      if(options.method==='GET'){
        heartbeatCount++;
        if(params.get('limit')==='0')return response([]);
        return response(row?[params.get('select')==='revision'?{revision:row.revision}:row]:[]);
      }
      assert.equal(options.headers.Prefer,'return=representation');
      if(options.method==='POST'&&row)return response({code:'23505'},409);
      if(options.method==='PATCH'){
        assert.equal(params.get('user_id'),'eq.user-1');
        if(!row||params.get('revision')!=='eq.'+row.revision)return response([]);
      }else assert.equal(options.method,'POST');
      const body=JSON.parse(options.body);row={revision:body.revision,state:body.state,tombstones:body.tombstones||{},updated_at:body.updated_at};
      return response([{revision:row.revision}]);
    }
    return response({message:'unexpected '+path},404);
  };
  return {fetch,get row(){return row;},set row(value){row=value;},get heartbeatCount(){return heartbeatCount;}};
}
async function connected(store,server,onRemoteState=()=>{}){
  const sync=createCloud(C,store,server.fetch).create({onRemoteState});
  sync.saveConfig({url:'https://project.supabase.co',anonKey:'public-anon-key-for-tests'});
  await sync.signIn('tester','simple');
  return sync;
}
test('生成候选归集使用白名单，个人语境只存私有表，重复内容去重',async()=>{
  const base=backend(),writes=[];
  const server={fetch:async(url,options={})=>{
    if(/\/rest\/v1\/(generated_vocab_private|shared_vocabulary)/.test(url)){
      writes.push({url,body:JSON.parse(options.body)});return {ok:true,status:201,text:async()=>''};
    }
    return base.fetch(url,options);
  }};
  const sync=await connected(local(),server),rows=[{meaning:'保留',pos:'verb',definition:'To keep.',personal:'PRIVATE NOTE',apiKey:'SECRET',example:'Retain a copy.'}];
  assert.equal(sync.queueGenerated({word:'retain',context:''},rows),true);await sync.flushGenerated();
  assert.equal(writes.length,2);assert.ok(!JSON.stringify(writes).includes('PRIVATE NOTE'));assert.ok(!JSON.stringify(writes).includes('SECRET'));
  sync.queueGenerated({word:'retain',context:'My personal source'},rows);await sync.flushGenerated();
  assert.equal(writes.filter(row=>row.url.includes('shared_vocabulary')).length,1);assert.equal(sync.vocabularyStatus().pending,0);
});
test('共享词库未部署时保留上传队列，服务开通后新实例可重试',async()=>{
  const store=local(),base=backend();let ready=false;
  const server={fetch:async(url,options={})=>{
    if(/\/rest\/v1\/(generated_vocab_private|shared_vocabulary)/.test(url))return {ok:ready,status:ready?201:404,text:async()=>ready?'':JSON.stringify({message:'Could not find the table in the schema cache'})};
    return base.fetch(url,options);
  }};
  const sync=await connected(store,server);sync.queueGenerated({word:'adopt',context:''},[{meaning:'采用',pos:'verb'}]);
  assert.equal(await sync.flushGenerated(),false);assert.equal(sync.vocabularyStatus().pending,1);assert.match(sync.vocabularyStatus().message,/尚未开通/);
  ready=true;const restarted=await connected(store,server);assert.equal(await restarted.flushGenerated(),true);assert.equal(restarted.vocabularyStatus().pending,0);
});
test('个人子词库及复习完成标记随个人数据合并保留',()=>{
  const first=learning('retain'),second=learning('adopt','w2');first.words[0].collection='阅读';second.words[0].collection='考试';second.plan.reviewCompletedAt=12345;
  const merged=createCloud(C,local(),backend().fetch).merge(first,second);assert.equal(merged.words.find(word=>word.word==='retain').collection,'阅读');assert.equal(merged.plan.reviewCompletedAt,12345);
});

test('首次登录把现有本地词库上传，空设备登录后可取回',async()=>{
  const server=backend(),firstState=learning('retain'),first=await connected(local(),server);
  assert.equal(await first.start(()=>firstState),true);
  assert.equal(server.row.state.words[0].word,'retain');
  let downloaded=null;const second=await connected(local(),server,state=>{downloaded=state;});
  assert.equal(await second.start(()=>({version:1,words:[],logs:[],plan:C.normalizePlan()})),true);
  assert.equal(downloaded.words[0].word,'retain');
});

test('首次登录时本机和云端都有内容会合并，不直接覆盖本机',async()=>{
  const server=backend();server.row={revision:'remote-1',state:learning('retain','remote-word',100),tombstones:{},updated_at:new Date(100).toISOString()};
  let applied=null;const sync=await connected(local(),server,state=>{applied=state;});
  assert.equal(await sync.start(()=>learning('adapt','local-word',200)),true);
  assert.deepEqual(applied.words.map(word=>word.word).sort(),['adapt','retain']);
  assert.deepEqual(server.row.state.words.map(word=>word.word).sort(),['adapt','retain']);
});

test('重复英文词使用较新词条并保留两端练习日志',()=>{
  const factory=createCloud(C,local(),()=>{}),localState=learning('cool','local-id',300),remoteState=learning('cool','remote-id',200);
  localState.logs.push({wordId:'local-id',type:'meaning',rating:'good',time:300,elapsed:1,answer:'测试义'});
  remoteState.logs.push({wordId:'remote-id',type:'spelling',rating:'hard',time:200,elapsed:2,answer:'cool'});
  const result=factory.merge(localState,remoteState,{});
  assert.equal(result.words.length,1);assert.equal(result.words[0].id,'local-id');assert.equal(result.logs.length,2);
  assert.ok(result.logs.every(log=>log.wordId==='local-id'));
});

test('删除词条会写入删除标记，避免旧设备重新上传该词',async()=>{
  const server=backend(),store=local(),original=learning('retain'),sync=await connected(store,server);
  await sync.start(()=>original);
  const removed={...original,words:[],logs:[]};sync.markLocalChange(removed);
  assert.equal(await sync.sync(removed),true);
  assert.equal(server.row.state.words.length,0);
  assert.ok(Number(server.row.tombstones.retain)>0);
});

test('客户端不限制密码复杂度，并允许登录后修改简单密码',async()=>{
  const server=backend(),sync=await connected(local(),server);
  await assert.doesNotReject(()=>sync.changePassword('1'));
});

test('配置项目但未登录时，每次启动仍会访问 Supabase 保持项目活跃',async()=>{
  const server=backend(),store=local(),sync=createCloud(C,store,server.fetch).create({});
  sync.saveConfig({url:'https://project.supabase.co',anonKey:'public-anon-key-for-tests'});
  await sync.start(()=>({version:C.VERSION,words:[],logs:[],plan:C.normalizePlan()}));
  assert.equal(server.heartbeatCount,1);
  assert.equal(sync.status().signedIn,false);
});

test('手动上传和下载具有明确方向，不经过自动合并',async()=>{
  const server=backend(),sync=await connected(local(),server),localState=learning('local-only','local-id',300);
  await sync.uploadLocal(localState);assert.equal(server.row.state.words[0].word,'local-only');
  server.row={revision:'remote-manual',state:learning('remote-only','remote-id',400),tombstones:{},updated_at:new Date(400).toISOString()};
  const downloaded=await sync.downloadRemote();assert.equal(downloaded.words[0].word,'remote-only');
});

test('失效登录会话自动退出并提示重新登录，不删除本机词库',async()=>{
  const store=local(),response=(data,status)=>({ok:false,status,async text(){return JSON.stringify(data);}}),fetch=async()=>response({message:'Invalid Refresh Token'},400);
  const sync=createCloud(C,store,fetch).create({});sync.saveConfig({url:'https://project.supabase.co',anonKey:'public-anon-key-for-tests'});
  store.setItem('wordspace-supabase-session-v1',JSON.stringify({access_token:'expired',refresh_token:'expired',expires_at:0,user:{id:'user-1'}}));
  const restored=createCloud(C,store,fetch).create({}),localState=learning('retain');
  assert.equal(await restored.start(()=>localState),false);assert.equal(restored.status().signedIn,false);assert.equal(restored.status().phase,'等待登录');
  assert.equal(localState.words[0].word,'retain');
});

test('内置词间服务优先于旧版手动项目配置，并清除不匹配的旧会话',async()=>{
  const store=local(),seen=[];
  store.setItem('wordspace-supabase-config-v1',JSON.stringify({url:'https://old-project.supabase.co',anonKey:'old-public-key-for-tests'}));
  store.setItem('wordspace-supabase-session-v1',JSON.stringify({access_token:'old-token',refresh_token:'old-refresh',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'old-user'}}));
  const response=data=>({ok:true,status:200,async text(){return JSON.stringify(data);}}),fetch=async url=>{seen.push(url);return response([]);};
  const sync=createCloud(C,store,fetch,{url:'https://official.supabase.co',anonKey:'official-public-key-for-tests'}).create({});
  assert.equal(sync.status().projectUrl,'https://official.supabase.co');
  assert.equal(sync.status().signedIn,false);
  assert.equal(await sync.diagnose(),true);
  assert.ok(seen.every(url=>url.startsWith('https://official.supabase.co/')));
  assert.match(sync.status().message,/服务和数据表正常/);
});

test('登录后检查连接会同时验证项目数据表和当前会话',async()=>{
  const server=backend(),sync=await connected(local(),server);
  assert.equal(await sync.diagnose(),true);
  assert.equal(sync.status().phase,'服务正常');
  assert.match(sync.status().message,/当前登录均正常/);
});

test('两台设备同时建立首份备份时，较晚的设备遇到冲突后重新读取并合并',async()=>{
  const server=backend(),a=await connected(local(),server),b=await connected(local(),server);
  const result=await Promise.all([a.sync(learning('first','a')),b.sync(learning('second','b'))]);
  assert.deepEqual(result,[true,true]);
  assert.deepEqual(server.row.state.words.map(w=>w.word).sort(),['first','second']);
});
test('相同旧版本并发修改，保留两台设备新增的词、日志和共同的旧词',async()=>{
  const server=backend(),a=await connected(local(),server),b=await connected(local(),server);
  const base=learning('original','common');
  await a.sync(base);await b.sync({...base,words:[]});
  function edit(name){
    const v=learning(name,name);
    v.words.push(base.words[0]);
    v.logs.push({wordId:name,type:'meaning',rating:'good',time:200,elapsed:1,answer:'测试义'});
    return v;
  }
  const x=edit('first'),y=edit('second');
  a.markLocalChange(x);b.markLocalChange(y);
  assert.deepEqual(await Promise.all([a.sync(x),b.sync(y)]),[true,true]);
  assert.deepEqual(server.row.state.words.map(w=>w.word).sort(),['first','original','second']);
  assert.equal(server.row.state.logs.length,2);
});
test('客户端正在上传时又增加新词，不能把慢请求当作最新状态',async()=>{
  const base=backend(),before=learning('before'),after=learning('after','two');
  after.words.push(before.words[0]);
  let sync;
  sync=await connected(local(),{fetch:async(url,opt)=>{
    if(opt.method==='POST'&&url.includes('learning_states'))sync.markLocalChange(after);
    return base.fetch(url,opt);
  }});
  assert.equal(await sync.sync(before),true);
  assert.equal(base.row.state.words.length,2);
});
test('反复冲突不覆盖云端，未确认的合并不写回本机，手动覆盖也停止',async()=>{
  const base=backend();base.row={revision:'remote',state:learning('remote','r')};
  let writes=0,applied=0;
  const sync=await connected(local(),{fetch:async(url,opt)=>{
    if(opt.method==='PATCH'){writes++;return {ok:true,status:200,text:async()=>'[]'}}
    return base.fetch(url,opt);
  }},()=>applied++);
  assert.equal(await sync.sync(learning('local')),false);
  assert.equal(writes,3);assert.equal(applied,0);
  assert.match(sync.status().message,/另一台/);
  await assert.rejects(sync.uploadLocal(learning('local')),/另一台/);
  assert.equal(writes,4);assert.equal(base.row.revision,'remote');
});
test('断网后重新同步会补传，本机与云端一致时只读版本号',async()=>{
  const base=backend(),queries=[];let offline=false;
  const sync=await connected(local(),{fetch:async(url,opt)=>{
    if(offline)throw Error('offline');
    if(url.includes('learning_states')&&opt.method==='GET')queries.push(new URL(url).searchParams.get('select'));
    return base.fetch(url,opt);
  }});
  await sync.sync(learning('before'));
  offline=true;const next=learning('changed');sync.markLocalChange(next);
  assert.equal(await sync.sync(next),false);offline=false;
  assert.equal(await sync.sync(next),true);assert.equal(base.row.state.words[0].word,'changed');
  assert.equal(await sync.sync(next),true);assert.equal(queries.at(-1),'revision');
});
test('退出后迟到的云端数据不会写回本机或新会话',async()=>{
  const base=backend();base.row={revision:'remote',state:learning('remote')};
  let applied=false,sync;
  sync=await connected(local(),{fetch:async(url,opt)=>{
    const result=await base.fetch(url,opt);
    if(url.includes('learning_states'))sync.logout();
    return result;
  }},()=>{applied=true});
  assert.equal(await sync.sync(learning('local')),false);
  assert.equal(sync.status().signedIn,false);assert.equal(applied,false);
});

test('10 条生成结果只做两次批量写入，自定义释义和语境不进入共享表',async()=>{
  const base=backend(),writes=[];
  const sync=await connected(local(),{fetch:async(url,opt)=>{
    if(!url.includes('vocab'))return base.fetch(url,opt);
    writes.push(JSON.parse(opt.body));
    return {ok:true,status:201,text:async()=>''};
  }});
  for(let i=0;i<10;i++)sync.queueGenerated({word:'word'+i,meaning:i===1?'个人释义':'',context:i===2?'语境':''},[{meaning:'义'+i}]);
  assert.equal(await sync.flushGenerated(),true);
  assert.equal(writes.length,2);assert.equal(writes[0].length,10);assert.equal(writes[1].length,8);
  assert.ok(writes[1].every(item=>!['word1','word2'].includes(item.word)));
  assert.equal(sync.vocabularyStatus().pending,0);
});
test('共享表中断保留队列，重试用同一编号，并隔离不合法词条',async()=>{
  const base=backend(),sent=[];
  let offline=true;
  const sync=await connected(local(),{fetch:async(url,opt)=>{
    if(!url.includes('vocab'))return base.fetch(url,opt);
    const items=JSON.parse(opt.body);
    if(url.includes('shared_vocabulary')){
      sent.push(items);
      if(offline)throw Error('offline');
      if(items.some(item=>item.word==='reject'))return {ok:false,status:400,text:async()=>''};
    }
    return {ok:true,status:201,text:async()=>''};
  }});
  for(const word of ['reject','test'])sync.queueGenerated({word},[{meaning:'义'}]);
  assert.equal(await sync.flushGenerated(),false);
  assert.equal(sync.vocabularyStatus().pending,2);
  offline=false;
  assert.equal(await sync.flushGenerated(),false);
  assert.deepEqual(sent[0],sent[1]);
  assert.equal(sync.vocabularyStatus().pending,1);
  assert.equal(sent.at(-1)[0].word,'test');
});
