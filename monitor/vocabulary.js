// 仅在当前页面存放会话。浏览器直接连接项目，不把词条、用户统计和凭据交给本机监控服务。
(()=>{
  const el=id=>document.getElementById(id),text=(id,s)=>el(id).textContent=s;
  let direct=null;
  let project,session=null,mode='home',request,expiry,returnTo='words';
  const limit=30,show=x=>x??'—',stamp=x=>x?new Date(x).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
  const safe=(tag,value,cls='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=show(value);return n};
  // 按页面隔离数据和在途请求。切换页签只改变可见性，离开会话才销毁状态。
  const ttl={words:300000,people:60000,reports:60000};
  const fresh=()=>({rows:[],page:0,updated:0,pending:false,drafts:new Map(),sending:new Set()});
  const cache={},statusId={words:'index-progress',people:'people-status',reports:'report-status'};
  const refreshId={words:'reload-words',people:'load-people',reports:'refresh-reports'};
  // 详情以不可变的共享义项编号为键。避免同一个词展开/收起时反复读取。
  const detailCache=new Map(),inflight=new Map();
  let aiUpdated=0;
  let security=false,securityMessage='';
  function chooseSecurity(show){
    security=show;
    el('active-columns').hidden=el('activity-note').hidden=show;
    el('security-columns').hidden=el('security-note').hidden=!show;
    el('activity-view').setAttribute('aria-pressed',String(!show));
    el('security-view').setAttribute('aria-pressed',String(show));
    if(cache.people.updated){
      text('people-status',show?securityMessage:cache.people.caption);
      draw('people');
    }
  }
  el('activity-view').onclick=()=>chooseSecurity(false);
  el('security-view').onclick=()=>chooseSecurity(true);
  const eventTime=t=>t?stamp(t):'无记录';
  function reset(){
    stopAccount();aiUpdated=0;el('refresh-ai').disabled=false;
    for(const id of ['ai-status','ai-metrics','ai-seats','ai-detail'])el(id).replaceChildren();
    detailCache.clear();inflight.clear();
    request?.abort();request=null;
    for(const view of Object.keys(ttl)){
      cache[view]=fresh();el(refreshId[view]).disabled=false;
    }
    securityMessage='';chooseSecurity(false);
    text('index-progress','');el('index-progress').hidden=true;
    el('ticket-filter').disabled=false;el('ticket-filter').value='pending';text('dtitle','');
    for(const id of ['ticket-list','ticket-count','report-status','account-list','word-list','numbers','people-status','word-status','word-count','wpage','upage'])el(id).replaceChildren();
    el('activity-filter').value=el('search').value=el('filter-people').value='';
    if(el('dialog').dataset.account){el('dialog').close();el('body').replaceChildren();delete el('dialog').dataset.account}
  }
  async function call(path,signal,body){
    const headers={apikey:project.anon,Authorization:'Bearer '+(session?.token||project.anon)};
    if(body)headers['Content-Type']='application/json';
    let res;
    try{res=direct?await direct(path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])},session?.token):await fetch(project.url+path,{headers,cache:'no-store',credentials:'omit',redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(22000)]),method:body?'POST':'GET',body:body?JSON.stringify(body):undefined})}
    catch{throw Error('网络不可用或请求超时，请重试。')}
    if(signal.aborted)throw Error('会话已结束。');
    if(res.status===403&&session){leave('当前账号没有管理员权限。');throw Error('没有权限。')}
    if(res.status===401&&session){leave('会话已过期，请重新登录。');throw Error('请重新登录。')}
    if(!res.ok)throw Error(res.status===503?'服务暂不可用，请稍后再试。':res.status===403?'当前账号没有管理员权限。':res.status===429?'请求频繁，请稍后再试。':path.startsWith('/auth/')?'账号或密码不正确，请检查后重试。':res.status===404?'项目尚未开通该接口。':'读取失败（HTTP '+res.status+'），请重试。');
    return res.json();
  }
  function leave(message=''){
    const old=session;session=null;clearTimeout(expiry);reset();el('login').reset();
    el('signin').hidden=false;el('connected').hidden=true;
    if(old&&direct)void direct('/auth/v1/logout',{method:'POST'},old.token).catch(()=>{});
    else if(old)fetch(project.url+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:project.anon,Authorization:'Bearer '+old.token},credentials:'omit',cache:'no-store',redirect:'error',keepalive:true}).catch(()=>{});
    if(['people','reports','ai'].includes(mode))document.querySelector('[data-tab=words]').click();
    text('word-status',message);
  }
  el('login').onsubmit=async e=>{
    e.preventDefault();
    const user=el('user').value.trim().toLowerCase();
    if(!/^[a-z0-9_.-]{3,32}$/.test(user))return text('word-status','请输入词间账号名。');
    reset();const ctl=request=new AbortController(),submit=el('login').querySelector('button');
    const password=el('pass').value;el('pass').value='';submit.disabled=true;text('word-status','正在登录词间…');
    try{
      project=await (await fetch('/api/public-project',{cache:'no-store',signal:ctl.signal})).json();
      if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.url)||!project.anon)throw Error('项目配置缺失。');
      direct=el('backend').value==='d1'?window.CijianD1(fetch,{url:project.url,anonKey:project.anon}):null;
      const data=await call('/auth/v1/token?grant_type=password',ctl.signal,{email:user+'@cijian.invalid',password});
      if(ctl.signal.aborted)return;
      if(!data.access_token||!data.user?.id)throw Error('登录响应不完整。');
      session={name:user,token:data.access_token,uid:data.user.id};
      expiry=setTimeout(()=>leave('会话已过期，请重新登录。'),Math.min(3600,data.expires_in||3600)*1000);
      el('login').reset();document.querySelector('[data-tab="'+returnTo+'"]').click();
    }catch(err){if(!ctl.signal.aborted)text('word-status',err.message)}
    finally{submit.disabled=false}
  };
  const sharedPath='/rest/v1/shared_vocabulary?';
  async function detailsFor(row){
    const key=row.ids.join(','),signal=request.signal;
    const cached=detailCache.get(key);
    if(cached&&Date.now()-cached.time<ttl.words)return cached.data;
    if(inflight.has(key))return inflight.get(key);
    const job=(async()=>{
      const entries=new Map();
      // 限制一次 URL 的长度，同一单词可有多条义项。
      for(let i=0;i<row.ids.length;i+=20){
        const ids=row.ids.slice(i,i+20);
        const data=await call(sharedPath+'select=entry_id,content,created_at&entry_id=in.('+ids.join(',')+')',signal);
        if(signal.aborted)return;
        for(const item of data)entries.set(item.entry_id,item);
      }
      const data=row.ids.map(id=>entries.get(id));
      if(data.some(entry=>!entry))throw Error('词条有变化，请重新获取列表。');
      detailCache.delete(key);detailCache.set(key,{time:Date.now(),data});
      if(detailCache.size>120)detailCache.delete(detailCache.keys().next().value);
      return data;
    })();
    inflight.set(key,job);
    try{return await job}finally{if(inflight.get(key)===job)inflight.delete(key)}
  }
  function makeWord(row){
    const d=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('div');
    d.dataset.ids=row.ids.join(',');
    summary.append(safe('b',row.word),safe('small',row.pos||'—'),safe('span',row.meaning||row.definition||'展开查看详情'));
    d.append(summary,body);
    async function expand(){
      if(!d.open||!d.isConnected||body.dataset.loading)return;
      body.dataset.loading='1';body.replaceChildren(safe('p','正在读取学习资料…','dim'));
      try{
        const entries=await detailsFor(row);
        if(!entries||!d.isConnected)return;
        body.replaceChildren();
        for(const [i,entry] of entries.entries()){
          const sense=entry.content||{};
          if(i>0)body.append(safe('p',[sense.pos,sense.meaning].filter(Boolean).join(' ')));
          for(const field of ['phonetic','definition','example','exampleTranslation','synonyms','collocations'])if(sense[field])body.append(safe('p',sense[field]));
        }
        if(entries[0]?.created_at)body.append(safe('p',stamp(entries[0].created_at)+' · AI 生成候选','dim'));
        if(!body.children.length)body.append(safe('p','暂无补充资料','dim'));
      }catch(err){
        const p=safe('p',err.message),retry=safe('button','重新加载');
        retry.onclick=expand;p.append(retry);body.replaceChildren(p);
      }finally{delete body.dataset.loading}
    }
    d.ontoggle=expand;return d;
  }
  const scopeLabels={summary:'学习统计',words:'个人词库',notes:'个人笔记',answers:'答题记录'};
  const activityTypes={meaning:'词义',pos:'词性',spelling:'拼写',context:'组句',transfer:'新语境',synonym:'近义词',morphology:'变形',usage:'造句'};
  const scoreLabel={again:'忘记',hard:'困难',good:'记住',easy:'熟练'};
  const percent=(a,b)=>b?Math.round(a*100/b)+'%':'—';
  let stopAccount=()=>{};
  function openAccount(row){
    stopAccount();
    const dialog=el('dialog'),body=el('body'),ctl=new AbortController(),signal=ctl.signal;
    const ownerSession=session,send=direct;
    let page=0,active='summary',grant=null,summary=null,job=0,check,expiryTimer,checking=false;
    dialog.dataset.account='1';dialog.classList.add('person');text('dtitle',row.username);
    const block=(tag='div',cls='')=>safe(tag,'',cls);
    const button=(label,action)=>{const b=safe('button',label);b.type='button';b.onclick=action;return b};
    const tabs=block('div','person-tabs'),content=block('section','person-content');
    content.setAttribute('aria-live','polite');
    body.replaceChildren(tabs,content);
    const alive=()=>!signal.aborted&&session===ownerSession&&dialog.open&&mode==='people';
    function clear(){
      ctl.abort();clearInterval(check);clearTimeout(expiryTimer);
      dialog.classList.remove('person');delete dialog.dataset.account;
      body.replaceChildren();text('dtitle','');summary=null;
      document.removeEventListener('visibilitychange',onVisibility);
      dialog.removeEventListener('close',clear);
      stopAccount=()=>{};
    }
    function onVisibility(){if(document.hidden&&scopeLabels[active]&&active!=='summary')hideDetail('页面离开后已隐藏明细。')}
    stopAccount=()=>{if(dialog.open)dialog.close();clear()};
    dialog.addEventListener('close',clear);document.addEventListener('visibilitychange',onVisibility);
    dialog.showModal();
    const copy=button('复制用户名',async()=>{try{await navigator.clipboard.writeText(row.username);copy.textContent='已复制'}catch{copy.textContent='请选中用户名复制'}});
    const api=async(scope,offset=0)=>{
      const res=await send('/admin/person',{method:'POST',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),body:JSON.stringify({name:row.username,scope,offset})},ownerSession.token);
      if(!res.ok)throw Error(res.status===403?'无权查看或授权已失效。':res.status===401?'会话已过期，请重新登录。':'暂时无法读取，请重试。');
      return res.json();
    };
    function renderTabs(){
      tabs.replaceChildren();
      for(const [key,label] of [['summary','学习概览'],['security','账号安全'],['access','授权诊断'],['audit','访问记录']]){
        const b=button(label,()=>show(key));b.setAttribute('aria-pressed',String(key===active||(key==='access'&&['words','notes','answers'].includes(active))));tabs.append(b);
      }
    }
    function hideDetail(message){
      job++;clearInterval(check);clearTimeout(expiryTimer);grant=null;active='access';renderTabs();
      content.replaceChildren(safe('p',message),button('重新核对授权',()=>show('access')));
    }
    function watch(ttl){
      clearInterval(check);clearTimeout(expiryTimer);
      expiryTimer=setTimeout(()=>hideDetail('授权已过期。'),Math.max(0,ttl));
      check=setInterval(async()=>{
        if(checking||!alive())return;
        checking=true;const current=job;
        try{
          const d=await api('check');
          if(alive()&&current===job&&(!d.grant?.scopes.includes(active)||d.grant.expires!==grant?.expires))hideDetail('授权已变更，明细已清除。');
        }catch{if(alive()&&current===job)hideDetail('未能核实授权，已清除明细。')}
        finally{checking=false}
      },4000);
    }
    function facts(items){
      const box=block('div','person-facts');
      for(const [title,value] of items){
        const line=block();line.append(safe('small',title),safe('strong',value));box.append(line);
      }
      content.append(box);
    }
    function overview(d){
      const l=d.learning,a=d.ai;
      if(l){
        const sum=k=>l.week.reduce((n,r)=>n+r[k],0),total=sum('total'),scored=sum('scored');
        facts([['每日新词',l.newPerDay??'未设置'],['已开始 / 词库',l.started+' / '+l.words],['词义通过两次',l.meaningPassed+' 词'],
          ['7 天练习',total+' 次'],['客观正确率',scored?percent(sum('correct'),scored):'暂无判分'],['自评忘记占比',percent(sum('again'),total)]]);
        content.append(safe('h3','最近 7 天'),safe('p','按北京时间统计 · 已判分 '+scored+' 次 · 草稿 '+l.drafts+' 个','dim'));
        const chart=block('div','week-bars'),max=Math.max(1,...l.week.map(x=>x.total));
        for(const v of l.week){
          const column=block(),bar=block('i');bar.style.height=(v.total?Math.max(5,72*v.total/max):2)+'px';
          column.append(safe('b',v.total),bar,safe('small',v.date.slice(5).replace('-','/')));chart.append(column);
        }
        content.append(chart,safe('h3','按题型查看'));
        if(!l.byType.length)content.append(safe('p','近 7 天尚无练习。','dim'));
        for(const v of l.byType.sort((a,b)=>b.again/b.total-a.again/a.total)){
          const line=block('div','person-line');
          line.append(safe('b',activityTypes[v.type]||'其他'),safe('span',v.total+' 次'),safe('span','忘记 '+v.again+' 次'),safe('span',v.scored?'答对 '+v.correct+' / '+v.scored:'暂无判分'));content.append(line);
        }
      }else content.append(safe('p','尚未同步学习数据。'));
      content.append(safe('h3','最近 7 天 · 平台 AI'));
      const cost=Number(a.low)===Number(a.high)?'¥'+Number(a.low).toFixed(4):'¥'+Number(a.low).toFixed(4)+' – '+Number(a.high).toFixed(4);
      facts([['已关联请求',a.calls+' 次'],['Token',a.tokens],['估算费用',a.measured?cost:'—']]);
      content.append(safe('p','仅含新版登录后的平台调用。'+a.measured+' 次有用量，按 Flash 空闲至高峰价估算，实际以账单为准。','dim'));
    }
    function diagnostics(){
      content.append(safe('h3','只读诊断'),safe('p',grant?'授权截至 '+stamp(grant.expires):'尚未获得授权','dim'));
      const actions=block('div','person-tabs');
      for(const k of ['words','notes','answers']){
        const b=button(scopeLabels[k],()=>show(k));b.disabled=!grant?.scopes.includes(k);actions.append(b);
      }
      content.append(actions,safe('p','用户在「数据与设置 → 跨设备同步 → 诊断授权与访问记录」填写管理员账号 '+ownerSession.name+'，选择需要排查的范围。每次打开和翻页都将记录。'),button('刷新授权',()=>show('access')));
    }
    function details(d){
      const nav=block('div','row'),prev=button('上一页',()=>show(active,page-1)),next=button('下一页',()=>show(active,page+1));
      prev.disabled=!page;next.disabled=(page+1)*15>=d.total;
      nav.append(prev,safe('small',scopeLabels[active]+' · '+(page+1)+' / '+Math.max(1,Math.ceil(d.total/15))),next);
      content.append(nav,safe('p','只读 · 授权截至 '+stamp(d.grant.expires),'dim'));
      if(!d.rows.length)content.append(safe('p','没有已同步的相关记录。'));
      for(const item of d.rows){
        const box=block('div','person-entry');box.append(safe('b',item.word||'未匹配单词'));
        if(active==='answers')box.append(safe('p',item.answer||'未作答'),safe('small',[stamp(item.time),activityTypes[item.type],scoreLabel[item.rating],item.correct==null?'未判分':item.correct?'答对':'答错'].join(' · ')));
        else box.append(safe('p',active==='notes'?item.note:[item.pos,item.meaning].filter(Boolean).join(' · ')));
        content.append(box);
      }
    }
    async function show(scope,index=0){
      const seq=++job;clearInterval(check);clearTimeout(expiryTimer);active=scope;page=index;renderTabs();
      content.replaceChildren(safe('p','正在核对…','dim'));content.scrollTop=0;
      try{
        if(scope==='security'){
          content.replaceChildren(copy);
          const info=row.security;
          facts([['注册时间',stamp(row.registered)],['最近登录',stamp(row.last_login)],['最近同步',stamp(row.last_sync)],['最近改密',eventTime(info?.password_changed_at)],['30 天改密',info?info.changes_30d+' 次':'—'],['累计练习',row.events??'—']]);return;
        }
        const detail=['words','notes','answers'].includes(scope);
        const d=scope==='summary'&&summary?summary:await api(detail?scope:scope==='access'?'check':'summary',index*15);
        if(!alive()||seq!==job)return;
        content.replaceChildren();grant=d.grant;
        if(scope==='summary'){summary=d;overview(d)}
        else if(scope==='access')diagnostics();
        else if(scope==='audit'){
          content.append(safe('h3','最近 50 次操作'));
          for(const e of d.events)content.append(safe('p',stamp(e.at)+' · '+e.actor+' · '+({grant:'授权',revoke:'撤销授权',view:'查看'}[e.action]||'操作')+' '+e.scope.split(',').map(k=>scopeLabels[k]).join('、')));
        }else if(document.hidden||!grant?.scopes.includes(scope)||grant.expires<=d.now)hideDetail('已隐藏明细，请重新核对。');
        else{details(d);watch(grant.expires-d.now)}
      }catch(e){if(alive()&&seq===job)hideDetail(e.message)}
    }
    show('summary');
  }
  function draw(view){
    const state=cache[view],rows=state.rows;
    const admin=view==='people',q=el(admin?'filter-people':'search').value.trim().toLowerCase();
    const filter=admin?el('activity-filter').value:'';
    const hits=rows.filter(r=>(!q||r.searchKey.includes(q))&&(!filter||(filter==='today'?r.today>0:filter==='quiet'?!r.days7:r.consent_until>Date.now())));
    const pages=Math.max(1,Math.ceil(hits.length/limit));const page=state.page=Math.min(pages-1,Math.max(0,state.page));
    text(admin?'upage':'wpage',hits.length+' 条 · 第 '+(page+1)+' / '+pages+' 页');
    el(admin?'up':'wp').disabled=page===0;el(admin?'down':'wn').disabled=page+1>=pages;
    const list=el(admin?'account-list':'word-list');
    // 后续批次只替换有变化的可见行，已展开的内容不闪烁。
    const visible=new Map([...list.querySelectorAll('details')].map(n=>[n.dataset.ids,n]));
    const opened=new Set([...list.querySelectorAll('details[open] b')].map(n=>n.textContent));
    let cursor=0;
    if(admin||!visible.size)list.replaceChildren();
    for(const row of hits.slice(page*limit,(page+1)*limit)){
      if(admin){
        const tr=document.createElement('tr'),activity=safe('td','');
        activity.append(safe('span',row.days7==null?'无记录':row.days7+' 天','pill '+(row.days7>=4?'hot':row.days7?'warm':'')));
        tr.tabIndex=0;tr.setAttribute('aria-label','查看 '+row.username+' 的详情');
        const info=row.security;
        if(security){
          const cells=info?[info.blocked_until?'限制至 '+stamp(info.blocked_until):'无限制',eventTime(info.last_login),eventTime(info.password_changed_at),
            info.changes_30d+' 次',eventTime(info.reset_requested_at)]:['未取得',eventTime(row.last_login),'—','—','—'];
          tr.append(...[row.username,...cells,'›'].map(v=>safe('td',v)));
        }else tr.append(safe('td',row.username),activity,...[stamp(row.last_practice),row.today,row.events7,row.words,row.generated,stamp(row.last_sync),'›'].map(v=>safe('td',v)));
        tr.onclick=()=>{
          if(direct)return openAccount(row);
          el('dialog').dataset.account='1';text('dtitle',row.username);el('body').replaceChildren();
          for(const [k,v] of [['注册时间',stamp(row.registered)],['最近登录',stamp(row.last_login)],
            ...(info?[['最近改密',eventTime(info.password_changed_at)],['近 30 天改密',info.changes_30d+' 次'],['最近重置请求',eventTime(info.reset_requested_at)],['登录限制',info.blocked_until?'至 '+stamp(info.blocked_until):'无限制']]:[]),
            ['最近同步',stamp(row.last_sync)],['最近练习',stamp(row.last_practice)],['近 30 天活跃天数',row.days30],['保留的练习记录',row.events],['近 7 天选择忘记',row.again7]]){
            const p=safe('p','','row');p.append(safe('span',k,'dim'),safe('strong',v));el('body').append(p)
          }
          el('dialog').showModal();
        };
        if(row.consent_until>Date.now())tr.firstChild.append(safe('span','已授权','allowed-tag'));
        tr.onkeydown=e=>{if(e.key==='Enter')tr.click()};list.append(tr);continue;
      }
      const d=visible.get(row.ids.join(','))||makeWord(row);
      if(list.children[cursor]!==d)list.insertBefore(d,list.children[cursor]||null);
      if(opened.has(row.word))d.open=true;
      cursor++;
    }
    if(!admin){
      while(list.children.length>cursor)list.lastElementChild.remove();
      if(!hits.length)list.append(safe('p',!state.complete?'正在查找，词库尚未加载完整…':q?'没有匹配的单词':'共享总词库暂无词条。'));
    }
  }
  function paint(view,rows,complete){
    const state=cache[view],status=statusId[view],date=new Date().toLocaleTimeString('zh-CN');
    state.rows=rows;
    if(view==='reports'){
      drawTickets();
      text(status,'更新于 '+date+' · 回复不会覆盖学习者的个人词条。');
      return;
    }
    state.complete=complete;
    if(view==='people'){
      for(const r of rows)r.searchKey=r.username.toLowerCase();
      const metrics=[['词间账号',rows.length],['今日练习用户',rows.filter(r=>r.today>0).length],['近 7 天活跃用户',rows.filter(r=>r.days7>0).length],['近 30 天活跃用户',rows.filter(r=>r.days30>0).length]];
      el('numbers').replaceChildren();
      for(const [k,v] of metrics){const d=safe('div',k);d.append(safe('strong',v));el('numbers').append(d)}
      state.caption='更新于 '+date+' · 仅管理员可见';
      securityMessage=rows.some(r=>!r.security)?'部分账号的安全记录暂未取得，请刷新统计。':state.caption;
      text(status,security?securityMessage:state.caption);
    }else{
      text('word-count',complete?'共 '+rows.length+' 条 · 更新于 '+date:'已加载 '+rows.length+' 个词');
      text(status,'');el('index-progress').hidden=complete;
    }
    draw(view);
  }
  async function load(view,force=false){
    const state=cache[view];
    if(!session||!state||state.pending||state.sending.size)return;
    if(!force&&state.updated&&Date.now()-state.updated<ttl[view])return;
    if(view==='reports'&&!force&&el('ticket-list').querySelector('details[open]'))return;
    const status=statusId[view],signal=request.signal,refresh=el(refreshId[view]);
    state.pending=true;refresh.disabled=true;
    if(view==='words'){text('word-status','');el('index-progress').hidden=false}
    text(status,state.updated?'正在后台刷新…':'正在读取…');
    const words=view==='words',people=view==='people';
    const endpoint=words?'shared_vocabulary?select=word,entry_id,pos:content->>pos,meaning:content->>meaning,definition:content->>definition&order=word.asc,entry_id.asc':people?'rpc/cijian_account_stats?order=username.asc':'rpc/cijian_report_list?order=created_at.desc,id.asc';
    let size=people?500:words?60:100;
    try{
      const values=[],groups=new Map(),seen=new Set();
      let offset=0;
      for(;;){
        const chunk=await call('/rest/v1/'+endpoint+'&offset='+offset+'&limit='+size,signal);
        if(signal.aborted)return;
        if(!Array.isArray(chunk))throw Error('云端返回格式异常。');
        if(words){
          for(const r of chunk){
            if(!/^[a-f0-9]{64}$/.test(r.entry_id))throw Error('词条编号无效。');
            if(seen.has(r.entry_id))continue;
            seen.add(r.entry_id);
            const key=r.word.trim().toLowerCase();
            if(!groups.has(key)){
              const row={word:r.word,pos:r.pos,meaning:r.meaning,definition:r.definition,ids:[],searchKey:key};
              groups.set(key,row);values.push(row);
            }
            const row=groups.get(key);
            row.ids.push(r.entry_id);
            if(r.meaning)row.searchKey+=' '+String(r.meaning).toLowerCase();
          }
        }else values.push(...chunk);
        if(chunk.length<size)break;
        offset+=chunk.length;
        // 首批只读两页摘要。之后加大批次，边下载边支持搜索和翻页。
        if(words){
          if(!state.updated&&values.length>=state.rows.length)paint(view,values,false);
          size=800;
        }
        text(status,'已读取 '+offset+' 条，正在加载剩余内容…');
      }
      if(people){
        // 安全事件只与授权用户列表在内存中按用户名关联。不会写入本机历史。
        const events=new Map();
        try{
          for(let start=0;start<values.length;start+=500){
            const records=await call('/rest/v1/rpc/cijian_security_stats?order=username.asc&limit=500&offset='+start,signal);
            if(signal.aborted)return;
            if(!Array.isArray(records))break;
            for(const r of records)events.set(r.username,{
              last_login:r.last_login,password_changed_at:r.password_changed_at,reset_requested_at:r.reset_requested_at,
              changes_30d:r.changes_30d,blocked_until:r.blocked_until
            });
            if(records.length<500)break;
          }
        }catch{if(signal.aborted)return}
        for(const r of values)r.security=events.get(r.username);
      }
      paint(view,values,true);
      state.updated=Date.now();
    }catch(e){
      if(!signal.aborted&&!state.updated&&words&&!el('word-list').querySelector('details'))el('word-list').replaceChildren(safe('p','词库未完整加载，请重新获取。'));
      if(!signal.aborted)text(status,e.message+(state.updated?' 已保留上次结果。':state.rows.length?' 当前仅显示部分结果。':''));
    }finally{
      if(!signal.aborted){state.pending=false;refresh.disabled=false}
    }
  }
  // 统计只保留在当前页面。只把单用途的短时凭证发给固定的 Worker。
  async function loadAI(force=false){
    const button=el('refresh-ai');
    if(!session||button.disabled||(!force&&Date.now()-aiUpdated<60000))return;
    const signal=request.signal;
    button.disabled=true;text('ai-status','正在读取今日用量…');
    try{
      const ticket=direct?null:await call('/rest/v1/rpc/cijian_bridge_ticket',signal,{p:'usage'});
      if(signal.aborted)return;
      if(!direct&&(typeof ticket!=='string'||!/^[0-9a-f-]{36}$/.test(ticket)))throw Error();
      const response=direct?await direct('/admin/usage',{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])},session.token):await fetch('https://cijian-api.cijian-vocabulary.workers.dev/admin/usage',{
        headers:{Authorization:'Bearer '+ticket},cache:'no-store',credentials:'omit',redirect:'error',
        signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
      if([401,403].includes(response.status))return signal.aborted?undefined:leave('统计授权已失效，请重新登录管理员账号。');
      if(!response.ok)throw Error();
      const {day,policy:p,totals:t,keyConfigured,seats,replicas,accounts,backups}=await response.json();
      if(signal.aborted)return;
      const fmt=n=>Number(n).toLocaleString('zh-CN');
      const metric=(label,value,note)=>{
        const d=document.createElement('div');d.append(safe('span',label),safe('strong',value),safe('small',note));return d;
      };
      const labels={generate:'生成',verify:'核验',explain:'辨析',audit:'纠错',synonyms:'近义词'};
      const features=p.features.split(',').map(k=>labels[k]||k).join('、');
      const rows=seats.map(s=>{
        const tr=document.createElement('tr');
        for(const value of [s.label,s.enabled?'启用':'停用',s.used,s.daily_calls,Math.max(0,s.daily_calls-s.used)])tr.append(safe('td',value));
        return tr;
      });
      el('ai-metrics').replaceChildren(
        metric('平台 AI',!p.enabled?'已关闭':keyConfigured?'已开启':'未配置密钥',keyConfigured?'已配置密钥':'未配置密钥'),
        metric('今日调用',fmt(t.attempts),'每日上限 '+fmt(p.daily_calls)+' 次'),
        metric('今日 Token（含预留）',fmt(t.tokens),'每日上限 '+fmt(p.daily_tokens)),
        metric('成功 / 失败',t.completed+' / '+t.failed,'处理中 '+t.pending+' 次'));
      el('ai-seats').replaceChildren(...rows);
      text('ai-detail',(rows.length?'':'暂无试用席位。')+'已选功能 · '+(features||'无'));
      aiUpdated=Date.now();
      text('ai-status',day+' · 更新于 '+stamp(aiUpdated)+(direct?' · 正式库 '+accounts+' 个账号 · '+backups+' 份进度':' · 旧库副本 '+replicas+' 份'));
    }catch{
      if(!signal.aborted)text('ai-status',aiUpdated?'刷新失败，仍显示 '+stamp(aiUpdated)+' 的统计。':'无法读取用量，请检查网络和管理员权限后重试。');
    }finally{if(!signal.aborted)button.disabled=false}
  }
  el('refresh-ai').onclick=()=>loadAI(true);
  el('leave-ai').onclick=()=>leave();
  window.wordView=view=>{
    if(view!==mode)stopAccount();mode=view;
    if(!['words','people','reports','ai'].includes(view))return;
    returnTo=mode;
    if(mode!=='words'&&!session){
      document.querySelector('[data-tab=words]').click();returnTo=view;text('word-status','请先登录已授权的管理员账号。');return;
    }
    el('signin').hidden=!!session;el('connected').hidden=!session;
    if(view==='ai')return loadAI();
    if(session){text('source-name',direct?'正式库 · 全部单词':'旧库 · 全部单词');load(view)}
  };
  el('activity-filter').onchange=()=>{cache.people.page=0;draw('people')};
  el('signout').onclick=el('leave-people').onclick=()=>leave();
  for(const view of Object.keys(ttl))el(refreshId[view]).onclick=()=>load(view,true);
  for(const [view,input,prev,next] of [['words','search','wp','wn'],['people','filter-people','up','down']]){
    el(input).oninput=()=>{cache[view].page=0;draw(view)};
    el(prev).onclick=()=>{cache[view].page--;draw(view)};
    el(next).onclick=()=>{cache[view].page++;draw(view)};
  }
  const outcomes={pending:'待处理',corrected:'已给出纠正',explained:'已解释'};
  function drawTickets(){
    const {rows,drafts,sending}=cache.reports;
    const opened=new Set([...document.querySelectorAll('#ticket-list details[open]')].map(n=>n.dataset.id));
    const list=el('ticket-list'),filter=el('ticket-filter').value;
    list.replaceChildren();
    text('ticket-count','待处理 '+rows.filter(t=>t.status==='pending').length+' · 共 '+rows.length+' 条');
    for(const t of rows.filter(t=>!filter||filter===t.status)){
      const d=document.createElement('details'),summary=document.createElement('summary');
      d.dataset.id=t.id;d.open=opened.has(String(t.id));
      summary.append(safe('b',t.word),safe('span',t.category+' · '+t.kind),safe('small',stamp(t.created_at)),safe('span',outcomes[t.status],'pill'));
      d.append(summary,safe('p',t.question),safe('p',t.issue||'未填写补充说明','dim'));
      if(t.status==='pending'){
        const form=document.createElement('form');
        form.innerHTML='<textarea maxlength="1000" required placeholder="填写正确答案和原因，或解释原题。回复会返回给提交人。" aria-label="回复"></textarea><div class="controls"><select aria-label="处理结论"><option value="corrected">给出纠正</option><option value="explained">解释原题</option></select><button class="primary">确认回复</button></div><p role="status"></p>';
        const signal=request.signal,area=form.querySelector('textarea'),choice=form.querySelector('select');
        const draft=drafts.get(t.id);
        if(draft){area.value=draft.note;choice.value=draft.outcome}
        form.oninput=form.onchange=()=>drafts.set(t.id,{note:area.value,outcome:choice.value});
        form.querySelector('button').disabled=sending.has(t.id);
        form.onsubmit=async e=>{
          e.preventDefault();
          const note=form.querySelector('textarea').value.trim(),msg=form.querySelector('p'),btn=form.querySelector('button');
          if(!note||btn.disabled||signal.aborted)return;
          if(cache.reports.pending){msg.textContent='正在刷新工单，请稍后再提交。';return}
          const outcome=choice.value;
          sending.add(t.id);area.disabled=choice.disabled=btn.disabled=true;
          el('ticket-filter').disabled=true;msg.textContent='提交中…';
          try{
            const ok=await call('/rest/v1/rpc/cijian_reply',signal,{ticket:t.id,note,outcome});
            if(signal.aborted)return;
            if(!ok){msg.textContent='该问题已处理，请刷新工单。';return}
            drafts.delete(t.id);t.reply=note;t.status=outcome;t.handled_at=new Date().toISOString();
            drawTickets();text('report-status','已回复。提交人可在「我的反馈」查看。');
          }catch(e){msg.textContent=e.message}
          finally{
            sending.delete(t.id);
            if(!signal.aborted){
              el('ticket-filter').disabled=!!sending.size;
              area.disabled=choice.disabled=btn.disabled=false;
            }
          }
        };
        d.append(form);
      }else d.append(safe('p','处理意见 · '+t.reply),safe('p',stamp(t.handled_at),'dim'));
      list.append(d)
    }
    if(!list.children.length)list.append(safe('p','当前没有此类反馈。','dim'));
  }
  el('ticket-filter').onchange=drawTickets;
  reset();
  el('leave-reports').onclick=()=>leave();
  window.clearWords=()=>leave();
  window.addEventListener('pagehide',()=>leave());
})();
