/*
 * Supabase 同步适配器。
 *
 * 设计原则：本机保存永远先完成；云端只复制已经落盘的数据，网络失败绝不阻塞背词。
 * 这里仅使用 Supabase 的 anon key 和用户 access token；service_role key 绝不能放进 APK。
 */
(function(root,factory){
  const api=factory(root.VocabCore,root.localStorage,root.fetch?.bind(root),root.CijianSupabaseConfig);
  if(typeof module==='object'&&module.exports)module.exports=factory;
  else root.VocabCloudSync=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(C,storage,fetcher,bundledConfig){
  'use strict';
  const CONFIG_KEY='wordspace-supabase-config-v1',SESSION_KEY='wordspace-supabase-session-v1',META_KEY='wordspace-supabase-meta-v1';
  const TABLE='learning_states';
  const emptyMeta=()=>({deviceId:C?.uid?.()||`device-${Date.now()}`,lastRevision:'',dirty:false,lastSeenAt:0,lastError:'',localChangedAt:0,tombstones:{}});
  const read=(key,fallback)=>{try{const raw=storage?.getItem(key);return raw?JSON.parse(raw):fallback;}catch{return fallback;}};
  const write=(key,value)=>{try{storage?.setItem(key,JSON.stringify(value));return true;}catch{return false;}};
  const cleanUrl=value=>{
    const url=new URL(String(value||'').trim());
    if(url.protocol!=='https:'||url.username||url.password)throw new Error('请输入不含账号密码的 HTTPS 项目地址。');
    return url.origin;
  };
  // Supabase Auth 的密码接口需要一个 email 字段。界面不向用户暴露邮箱：
  // 账户名被稳定映射为内部地址，且部署说明要求关闭邮箱确认，因此不会向任何
  // 第三方邮箱发送资料或把用户与第三方账号绑定。
  const accountEmail=value=>{
    const account=String(value||'').trim().toLowerCase();
    if(!/^[a-z0-9_.-]{3,32}$/.test(account))throw new Error('账户名使用 3–32 位小写英文、数字、点、下划线或连字符。');
    return `${account}@cijian.invalid`;
  };
  const headers=(config,token,extra={})=>({'apikey':config.anonKey,'Authorization':`Bearer ${token||config.anonKey}`,'Content-Type':'application/json',...extra});
  const logKey=row=>[row.wordId,row.type,row.time,row.rating,row.answer].join('|');
  function merge(local,remote,tombstones={}){
    // 同一个英文词取 updatedAt 较晚的版本，并把两台设备不同的词 ID 映射到保留项，
    // 防止合并重复词时连带丢掉另一台设备的练习日志。
    const byWord=new Map(),idMap=new Map();
    for(const word of [...remote.words,...local.words]){
      const key=C.key(word.word),previous=byWord.get(key),deletedAt=Number(tombstones[key]||0),changedAt=Number(word.updatedAt||word.createdAt||0);
      if(deletedAt>=changedAt)continue;
      if(!previous||changedAt>=Number(previous.updatedAt||previous.createdAt||0)){
        if(previous)idMap.set(previous.id,word.id);
        byWord.set(key,word);
      }else idMap.set(word.id,previous.id);
    }
    const wordIds=new Set([...byWord.values()].map(word=>word.id)),logs=[],seen=new Set();
    for(const row of [...remote.logs,...local.logs]){
      const next={...row,wordId:idMap.get(row.wordId)||row.wordId};
      if(!wordIds.has(next.wordId))continue;
      const key=logKey(next);if(!seen.has(key)){seen.add(key);logs.push(next);}
    }
    logs.sort((a,b)=>a.time-b.time);
    const plan={...(local.plan||remote.plan),reviewCompletedAt:Math.max(Number(local.plan?.reviewCompletedAt)||0,Number(remote.plan?.reviewCompletedAt)||0)};
    return C.validateBackup({version:C.VERSION,words:[...byWord.values()],logs,plan});
  }
  function create({onRemoteState,onStatus}={}){
    const builtIn=bundledConfig?.url&&bundledConfig?.anonKey?{url:cleanUrl(bundledConfig.url),anonKey:String(bundledConfig.anonKey).trim()}:null;
    const storedConfig=read(CONFIG_KEY,null),configChanged=Boolean(builtIn&&storedConfig&&(storedConfig.url!==builtIn.url||storedConfig.anonKey!==builtIn.anonKey));
    // 正式版已内置词间服务时，旧版遗留的手动配置不能继续覆盖它。否则界面显示
    // “受管理”，实际请求却仍发往旧项目，用户也没有入口修正。
    let config=builtIn||storedConfig,session=read(SESSION_KEY,null),meta={...emptyMeta(),...read(META_KEY,{})},timer=null,busy=false,syncing=null,lastLocalWords=new Map();
    if(builtIn)write(CONFIG_KEY,builtIn);
    if(configChanged){session=null;write(SESSION_KEY,null);meta={...emptyMeta(),deviceId:meta.deviceId,tombstones:meta.tombstones||{}};write(META_KEY,meta);}
    if(!meta.tombstones||typeof meta.tombstones!=='object'||Array.isArray(meta.tombstones))meta.tombstones={};
    const state={phase:'未配置',message:'尚未连接 Supabase',account:read(META_KEY,{})?.account||'',lastSyncAt:0};
    const emit=(phase,message='')=>{state.phase=phase;state.message=message;onStatus?.({...state});};
    const persist=()=>write(META_KEY,meta);
    const setBaseline=value=>{lastLocalWords=new Map(value.words.map(word=>[C.key(word.word),word]));};
    const configured=()=>Boolean(config?.url&&config?.anonKey);
    // 共享词库页只存在内存中，账号、项目或共享内容发生变化就让旧请求失效。
    const sharedPages=new Map(),pageRequests=new Map();
    let pageVersion=0;
    function clearSharedPages(){pageVersion++;sharedPages.clear();pageRequests.clear()}
    const sessionValid=()=>Boolean(session?.access_token&&session?.user?.id);
    const clearExpiredSession=()=>{clearSharedPages();session=null;write(SESSION_KEY,null);emit('等待登录','登录已过期，请重新登录。你的本机词库没有被删除。');};
    async function request(path,options={},token=session?.access_token){
      if(!configured())throw new Error('请先保存 Supabase 项目地址和匿名密钥。');
      if(typeof fetcher!=='function')throw new Error('当前环境不支持联网同步。');
      let response;try{response=await fetcher(config.url+path,{...options,headers:{...headers(config,token,options.headers||{}),...(options.headers||{})}});}
      catch(error){throw new Error('无法连接词间同步服务，请检查网络后重试。');}
      const text=await response.text();let data=null;try{data=text?JSON.parse(text):null;}catch{data=text;}
      if(!response.ok){let message=data?.msg||data?.message||data?.error_description||`请求失败（${response.status}）`;
        if(/invalid login credentials/i.test(message))message='账户名或密码不正确；首次使用请先创建词间账号。';
        else if(/user already registered/i.test(message))message='这个账户名已经注册，请直接登录。';
        else if(/password.*(least|characters)/i.test(message))message='同步服务拒绝了该密码，请至少输入 6 个字符后重试。';
        const error=new Error(message);error.status=response.status;throw error;}
      return data;
    }
    async function refreshIfNeeded(){
      if(!sessionValid())return false;
      const expires=Number(session.expires_at||0)*1000;
      if(expires>Date.now()+60000)return true;
      if(!session.refresh_token){logout();return false;}
      try{const data=await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})},config.anonKey);session={...data,user:data.user||session.user};write(SESSION_KEY,session);return true;}
      catch(error){if([400,401].includes(error.status)){clearExpiredSession();throw new Error('登录已过期，请重新登录。');}throw error;}
    }
    async function heartbeat(){
      if(!await refreshIfNeeded())return false;
      // 每次启动仅请求当前用户；既校验登录也产生一次轻量有效访问。
      let user;try{user=await request('/auth/v1/user',{method:'GET'});}catch(error){if(error.status===401){clearExpiredSession();throw new Error('登录已过期，请重新登录。');}throw error;}
      session.user=user;write(SESSION_KEY,session);meta.lastSeenAt=Date.now();persist();return true;
    }
    async function projectHeartbeat(){
      // 未登录也做一次受 RLS 保护的空查询；不会读取任何用户资料。
      await request(`/rest/v1/${TABLE}?select=user_id&limit=1`,{method:'GET'},config.anonKey);
      meta.lastSeenAt=Date.now();persist();return true;
    }
    async function readRemote(){
      const uid=encodeURIComponent(session.user.id);
      const rows=await request(`/rest/v1/${TABLE}?select=revision,state,tombstones,updated_at&user_id=eq.${uid}`,{method:'GET'});
      if(!Array.isArray(rows)||!rows.length)return null;
      const row=rows[0];return {revision:String(row.revision||''),updatedAt:Date.parse(row.updated_at)||0,tombstones:row.tombstones&&typeof row.tombstones==='object'?row.tombstones:{},state:C.validateBackup(row.state)};
    }
    async function push(value){
      const revision=`${meta.deviceId}-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
      const body={user_id:session.user.id,revision,state:value,tombstones:meta.tombstones,updated_at:new Date().toISOString()};
      const rows=await request(`/rest/v1/${TABLE}?on_conflict=user_id`,{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify(body)});
      meta.lastRevision=String(rows?.[0]?.revision||revision);meta.dirty=false;meta.lastError='';persist();state.lastSyncAt=Date.now();return value;
    }
    async function sync(localState,{manual=false}={}){
      // 自动同步尚未结束时，手动点击应等待同一任务，而不是误报“同步失败”。
      if(syncing)return syncing;
      if(busy){emit('同步中','正在完成另一个同步操作，请稍后查看结果。');return false;}
      if(!configured()){emit('未配置','尚未填写 Supabase 项目资料。');return false;}
      if(!sessionValid()){emit('等待登录','请先登录同步账号。');return false;}
      syncing=(async()=>{busy=true;emit('同步中','正在核对本机和云端数据…');
      try{
        await heartbeat();
        const remote=await readRemote();
        if(!remote){await push(localState);setBaseline(localState);emit('已同步','已将本机词库建立为云端首份备份。');return true;}
        if(remote.revision===meta.lastRevision&&!manual){
          if(meta.dirty)await push(localState);
          setBaseline(localState);
          emit('已同步','本机与云端一致。');return true;
        }
        const combinedTombstones={...remote.tombstones,...meta.tombstones};
        for(const [key,time] of Object.entries(remote.tombstones||{}))combinedTombstones[key]=Math.max(Number(time)||0,Number(meta.tombstones[key])||0);
        meta.tombstones=combinedTombstones;
        // 第一次在一台已有本地数据的设备登录时必须合并，不能静默用云端覆盖。
        const hasLocal=localState.words.length>0||localState.logs.length>0;
        if(!meta.dirty&&!hasLocal){
          onRemoteState?.(remote.state);meta.lastRevision=remote.revision;persist();setBaseline(remote.state);emit('已同步','已获取另一台设备的新数据。');return true;
        }
        if(!meta.dirty&&meta.lastRevision&&remote.revision!==meta.lastRevision){
          onRemoteState?.(remote.state);meta.lastRevision=remote.revision;persist();setBaseline(remote.state);emit('已同步','已获取另一台设备的新数据。');return true;
        }
        const combined=merge(localState,remote.state,combinedTombstones);
        onRemoteState?.(combined);
        await push(combined);
        setBaseline(combined);
        emit('已同步','两台设备的新增词条和练习记录已合并。');return true;
      }catch(error){meta.lastError=String(error.message||error);persist();emit(sessionValid()?'同步暂不可用':'等待登录',meta.lastError);return false;}
      finally{busy=false;syncing=null;}
      })();return syncing;
    }
    // 明确的单向操作只在用户主动点击时使用。日常自动同步仍采用 sync() 安全合并。
    async function uploadLocal(localState){
      if(busy)throw new Error('同步正在进行，请稍后再试。');
      if(!configured()||!sessionValid())throw new Error('请先登录同步账号。');
      busy=true;emit('上传中','正在用本机数据更新云端副本…');
      try{const value=C.validateBackup(localState);await heartbeat();await push(value);setBaseline(value);emit('已上传','云端已更新为本机当前数据。');return true;}
      catch(error){meta.lastError=String(error.message||error);persist();emit('上传失败',meta.lastError);throw error;}
      finally{busy=false;}
    }
    async function downloadRemote(saveLocal){
      if(busy)throw new Error('同步正在进行，请稍后再试。');
      if(!configured()||!sessionValid())throw new Error('请先登录同步账号。');
      busy=true;emit('下载中','正在读取云端数据…');
      try{await heartbeat();const remote=await readRemote();if(!remote)throw new Error('云端还没有可下载的数据。');saveLocal?.(remote.state);meta.lastRevision=remote.revision;meta.dirty=false;meta.lastError='';meta.tombstones={...remote.tombstones};persist();setBaseline(remote.state);state.lastSyncAt=Date.now();emit('已下载','已取得云端数据，等待本机保存。');return remote.state;}
      catch(error){meta.lastError=String(error.message||error);persist();emit('下载失败',meta.lastError);throw error;}
      finally{busy=false;}
    }
    function markLocalChange(localState){
      const now=Date.now(),nextWords=new Map(localState.words.map(word=>[C.key(word.word),word]));
      for(const [key,word] of lastLocalWords)if(!nextWords.has(key))meta.tombstones[key]=Math.max(Number(meta.tombstones[key])||0,now,Number(word.updatedAt||0)+1);
      for(const [key,word] of nextWords)if(Number(word.updatedAt||word.createdAt||0)>Number(meta.tombstones[key]||0))delete meta.tombstones[key];
      lastLocalWords=nextWords;meta.dirty=true;meta.localChangedAt=now;persist();
      if(!configured()||!sessionValid())return;
      clearTimeout(timer);timer=setTimeout(()=>sync(localState),1200);
    }
    async function start(getState){
      const local=getState();setBaseline(local);
      if(!configured()){emit('未配置','跨设备同步尚未启用。');return false;}
      if(!sessionValid()){
        try{await projectHeartbeat();emit('等待登录','同步服务已连接，请登录后同步个人数据。');}
        catch(error){emit('同步暂不可用',String(error.message||error));}
        return false;
      }
      const result=await sync(local);void flushGenerated();return result;
    }
    async function diagnose(){
      if(!configured()){emit('未配置','同步服务配置缺失，请更新应用后重试。');return false;}
      emit('检查中','正在检查项目、数据表和登录状态…');
      try{
        await projectHeartbeat();
        if(!sessionValid()){emit('等待登录','同步服务和数据表正常，请登录词间账号。');return true;}
        await heartbeat();emit('服务正常','同步服务、数据表和当前登录均正常，可以执行双向安全合并。');return true;
      }catch(error){meta.lastError=String(error.message||error);persist();emit(sessionValid()?'同步暂不可用':'等待登录',meta.lastError);return false;}
    }
    function saveConfig(input){
      const anonKey=String(input?.anonKey||'').trim();if(anonKey.length<20)throw new Error('匿名密钥格式不正确。请使用项目的 anon / publishable key。');
      clearSharedPages();config={url:cleanUrl(input?.url),anonKey};session=null;meta={...emptyMeta(),deviceId:meta.deviceId,tombstones:meta.tombstones||{}};write(CONFIG_KEY,config);write(SESSION_KEY,null);persist();emit('等待登录','项目资料已保存，请注册或登录。');
    }
    async function signUp(account,password){
      if(!String(password||''))throw new Error('请输入密码。');
      const email=accountEmail(account);
      emit('注册中','正在创建同步账号…');
      const data=await request('/auth/v1/signup',{method:'POST',body:JSON.stringify({email,password})},config.anonKey);
      meta.account=String(account).trim().toLowerCase();persist();
      if(data.access_token){clearSharedPages();session=data;write(SESSION_KEY,session);emit('已登录','账户已创建，可开始同步。');return true;}
      emit('等待管理员设置','请在 Supabase 项目中关闭“Confirm email”后重试注册。');return false;
    }
    async function signIn(account,password){
      if(!String(password||''))throw new Error('请输入密码。');
      const email=accountEmail(account);
      emit('登录中','正在验证同步账号…');
      const data=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})},config.anonKey);
      clearSharedPages();session=data;meta.account=String(account).trim().toLowerCase();write(SESSION_KEY,session);persist();emit('已登录','账号已连接。');return true;
    }
    async function changePassword(password){
      if(!sessionValid())throw new Error('请先登录同步账号。');
      if(!String(password||''))throw new Error('请输入新密码。');
      await request('/auth/v1/user',{method:'PUT',body:JSON.stringify({password})});
      emit('已同步','密码已更新。');return true;
    }
    function logout({clearProject=false}={}){
      const token=session?.access_token;clearSharedPages();session=null;write(SESSION_KEY,null);
      // 本机立即退出；有网络时同时请求服务端撤销当前会话，失败也不恢复本机登录。
      if(token&&configured()&&typeof fetcher==='function')fetcher(config.url+'/auth/v1/logout',{method:'POST',headers:headers(config,token)}).catch(()=>{});
      if(clearProject){config=null;write(CONFIG_KEY,null);}meta={...emptyMeta(),deviceId:meta.deviceId,tombstones:meta.tombstones||{}};persist();emit(clearProject?'未配置':'等待登录',clearProject?'已移除项目资料。':'已退出同步账号。');
    }
    const OUTBOX='cijian-generated-vocabulary-v1';let vocabJob=null,vocabMessage='生成记录先保存在本机，登录后归集。';
    const generatedFields=['meaning','pos','phonetic','definition','example','exampleTranslation','family','collocations','synonyms','morphologyPrompt','morphologyAnswer','synonymPrompt','synonymAnswer','transferPrompt','transferAnswer'];
    const vocabularyStatus=()=>({message:vocabMessage,pending:read(OUTBOX,[]).length,signedIn:sessionValid()});
    function queueGenerated(input,rows){
      const senses=rows.slice(0,4).map(row=>Object.fromEntries(generatedFields.filter(name=>typeof row[name]==='string').map(name=>[name,row[name]])));
      if(!input.word||!senses.length)return false;
      const item={word:C.key(input.word),senses,privateOnly:Boolean(input.context),owner:session?.user?.id||null};
      const queue=read(OUTBOX,[]),identity=JSON.stringify(item);
      if(!queue.some(existing=>JSON.stringify(existing)===identity))queue.push(item);
      if(!write(OUTBOX,queue)){vocabMessage='生成内容仍在 AI 缓存中，但待上传队列保存失败。';return false;}
      void flushGenerated();return true;
    }
    async function hash(value){
      const bytes=new TextEncoder().encode(value),digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
      return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
    }
    function vocabularyError(error){return /schema cache|does not exist|could not find.*table/i.test(error.message)?'共享词库尚未开通，需要在 Supabase 执行 supabase-vocabulary.sql。':error.message;}
    async function flushGenerated(){
      if(vocabJob)return vocabJob;
      if(!configured()||!sessionValid())return false;
      vocabJob=(async()=>{
        try{
          await refreshIfNeeded();const uid=session.user.id;
          while(session?.user?.id===uid){
            const item=read(OUTBOX,[]).find(entry=>!entry.owner||entry.owner===uid);if(!item)break;
            const generation=await hash(JSON.stringify([item.word,item.senses]));
            await request('/rest/v1/generated_vocab_private?on_conflict=user_id,generation_id',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify({generation_id:generation,user_id:uid,word:item.word,senses:item.senses})});
            if(!item.privateOnly){
              const entries=[];
              for(const sense of item.senses)entries.push({entry_id:await hash(JSON.stringify([item.word,sense])),word:item.word,content:sense,created_by:uid,quality:'ai_candidate'});
              await request('/rest/v1/shared_vocabulary?on_conflict=entry_id',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(entries)});
              clearSharedPages();
            }
            const identity=JSON.stringify(item),queue=read(OUTBOX,[]).filter(entry=>JSON.stringify(entry)!==identity);
            if(!write(OUTBOX,queue))throw new Error('云端已收到生成记录，本机待上传队列未能更新；重试会自动去重。');
          }
          vocabMessage='当前账号生成记录归集完成。';return true;
        }catch(error){vocabMessage=vocabularyError(error);return false;}
        finally{vocabJob=null;onStatus?.({...state});}
      })();return vocabJob;
    }
    async function vocabularyPage(term='',offset=0,{force=false}={}){
      const account=session?.user?.id;
      if(!account||!await refreshIfNeeded()||session?.user?.id!==account)throw new Error('请先登录词间账号，再浏览共享总词库。');
      const query=String(term).trim().toLowerCase();if(query&&!/^[a-z '-]{1,120}$/.test(query))throw new Error('请输入英文单词或短语。');
      const start=Math.max(0,Math.floor(Number(offset)||0)),key=JSON.stringify([account,query,start]);
      const cached=sharedPages.get(key);
      if(!force&&cached&&Date.now()-cached.time<300000){
        sharedPages.delete(key);sharedPages.set(key,cached);
        return cached;
      }
      if(pageRequests.has(key))return pageRequests.get(key);
      const version=pageVersion;
      // 多取一行判断是否还有下一页，正好 40 条也不会出现空白尾页。
      const params=new URLSearchParams({select:'entry_id,word,content,quality,created_at',order:'word.asc,entry_id.asc',limit:'41',offset:String(start)});
      if(query)params.set('word','ilike.'+query+'*');
      const job=(async()=>{
        let rows;
        try{rows=await request('/rest/v1/shared_vocabulary?'+params,{method:'GET',cache:'no-store'})}
        catch(error){throw new Error(vocabularyError(error))}
        if(session?.user?.id!==account)throw new Error('账号已切换，请重新查询。');
        if(!Array.isArray(rows))throw new Error('共享词库暂时不可用，请稍后重试。');
        const result={rows:rows.slice(0,40),more:rows.length>40,time:Date.now()};
        if(version===pageVersion){
          sharedPages.delete(key);sharedPages.set(key,result);
          if(sharedPages.size>6)sharedPages.delete(sharedPages.keys().next().value);
        }
        return result;
      })();
      pageRequests.set(key,job);
      try{return await job}finally{if(pageRequests.get(key)===job)pageRequests.delete(key)}
    }
    async function searchVocabulary(term='',offset=0){return (await vocabularyPage(term,offset)).rows}
    async function reportRequest(path,options){
      if(!await refreshIfNeeded())throw Error('请先在数据与设置中登录词间账号。');
      const owner=session.user.id;
      try{
        const result=await request('/rest/v1/cijian_reports'+path,{cache:'no-store',...options});
        if(session?.user?.id!==owner)throw Error('账号已切换，请重新打开。');
        return result;
      }catch(e){
        if(e.status===409)throw Error('相同问题已提交，请在「我的反馈」查看进度。');
        if(e.status===404)throw Error('反馈服务暂未开通，请稍后重试。');
        throw e;
      }
    }
    const submitReport=({word,kind,category,question,issue})=>reportRequest('',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({word,kind,category,question,issue})});
    const myReports=()=>reportRequest('?select=word,kind,category,created_at,status,reply,question,issue&order=created_at.desc&limit=50',{method:'GET'});
    return {submitReport,myReports,configured:()=>configured(),status:()=>({...state,configured:configured(),managed:Boolean(builtIn),signedIn:sessionValid(),projectUrl:config?.url||'',account:meta.account||'',lastError:meta.lastError||'',lastSeenAt:Number(meta.lastSeenAt)||0}),saveConfig,signUp,signIn,changePassword,logout,start,diagnose,sync,uploadLocal,downloadRemote,markLocalChange,heartbeat,projectHeartbeat,merge,queueGenerated,flushGenerated,vocabularyStatus,searchVocabulary,vocabularyPage};
  }
  return {create,merge,cleanUrl};
});
