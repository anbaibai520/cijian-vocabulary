/*
 * 正式网页使用 Cloudflare D1。旧版 WebView 和独立项目保留原同步适配器。
 *
 * 设计原则：本机保存永远先完成；云端只复制已经落盘的数据，网络失败绝不阻塞背词。
 * 这里仅使用 Supabase 的 anon key 和用户 access token；service_role key 绝不能放进 APK。
 */
(function(root,factory){
  const api=factory(root.VocabCore,root.localStorage,root.fetch?.bind(root),root.CijianSupabaseConfig,root.CijianWorkerUrl,root.location?.origin==='https://anbaibai520.github.io'?(root.CijianD1||(()=>async()=>{throw Error('请刷新网页后重试。')})):null);
  if(typeof module==='object'&&module.exports)module.exports=factory;
  else root.VocabCloudSync=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(C,storage,fetcher,bundledConfig,workerUrl,independent){
  'use strict';
  const CONFIG_KEY='wordspace-supabase-config-v1',SESSION_KEY='wordspace-supabase-session-v1',META_KEY='wordspace-supabase-meta-v1';
  const TABLE='learning_states';
  const emptyMeta=()=>({deviceId:C?.uid?.()||`device-${Date.now()}`,lastRevision:'',dirty:false,lastSeenAt:0,lastError:'',localChangedAt:0,tombstones:{}});
  const profile=globalThis.VocabProfile;
  const scoped=key=>profile&&(key===META_KEY||key==='cijian-generated-vocabulary-v1')?profile.key(key):key;
  const read=(key,fallback)=>{try{const raw=storage?.getItem(scoped(key));return raw?JSON.parse(raw):fallback;}catch{return fallback;}};
  const write=(key,value)=>{try{storage?.setItem(scoped(key),JSON.stringify(value));return true;}catch{return false;}};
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
    // 分题型独立合并。答题时间比整词 updatedAt 更精确，避免拼写覆盖词义。
    const last=new Map();
    for(const source of [local,remote]){
      const times=new Map();
      for(const l of source.logs){const k=l.wordId+':'+l.type;times.set(k,Math.max(times.get(k)||0,l.time));}
      for(const word of source.words)last.set(word,times);
    }
    function combine(a,b){
      // 用户主动重置成待安排时，不能从另一设备复活旧进度。
      if(a.introducedAt===null&&a.updatedAt>b.updatedAt&&!Object.values(a.review||{}).some(r=>r.attempts))return a;
      const review={...a.review};
      for(const [type,r] of Object.entries(b.review||{})){
        const at=last.get(a).get(a.id+':'+type)||0,bt=last.get(b).get(b.id+':'+type)||0;
        if(!review[type]||bt>at||(bt===at&&r.attempts>review[type].attempts))review[type]=r;
      }
      const first=[a.introducedAt,b.introducedAt].filter(Number.isFinite);
      return {...a,review,introducedAt:first.length?Math.min(...first):a.introducedAt};
    }
    const byWord=new Map(),idMap=new Map();
    for(const word of [...remote.words,...local.words]){
      const key=C.key(word.word),previous=byWord.get(key),deletedAt=Number(tombstones[key]||0),changedAt=Number(word.updatedAt||word.createdAt||0);
      if(deletedAt>=changedAt)continue;
      if(!previous||changedAt>=Number(previous.updatedAt||previous.createdAt||0)){
        if(previous)idMap.set(previous.id,word.id);
        byWord.set(key,previous?combine(word,previous):word);
      }else {idMap.set(word.id,previous.id);byWord.set(key,combine(previous,word));}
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
    const direct=independent?.(fetcher,builtIn);
    let useParts=false;
    const storedConfig=read(CONFIG_KEY,null),configChanged=Boolean(builtIn&&storedConfig&&(storedConfig.url!==builtIn.url||storedConfig.anonKey!==builtIn.anonKey));
    // 正式版已内置词间服务时，旧版遗留的手动配置不能继续覆盖它。否则界面显示
    // “受管理”，实际请求却仍发往旧项目，用户也没有入口修正。
    let config=builtIn||storedConfig,session=read(SESSION_KEY,null),meta={...emptyMeta(),...read(META_KEY,{})},timer=null,busy=false,syncing=null,lastLocalWords=new Map();
    if(builtIn)write(CONFIG_KEY,builtIn);
    const needsMove=direct&&session&&!/^cj2_[0-9a-f]{64}$/.test(session.access_token);
    if(needsMove){session=null;write(SESSION_KEY,null);if(profile?.changed())profile.restart();}
    if(configChanged){session=null;write(SESSION_KEY,null);meta={...emptyMeta(),deviceId:meta.deviceId,tombstones:meta.tombstones||{}};write(META_KEY,meta);}
    if(!meta.tombstones||typeof meta.tombstones!=='object'||Array.isArray(meta.tombstones))meta.tombstones={};
    const state={phase:'未配置',message:'尚未连接 Supabase',account:read(META_KEY,{})?.account||'',lastSyncAt:0};
    const emit=(phase,message='')=>{state.phase=phase;state.message=message;onStatus?.({...state});};
    const persist=()=>write(META_KEY,meta);
    const setBaseline=value=>{lastLocalWords=new Map(value.words.map(word=>[C.key(word.word),word]));};
    const configured=()=>Boolean(!globalThis.VocabProfileBlocked&&config?.url&&config?.anonKey);
    // 共享词库页只存在内存中，账号、项目或共享内容发生变化就让旧请求失效。
    const sharedPages=new Map(),pageRequests=new Map();
    let pageVersion=0;
    function clearSharedPages(){pageVersion++;sharedPages.clear();pageRequests.clear()}
    const sessionValid=()=>Boolean(session?.access_token&&session?.user?.id&&!profile?.changed());
    // 会话纪元隔离退出前的慢请求。设备内的写入序号与云端 revision 分开处理。
    let libraryPass=null,libraryWait=null,skipMirrorUntil=0;
    let epoch=0,refreshing=null,changes=0,latest=null;
    let copyTimer,copyRevision='',retryCopyAt=0;
    const canCopy=()=>!direct&&builtIn?.url==='https://asobgamffdqworpfhuja.supabase.co'&&config?.url===builtIn.url&&
      workerUrl==='https://cijian-api.cijian-vocabulary.workers.dev'&&Date.now()>=retryCopyAt;
    function invalidate(){
      clearTimeout(copyTimer);copyRevision='';retryCopyAt=0;
      useParts=false;epoch++;libraryPass=libraryWait=null;skipMirrorUntil=0;clearTimeout(timer);refreshing=null;latest=null;clearSharedPages();
    }
    function checkSession(generation){
      if(generation!==epoch||!sessionValid())throw new Error('登录状态已变化，请重新同步。');
    }
    const clearExpiredSession=()=>{invalidate();session=null;if(!profile?.changed())write(SESSION_KEY,null);if(profile?.changed())profile.restart();emit('等待登录','登录已过期，请重新登录。你的本机词库没有被删除。');};
    async function request(path,options={},token=session?.access_token){
      if(!configured())throw new Error('请先保存 Supabase 项目地址和匿名密钥。');
      if(typeof fetcher!=='function')throw new Error('当前环境不支持联网同步。');
      let response;try{response=direct?await direct(path,{signal:globalThis.AbortSignal?.timeout?.(30000),...options},token):await fetcher(config.url+path,{cache:'no-store',signal:globalThis.AbortSignal?.timeout?.(30000),...options,headers:{...headers(config,token,options.headers||{}),...(options.headers||{})}});}
      catch(error){throw new Error(error.name==='TimeoutError'?'同步请求超时，本机数据已保留。':'无法连接词间同步服务，请检查网络后重试。');}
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
      if(!session.refresh_token){clearExpiredSession();return false;}
      // 多个读取并行启动时只刷新一次，迟到的响应不得恢复已退出账号。
      if(refreshing)return refreshing;
      const generation=epoch;
      const job=(async()=>{
        try{
          const data=await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})},config.anonKey);
          checkSession(generation);
          if(!data?.access_token||(data.user&&data.user.id!==session.user.id))throw new Error('登录状态异常，请重新登录。');
          session={...data,user:data.user||session.user};write(SESSION_KEY,session);return true;
        }catch(error){
          if(generation===epoch&&[400,401].includes(error.status)){clearExpiredSession();throw new Error('登录已过期，请重新登录。');}
          throw error;
        }
      })();
      refreshing=job;
      try{return await job}finally{if(refreshing===job)refreshing=null}
    }
    async function heartbeat(){
      const generation=epoch;
      if(!await refreshIfNeeded())return false;
      checkSession(generation);
      let user;
      try{user=await request('/auth/v1/user',{method:'GET'})}
      catch(error){if(generation===epoch&&error.status===401){clearExpiredSession();throw new Error('登录已过期，请重新登录。');}throw error}
      checkSession(generation);
      if(user?.id!==session.user.id)throw new Error('账号状态不一致，请重新登录。');
      useParts=!!direct&&user.parts===1&&!!globalThis.crypto?.subtle;
      session.user=user;write(SESSION_KEY,session);meta.lastSeenAt=Date.now();persist();return true;
    }
    async function projectHeartbeat(){
      // 未登录也做一次受 RLS 保护的空查询；不会读取任何用户资料。
      if(direct){const info=await request('/status');if(!info?.ready)throw Error('新同步服务初始化中。');meta.lastSeenAt=Date.now();persist();return true}
      await request(`/rest/v1/${TABLE}?select=user_id&limit=0`,{method:'GET'},config.anonKey);
      meta.lastSeenAt=Date.now();persist();return true;
    }
    // 只有官方服务能接收单用途凭证。Worker 先向主库核对账号和版本，再读取副本。
    // 写入始终走主库的条件更新。刷新失败仅暂时停用副本，不能影响同步结果。
    async function personalCopy(refresh=false){
      const generation=epoch;
      if(!canCopy()||!sessionValid())return null;
      try{
        const ticket=await request('/rest/v1/rpc/cijian_bridge_ticket',{method:'POST',body:JSON.stringify({p:'snapshot'}),
          redirect:'error',signal:globalThis.AbortSignal?.timeout?.(4500)});
        checkSession(generation);
        if(typeof ticket!=='string'||!/^[a-f0-9-]{36}$/.test(ticket))throw Error();
        const response=await fetcher(workerUrl+(refresh?'/snapshot/refresh':'/snapshot'),{
          method:refresh?'POST':'GET',headers:{Authorization:'Bearer '+ticket},credentials:'omit',
          redirect:'error',cache:'no-store',signal:globalThis.AbortSignal?.timeout?.(8500)});
        if(!response.ok)throw Error();
        const row=await response.json();
        checkSession(generation);
        if(!['d1','supabase'].includes(row?.source)||typeof row.revision!=='string'||!row.revision)throw Error();
        if(!refresh){
          if(!row.tombstones||typeof row.tombstones!=='object'||Array.isArray(row.tombstones)||
             !Object.values(row.tombstones).every(Number.isFinite))throw Error();
          const state=C.validateBackup(row.state);
          if(state.logs.length!==row.state.logs.length)throw Error();
          copyRevision=row.revision;
          return {revision:row.revision,tombstones:row.tombstones,state};
        }
        copyRevision=row.revision;
      }catch{
        if(generation===epoch)retryCopyAt=Date.now()+60000;
      }
      return null;
    }
    function scheduleCopy(revision){
      clearTimeout(copyTimer);
      if(!canCopy()||copyRevision===revision)return;
      const generation=epoch;
      copyTimer=setTimeout(()=>{
        if(generation===epoch&&revision===meta.lastRevision&&!meta.dirty)void personalCopy(true);
      },1200);
    }
    // 块边界按记录数固定。仅在某块太大时对该块二分，避免改一个词导致后续数据全部重传。
    const postPart=(path,data)=>request('/sync/'+path,{method:'POST',body:JSON.stringify(data)});
    async function splitBackup(value){
      const clean=C.compactState(value),parts=new Map(),encoder=new TextEncoder();
      let total=0;
      async function add(kind,rows){
        const data={kind,rows},raw=JSON.stringify(data),bytes=encoder.encode(raw).length;
        if(bytes>250000){
          if(rows.length===1)throw Error('单条数据过大，请先导出备份。');
          const half=Math.ceil(rows.length/2);
          await add(kind,rows.slice(0,half));await add(kind,rows.slice(half));return;
        }
        total+=bytes;
        if(total>8388608||parts.size>=128)throw Error('已超过分块备份容量，请导出本机备份。');
        const key=await hash(raw);
        if(parts.has(key))throw Error('检测到完全重复的记录块，已停止覆盖。');
        parts.set(key,data);
      }
      for(const [kind,count] of [['words',256],['logs',800]]){
        for(let i=0;i<clean[kind].length;i+=count)await add(kind,clean[kind].slice(i,i+count));
      }
      return parts;
    }
    async function transfer(keys,action,phase,generation){
      let done=0;
      for(let i=0;i<keys.length;i+=3){
        checkSession(generation);
        emit(phase,'已完成 '+done+' / '+keys.length+' 块，完成校验前保留原有备份。');
        const batch=await Promise.allSettled(keys.slice(i,i+3).map(action));
        checkSession(generation);
        const failure=batch.find(r=>r.status==='rejected');if(failure)throw failure.reason;
        done+=batch.length;
      }
    }
    async function pushParts(value,previous,tombstones,revision){
      const generation=epoch,parts=await splitBackup(value),keys=[...parts.keys()];
      checkSession(generation);
      const check=await postPart('check',{parts:keys});
      if(!Array.isArray(check?.missing)||check.missing.some(k=>!parts.has(k)))throw Error('云端分块列表异常。');
      await transfer(check.missing,async key=>{
        const result=await postPart('part?key='+key,parts.get(key));
        if(result?.digest!==key)throw Error('上传校验失败，已保留原备份。');
      },'上传中',generation);
      checkSession(generation);emit('校验中','分块已就绪，正在确认云端版本…');
      const result=await postPart('commit',{revision,previous:previous||null,parts:keys,plan:value.plan,tombstones,
        words:value.words.length,events:value.logs.length});
      if(previous&&Array.isArray(result)&&!result.length)return null;
      if(result?.length!==1||result[0]?.revision!==revision)throw Error('未收到完整备份的确认，请重新同步。');
      return revision;
    }
    async function loadParts(row,local,generation){
      if(!Array.isArray(row.parts)||row.parts.length>128||row.parts.some(k=>!/^[0-9a-f]{64}$/.test(k))||
         new Set(row.parts).size!==row.parts.length)throw Error('云端分块目录无效。');
      let blocks=new Map();
      if(local)try{blocks=await splitBackup(local);}catch{/* 本地缓存过大时仍允许主动下载 */}
      await transfer(row.parts.filter(k=>!blocks.has(k)),async key=>{
        const block=await request('/sync/part?key='+key,{method:'GET'});
        if(!['words','logs'].includes(block?.kind)||!Array.isArray(block.rows)||await hash(JSON.stringify(block))!==key)
          throw Error('下载校验失败，已保留本机数据。');
        blocks.set(key,block);
      },'下载中',generation);
      const state={version:1,plan:row.plan,words:[],logs:[]};
      for(const key of row.parts){const block=blocks.get(key);state[block.kind].push(...block.rows);}
      return state;
    }
    async function readRemote(versionOnly=false,local){
      const ownerEpoch=epoch;
      if(!versionOnly&&canCopy()){
        const generation=epoch;
        const copy=await personalCopy();
        checkSession(generation);
        if(copy)return copy;
      }
      const uid=encodeURIComponent(session.user.id);
      const fields=versionOnly?'revision':'revision,state,tombstones,updated_at';
      const rows=await request(useParts&&!versionOnly?'/sync/manifest':'/rest/v1/'+TABLE+'?select='+fields+'&user_id=eq.'+uid,{method:'GET'});
      // 格式错误不能当作「新账号」，否则可能把空词库写回服务器。
      if(!Array.isArray(rows)||rows.length>1)throw new Error('云端同步响应异常，已停止写入。');
      // 新账号还没有可复制的版本。完成首份主库写入后即可在后台创建副本。
      if(!rows.length){retryCopyAt=0;return null;}
      const row=rows[0];
      if(!row||typeof row.revision!=='string'||!row.revision)throw new Error('云端版本信息不完整，已停止写入。');
      if(versionOnly)return {revision:row.revision};
      if(useParts&&row.parts)row.state=await loadParts(row,local,ownerEpoch);
      return {revision:row.revision,tombstones:row.tombstones&&typeof row.tombstones==='object'?row.tombstones:{},state:C.validateBackup(row.state)};
    }
    // 由数据库在同一条 UPDATE 内比较旧版本并写入。首次创建依靠 user_id 唯一约束。
    // 不允许退回到无条件 upsert。更新没有命中记录时必须重新读取再合并。
    async function push(value,previous,tombstones){
      const revision=C.uid(),uid=session.user.id;
      const params=new URLSearchParams({select:'revision'});
      const body={revision,state:direct&&value.words.length>=300?C.compactState(value):value,tombstones,updated_at:new Date().toISOString()};
      if(previous){
        params.set('user_id','eq.'+uid);params.set('revision','eq.'+previous);
      }else body.user_id=uid;
      let rows;
      try{
        if(useParts&&(value.words.length>=300||value.logs.length>=800||JSON.stringify(body).length>=320000))
          return await pushParts(value,previous,tombstones,revision);
        rows=await request('/rest/v1/'+TABLE+'?'+params,{method:previous?'PATCH':'POST',
          headers:{Prefer:'return=representation'},body:JSON.stringify(body)});
      }catch(err){
        if(!previous&&err.status===409)return null;
        if(err.status===413)throw Error('词库与练习记录超过当前单份云备份容量。本机内容已保留，请先在「数据与设置」导出 JSON 备份。');
        throw err;
      }
      if(previous&&Array.isArray(rows)&&!rows.length)return null;
      if(!Array.isArray(rows)||rows.length!==1||rows[0]?.revision!==revision)throw new Error('服务未确认写入，本机数据已保留，请重新同步。');
      return revision;
    }
    function accepted(value,revision,tombstones,message,phase='已同步'){
      clearTimeout(timer);latest=null;setBaseline(value);
      meta.lastPlanLimit=value.plan?.newPerDay;
      meta.tombstones=tombstones;meta.lastRevision=revision;meta.dirty=false;meta.lastError='';
      persist();scheduleCopy(revision);state.lastSyncAt=Date.now();emit(phase,message);return true;
    }
    const conflictMessage='另一台设备正在更新，请稍后再同步。本机数据已保留。';
    async function sync(localState,{manual=false}={}){
      if(syncing)return syncing;
      if(busy){emit('同步中','正在完成另一个同步操作，请稍后查看结果。');return false;}
      if(!configured()){emit('未配置','尚未填写 Supabase 项目资料。');return false;}
      if(!sessionValid()){emit('等待登录','请先登录同步账号。');return false;}
      const generation=epoch;
      syncing=(async()=>{
        busy=true;emit('同步中','正在核对本机和云端数据…');
        try{
          await heartbeat();checkSession(generation);
          for(let attempt=0;attempt<3;attempt++){
            const version=changes,local=latest||localState;
            const fast=!manual&&!!meta.lastRevision&&!attempt;
            let remote=await readRemote(fast,local);
            checkSession(generation);
            if(version!==changes)continue;
            const same=remote&&remote.revision===meta.lastRevision;
            if(fast&&remote&&!same){
              remote=await readRemote(false,local);checkSession(generation);
              if(version!==changes)continue;
            }
            if(same&&!meta.dirty&&(!manual||direct&&JSON.stringify(remote.state)===JSON.stringify(local)))return accepted(local,remote.revision,meta.tombstones,'本机与云端一致。');
            let next=local,tombstones=meta.tombstones,apply=false;
            if(remote&&(!same||manual)){
              tombstones={...meta.tombstones};
              for(const [key,time] of Object.entries(remote.tombstones))tombstones[key]=Math.max(Number(time)||0,Number(tombstones[key])||0);
              if(!meta.dirty&&(!local.words.length&&!local.logs.length||meta.lastRevision&&!same)){
                onRemoteState?.(remote.state);
                return accepted(remote.state,remote.revision,tombstones,'已获取另一台设备的新数据。');
              }
              next=merge(local,remote.state,tombstones);
            // 本机只答题、另一台设备改了计划时，同步对方的新额度。
            if(Number.isInteger(meta.lastPlanLimit)&&local.plan?.newPerDay===meta.lastPlanLimit)
              next.plan.newPerDay=remote.state.plan.newPerDay;
            apply=true;
            }
            const revision=await push(next,remote?.revision,tombstones);
            checkSession(generation);
            if(!revision||version!==changes)continue;
            // 确认数据库已保存并且本机没有继续答题之后才应用合并结果。
            if(apply)onRemoteState?.(next);
            return accepted(next,revision,tombstones,!remote?'已建立云端首份备份。':apply?'词条和练习记录已合并。':'本机修改已同步。');
          }
          throw new Error(conflictMessage);
        }catch(error){
          if(generation===epoch){
            meta.lastError=String(error.message||error);persist();emit('同步暂不可用',meta.lastError);
          }
          return false;
        }finally{busy=false;syncing=null}
      })();return syncing;
    }
    // 用户明确选择单向覆盖时也要检查操作期间有无新变更。冲突时不能擅自改作双向合并。
    async function uploadLocal(localState){
      if(busy)throw new Error('同步正在进行，请稍后再试。');
      if(!configured()||!sessionValid())throw new Error('请先登录同步账号。');
      const generation=epoch,version=changes;
      busy=true;emit('上传中','正在用本机数据更新云端副本…');
      try{
        const value=C.validateBackup(localState);
        await heartbeat();checkSession(generation);
        const remote=await readRemote(true);checkSession(generation);
        if(version!==changes)throw new Error('本机数据有更新，请重新上传。');
        const revision=await push(value,remote?.revision,meta.tombstones);
        checkSession(generation);
        if(!revision)throw new Error(conflictMessage);
        if(version!==changes)throw new Error('本机又有新进度，请再同步一次。');
        return accepted(value,revision,meta.tombstones,'云端已更新为本机当前数据。','已上传');
      }catch(error){if(generation===epoch){meta.lastError=String(error.message||error);persist();emit('上传失败',meta.lastError)}throw error}
      finally{busy=false}
    }
    async function downloadRemote(saveLocal){
      if(busy)throw new Error('同步正在进行，请稍后再试。');
      if(!configured()||!sessionValid())throw new Error('请先登录同步账号。');
      const generation=epoch,version=changes;
      busy=true;emit('下载中','正在读取云端数据…');
      try{
        await heartbeat();checkSession(generation);
        const remote=await readRemote();checkSession(generation);
        if(!remote)throw new Error('云端还没有可下载的数据。');
        if(version!==changes)throw new Error('本机有新进度，已取消覆盖，请先双向合并。');
        saveLocal?.(remote.state);
        accepted(remote.state,remote.revision,remote.tombstones,'已取得云端数据。','已下载');return remote.state;
      }catch(error){if(generation===epoch){meta.lastError=String(error.message||error);persist();emit('下载失败',meta.lastError)}throw error}
      finally{busy=false}
    }
    function markLocalChange(localState){
      changes++;latest=localState;
      const now=Date.now(),nextWords=new Map(localState.words.map(word=>[C.key(word.word),word]));
      for(const [key,word] of lastLocalWords)if(!nextWords.has(key))meta.tombstones[key]=Math.max(Number(meta.tombstones[key])||0,now,Number(word.updatedAt||0)+1);
      for(const [key,word] of nextWords)if(Number(word.updatedAt||word.createdAt||0)>Number(meta.tombstones[key]||0))delete meta.tombstones[key];
      lastLocalWords=nextWords;meta.dirty=true;meta.localChangedAt=now;persist();
      if(!configured()||!sessionValid())return;
      clearTimeout(timer);
      const generation=epoch;
      const run=()=>{
        if(generation!==epoch||!meta.dirty||!latest)return;
        if(busy){timer=setTimeout(run,1200);return}
        void sync(latest);
      };
      timer=setTimeout(run,1200);
    }
    async function start(getState){
      const local=getState();latest=local;setBaseline(local);
      if(!configured()){emit('未配置','跨设备同步尚未启用。');return false;}
      if(!sessionValid()){
        try{await projectHeartbeat();emit('等待登录',needsMove?'同步服务已升级，用原账号登录即可迁移词库和进度。':'同步服务已连接，请登录后同步个人数据。');}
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
      invalidate();config={url:cleanUrl(input?.url),anonKey};session=null;meta={...emptyMeta(),deviceId:meta.deviceId,tombstones:meta.tombstones||{}};write(CONFIG_KEY,config);write(SESSION_KEY,null);persist();emit('等待登录','项目资料已保存，请注册或登录。');
    }
    function activate(data,account){
      if(!data?.user?.id||!data?.access_token||profile?.changed())throw Error('登录状态已变化，请刷新后重试。');
      if(profile){
        const name=profile.key(META_KEY,'u:'+data.user.id);
        const prior=JSON.parse(storage.getItem(name)||'null');
        storage.setItem(name,JSON.stringify({...emptyMeta(),...prior,account}));
      }
      if(!write(SESSION_KEY,data))throw Error('无法保存登录状态，请检查浏览器存储空间。');
      invalidate();session=data;
      // 只给新身份的命名空间写入用户名，保留原有同步版本和删除记录。
      if(profile?.changed())return;
      if(meta.account&&meta.account!==account)meta=emptyMeta();
      meta.account=account;persist();
    }
    async function signUp(account,password){
      if(!String(password||''))throw new Error('请输入密码。');
      const email=accountEmail(account);
      emit('注册中','正在创建同步账号…');
      const data=await request('/auth/v1/signup',{method:'POST',body:JSON.stringify({email,password})},config.anonKey);
      if(data.access_token){activate(data,String(account).trim().toLowerCase());emit('已登录','账户已创建，可开始同步。');return true;}
      emit('等待管理员设置','请在 Supabase 项目中关闭“Confirm email”后重试注册。');return false;
    }
    async function signIn(account,password){
      if(!String(password||''))throw new Error('请输入密码。');
      const email=accountEmail(account);
      emit('登录中','正在验证同步账号…');
      const data=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})},config.anonKey);
      activate(data,String(account).trim().toLowerCase());emit('已登录','账号已连接。');return true;
    }
    async function changePassword(password){
      if(!sessionValid())throw new Error('请先登录同步账号。');
      if(!String(password||''))throw new Error('请输入新密码。');
      await request('/auth/v1/user',{method:'PUT',body:JSON.stringify({password})});
      emit('已同步','密码已更新。');return true;
    }
    function logout({clearProject=false}={}){
      const token=session?.access_token;invalidate();session=null;if(!profile?.changed())write(SESSION_KEY,null);
      // 本机立即退出；有网络时同时请求服务端撤销当前会话，失败也不恢复本机登录。
      if(direct&&token)void direct('/auth/v1/logout',{method:'POST'},token).catch(()=>{});
      else if(token&&configured()&&typeof fetcher==='function')fetcher(config.url+'/auth/v1/logout',{method:'POST',headers:headers(config,token)}).catch(()=>{});
      if(clearProject){config=null;write(CONFIG_KEY,null);}meta={...emptyMeta(),deviceId:meta.deviceId};if(!profile)persist();emit(clearProject?'未配置':'等待登录',clearProject?'已移除项目资料。':'已退出同步账号。');
    }
    const OUTBOX='cijian-generated-vocabulary-v1';let vocabJob=null,vocabMessage='生成记录先保存在本机，登录后归集。';
    const generatedFields=['meaning','pos','phonetic','definition','example','exampleTranslation','family','collocations','synonyms','morphologyPrompt','morphologyAnswer','synonymPrompt','synonymAnswer','transferPrompt','transferAnswer'];
    const vocabularyStatus=()=>({message:vocabMessage,pending:read(OUTBOX,[]).filter(item=>!item.owner||item.owner===session?.user?.id).length,signedIn:sessionValid()});
    function queueGenerated(input,rows){
      const senses=rows.slice(0,4).map(row=>Object.fromEntries(generatedFields.filter(name=>typeof row[name]==='string').map(name=>[name,row[name]])));
      if(!input.word||!senses.length)return false;
      const item={word:C.key(input.word),senses,privateOnly:Boolean(input.context||input.meaning),owner:session?.user?.id||null};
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
    // 仅发送当前账号的队列。私有记录全部保存，只有通用候选可以进入共享表。
    async function saveGenerated(batch,uid,generation){
      const personal=[],shared=new Map();
      for(const item of batch){
        const id=await hash(JSON.stringify([item.word,item.senses]));
        personal.push({generation_id:id,user_id:uid,word:item.word,senses:item.senses});
        if(item.privateOnly!==false)continue;
        for(const sense of item.senses){
          const entry_id=await hash(JSON.stringify([item.word,sense]));
          shared.set(entry_id,{entry_id,word:item.word,content:sense,created_by:uid,quality:'ai_candidate'});
        }
      }
      const send=async(path,items)=>{
        checkSession(generation);
        await request('/rest/v1/'+path,{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(items)});
        checkSession(generation);
      };
      // 两张表都确认后再移出队列。断网重发由两表的唯一约束去重。
      await send('generated_vocab_private?on_conflict=user_id,generation_id',personal);
      if(shared.size){
        await send('shared_vocabulary?on_conflict=entry_id',[...shared.values()]);
        clearSharedPages();
      }
      const saved=new Set(batch.map(item=>JSON.stringify(item)));
      const remaining=read(OUTBOX,[]).filter(entry=>!saved.has(JSON.stringify(entry)));
      if(!write(OUTBOX,remaining))throw new Error('云端已收到生成记录，本机队列未能更新，重试会自动去重。');
    }
    async function flushGenerated(){
      if(vocabJob?.generation===epoch)return vocabJob.task;
      if(!configured()||!sessionValid())return false;
      const generation=epoch,uid=session.user.id;
      const task=(async()=>{
        try{
          if(!await refreshIfNeeded())return false;
          checkSession(generation);
          // 在首个网络写入之前绑定未登录时生成的记录，避免失败后由另一账号重发。
          const queue=read(OUTBOX,[]);
          if(queue.some(q=>!q.owner)){
            for(const item of queue)if(!item.owner)item.owner=uid;
            if(!write(OUTBOX,queue))throw new Error('待上传队列无法保存，本次未发送。');
          }
          const held=new Set();
          for(;;){
            checkSession(generation);
            const batch=read(OUTBOX,[]).filter(entry=>entry.owner===uid&&!held.has(JSON.stringify(entry))).slice(0,10);
            if(!batch.length)break;
            try{await saveGenerated(batch,uid,generation)}
            catch(error){
              // 单项格式或大小异常时拆分，防止一条记录阻塞整批。网络、限流等错误立即停止。
              if(![400,413,422].includes(error.status))throw error;
              for(const item of batch){
                try{await saveGenerated([item],uid,generation)}
                catch(err){
                  if(![400,413,422].includes(err.status))throw err;
                  held.add(JSON.stringify(item));
                }
              }
            }
          }
          vocabMessage=held.size?'有 '+held.size+' 条生成记录格式或大小异常，已保留待重试。':'当前账号生成记录归集完成。';
          return !held.size;
        }catch(error){if(generation===epoch)vocabMessage=vocabularyError(error);return false}
        finally{
          if(vocabJob?.generation===generation)vocabJob=null;
          if(generation===epoch)onStatus?.({...state});
        }
      })();
      vocabJob={task,generation};return task;
    }
    // 不转发 Supabase 登录态。只让指定 Worker 在十分钟内读取当前项目的共享词条。
    async function replicaPage(prefix,offset,generation){
      if(!builtIn||builtIn.url!=='https://asobgamffdqworpfhuja.supabase.co'||
        workerUrl!=='https://cijian-api.cijian-vocabulary.workers.dev'||Date.now()<skipMirrorUntil)return null;
      try{
        if(!libraryPass||libraryPass.until<Date.now()){
          const started=Date.now();
          const pending=libraryWait??=request('/rest/v1/rpc/cijian_library_ticket',{method:'POST',body:'{}',signal:globalThis.AbortSignal?.timeout?.(4500)});
          let value;
          try{value=await pending}finally{if(libraryWait===pending)libraryWait=null}
          checkSession(generation);
          if(typeof value!=='string'||!(/^[0-9a-f-]{36}$/.test(value)))throw Error();
          libraryPass={value,until:started+540000};
        }
        const response=await fetcher(workerUrl+'/library?'+new URLSearchParams({prefix,offset}),{
          method:'GET',headers:{Authorization:'Bearer '+libraryPass.value},cache:'no-store',credentials:'omit',
          redirect:'error',signal:globalThis.AbortSignal?.timeout?.(7500)
        });
        if(!response.ok)throw Error();
        const data=await response.json();
        if(!['d1','supabase'].includes(data?.source)||!Array.isArray(data.rows)||data.rows.length>41||
           data.rows.some(r=>!r?.word||!r.content||!r.entry_id))throw Error();
        return data.rows;
      }catch{
        checkSession(generation);
        libraryPass=null;skipMirrorUntil=Date.now()+60000;
        return null;
      }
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
        const generation=epoch;
        try{
          rows=direct?null:await replicaPage(query,start,generation);
          checkSession(generation);
          if(!rows)rows=await request('/rest/v1/shared_vocabulary?'+params,{method:'GET',cache:'no-store'});
          checkSession(generation);
        }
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
    async function support(update){
      if(!direct||!sessionValid())throw Error('请先登录新版账号。');
      const generation=epoch;
      const data=await request('/support',update?{method:'POST',body:JSON.stringify(update)}:{method:'GET'});
      checkSession(generation);return data;
    }
    function generateForAccount(code,input,signal){
      if(!direct||!sessionValid())return null;
      return fetcher('https://cijian-api.cijian-vocabulary.workers.dev/generate',{method:'POST',redirect:'error',credentials:'omit',
        signal,headers:{Authorization:'Bearer '+code,'Content-Type':'application/json','X-Cijian-Session':session.access_token},body:JSON.stringify(input)});
    }
    return {support:direct?support:null,generateForAccount,submitReport,myReports,configured:()=>configured(),status:()=>({...state,configured:configured(),managed:Boolean(builtIn),signedIn:sessionValid(),projectUrl:direct?workerUrl+'/v2':config?.url||'',account:meta.account||'',lastError:meta.lastError||'',lastSeenAt:Number(meta.lastSeenAt)||0}),saveConfig,signUp,signIn,changePassword,logout,start,diagnose,sync,uploadLocal,downloadRemote,markLocalChange,heartbeat,projectHeartbeat,merge,queueGenerated,flushGenerated,vocabularyStatus,searchVocabulary,vocabularyPage};
  }
  return {create,merge,cleanUrl};
});
