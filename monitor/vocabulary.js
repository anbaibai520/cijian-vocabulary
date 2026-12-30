// 仅在当前页面存放会话。浏览器直接连接项目，不把词条、用户统计和凭据交给本机监控服务。
(()=>{
  const el=id=>document.getElementById(id),text=(id,s)=>el(id).textContent=s;
  let project,session=null,mode='home',request,expiry,returnTo='words';
  const limit=30,show=x=>x??'—',stamp=x=>x?new Date(x).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
  const safe=(tag,value,cls='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=show(value);return n};
  // 按页面隔离数据和在途请求。切换页签只改变可见性，离开会话才销毁状态。
  const ttl={words:300000,people:60000,reports:60000};
  const fresh=()=>({rows:[],page:0,updated:0,pending:false,drafts:new Map(),sending:new Set()});
  const cache={},statusId={words:'word-status',people:'people-status',reports:'report-status'};
  const refreshId={words:'reload-words',people:'load-people',reports:'refresh-reports'};
  function reset(){
    request?.abort();request=null;
    for(const view of Object.keys(ttl)){
      cache[view]=fresh();el(refreshId[view]).disabled=false;
    }
    el('ticket-filter').disabled=false;el('ticket-filter').value='pending';text('dtitle','');
    for(const id of ['ticket-list','ticket-count','report-status','account-list','word-list','numbers','people-status','word-status','word-count','wpage','upage'])el(id).replaceChildren();
    el('search').value=el('filter-people').value='';
    if(el('dialog').dataset.account){el('dialog').close();el('body').replaceChildren();delete el('dialog').dataset.account}
  }
  async function call(path,signal,body){
    const headers={apikey:project.anon,Authorization:'Bearer '+(session?.token||project.anon)};
    if(body)headers['Content-Type']='application/json';
    let res;
    try{res=await fetch(project.url+path,{headers,cache:'no-store',credentials:'omit',redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(22000)]),method:body?'POST':'GET',body:body?JSON.stringify(body):undefined})}
    catch{throw Error('网络不可用或请求超时，请重试。')}
    if(signal.aborted)throw Error('会话已结束。');
    if(res.status===403&&session){leave('当前账号没有管理员权限。');throw Error('没有权限。')}
    if(res.status===401&&session){leave('会话已过期，请重新登录。');throw Error('请重新登录。')}
    if(!res.ok)throw Error(res.status===403?'当前账号没有管理员权限。':res.status===429?'请求频繁，请稍后再试。':path.startsWith('/auth/')?'账号或密码不正确，请检查后重试。':res.status===404?'项目尚未开通该接口。':'读取失败（HTTP '+res.status+'），请重试。');
    return res.json();
  }
  function leave(message=''){
    const old=session;session=null;clearTimeout(expiry);reset();el('login').reset();
    el('signin').hidden=false;el('connected').hidden=true;
    if(old)fetch(project.url+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:project.anon,Authorization:'Bearer '+old.token},credentials:'omit',cache:'no-store',redirect:'error',keepalive:true}).catch(()=>{});
    if(['people','reports'].includes(mode))document.querySelector('[data-tab=words]').click();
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
      const data=await call('/auth/v1/token?grant_type=password',ctl.signal,{email:user+'@cijian.invalid',password});
      if(ctl.signal.aborted)return;
      if(!data.access_token||!data.user?.id)throw Error('登录响应不完整。');
      session={token:data.access_token,uid:data.user.id};
      expiry=setTimeout(()=>leave('会话已过期，请重新登录。'),Math.min(3600,data.expires_in||3600)*1000);
      el('login').reset();document.querySelector('[data-tab="'+returnTo+'"]').click();
    }catch(err){if(!ctl.signal.aborted)text('word-status',err.message)}
    finally{submit.disabled=false}
  };
  const capitalize=(v)=>typeof v==='string'?v:'';
  function draw(view){
    const state=cache[view],rows=state.rows;
    const admin=view==='people',q=el(admin?'filter-people':'search').value.trim().toLowerCase();
    const hits=q?rows.filter(r=>r.searchKey.includes(q)):rows;
    const pages=Math.max(1,Math.ceil(hits.length/limit));const page=state.page=Math.min(pages-1,Math.max(0,state.page));
    text(admin?'upage':'wpage',hits.length+' 条 · 第 '+(page+1)+' / '+pages+' 页');
    el(admin?'up':'wp').disabled=page===0;el(admin?'down':'wn').disabled=page+1>=pages;
    const list=el(admin?'account-list':'word-list');list.replaceChildren();
    for(const row of hits.slice(page*limit,(page+1)*limit)){
      if(admin){
        const tr=document.createElement('tr'),activity=safe('td','');
        activity.append(safe('span',row.days7==null?'无记录':row.days7+' 天','pill '+(row.days7>=4?'hot':row.days7?'warm':'')));
        tr.tabIndex=0;
        tr.append(safe('td',row.username),activity,...[stamp(row.last_practice),row.today,row.events7,row.words,row.generated,stamp(row.last_sync),'›'].map(v=>safe('td',v)));
        tr.onclick=()=>{
          el('dialog').dataset.account='1';text('dtitle',row.username);el('body').replaceChildren();
          for(const [k,v] of [['注册时间',stamp(row.registered)],['最近登录',stamp(row.last_login)],['最近同步',stamp(row.last_sync)],['最近练习',stamp(row.last_practice)],['近 30 天活跃天数',row.days30],['保留的练习记录',row.events],['近 7 天选择忘记',row.again7]]){
            const p=safe('p','','row');p.append(safe('span',k,'dim'),safe('strong',v));el('body').append(p)
          }
          el('dialog').showModal();
        };tr.onkeydown=e=>{if(e.key==='Enter')tr.click()};list.append(tr);continue;
      }
      const d=document.createElement('details'),summary=document.createElement('summary'),first=row.senses[0]||{};
      summary.append(safe('b',row.word),safe('small',first.pos||'—'),safe('span',first.meaning||first.definition||'待补充'));d.append(summary);
      for(const [i,s] of row.senses.entries()){
        if(i>0)d.append(safe('p',[s.pos,s.meaning].filter(Boolean).join(' ')));
        for(const field of ['phonetic','definition','example','exampleTranslation','synonyms','collocations'])if(s[field])d.append(safe('p',s[field]));
      }
      if(row.created_at)d.append(safe('p',stamp(row.created_at)+' · AI 生成候选','dim'));
      if(d.children.length===1)d.append(safe('p','暂无补充资料','dim'));
      list.append(d);
    }
    if(!admin&&!hits.length)list.append(safe('p',q?'没有匹配的单词':'共享总词库暂无词条。'));
  }
  function paint(view,rows,complete){
    const state=cache[view],status=statusId[view],date=new Date().toLocaleTimeString('zh-CN');
    state.rows=rows;
    if(view==='reports'){
      drawTickets();
      text(status,'更新于 '+date+' · 回复不会覆盖学习者的个人词条。');
      return;
    }
    for(const r of rows)r.searchKey=(view==='people'?r.username:r.word+' '+r.senses.map(s=>capitalize(s.meaning)).join(' ')).toLowerCase();
    if(view==='people'){
      const metrics=[['词间账号',rows.length],['今日练习用户',rows.filter(r=>r.today>0).length],['近 7 天活跃用户',rows.filter(r=>r.days7>0).length],['近 30 天活跃用户',rows.filter(r=>r.days30>0).length]];
      el('numbers').replaceChildren();
      for(const [k,v] of metrics){const d=safe('div',k);d.append(safe('strong',v));el('numbers').append(d)}
      text(status,'更新于 '+date+' · 仅管理员可见');
    }else{
      text('word-count',complete?'共 '+rows.length+' 条 · 更新于 '+date:'已加载 '+rows.length+' 个词');
      text(status,'');
    }
    const openWords=new Set([...el('word-list').querySelectorAll('details[open] b')].map(n=>n.textContent));
    draw(view);
    if(view==='words')for(const item of el('word-list').querySelectorAll('details'))item.open=openWords.has(item.querySelector('b').textContent);
  }
  async function load(view,force=false){
    const state=cache[view];
    if(!session||!state||state.pending||state.sending.size)return;
    if(!force&&state.updated&&Date.now()-state.updated<ttl[view])return;
    if(view==='reports'&&!force&&el('ticket-list').querySelector('details[open]'))return;
    const status=statusId[view],signal=request.signal,refresh=el(refreshId[view]);
    state.pending=true;refresh.disabled=true;
    text(status,state.updated?'正在后台刷新…':'正在读取…');
    const words=view==='words',people=view==='people';
    const endpoint=words?'shared_vocabulary?select=word,content,created_at&order=word.asc,entry_id.asc':people?'rpc/cijian_account_stats?order=username.asc':'rpc/cijian_report_list?order=created_at.desc,id.asc';
    const size=people?500:words?250:100;
    try{
      const values=[],groups=new Map();
      for(let offset=0;;offset+=size){
        const chunk=await call('/rest/v1/'+endpoint+'&offset='+offset+'&limit='+size,signal);
        if(signal.aborted)return;
        if(!Array.isArray(chunk))throw Error('云端返回格式异常。');
        if(words){
          for(const r of chunk){
            const key=r.word.trim().toLowerCase();
            if(!groups.has(key))groups.set(key,{word:r.word,senses:[],created_at:r.created_at});
            if(r.content)groups.get(key).senses.push(r.content);
          }
        }else values.push(...chunk);
        if(chunk.length<size)break;
        // 首批词条到达即可阅读。已有完整结果时，全部加载成功才整体替换。
        if(words&&!state.updated&&!offset&&!state.rows.length)paint(view,[...groups.values()],false);
        text(status,'已读取 '+(offset+size)+' 条，正在加载剩余内容…');
      }
      paint(view,words?[...groups.values()]:values,true);
      state.updated=Date.now();
    }catch(e){
      if(!signal.aborted)text(status,e.message+(state.updated?' 已保留上次结果。':state.rows.length?' 当前仅显示部分结果。':''));
    }finally{
      if(!signal.aborted){state.pending=false;refresh.disabled=false}
    }
  }
  window.wordView=view=>{
    mode=view;
    if(!['words','people','reports'].includes(view))return;
    returnTo=mode;
    if(mode!=='words'&&!session){
      document.querySelector('[data-tab=words]').click();returnTo=view;text('word-status','请先登录已授权的管理员账号。');return;
    }
    el('signin').hidden=!!session;el('connected').hidden=!session;
    if(session){text('source-name','全部单词');load(view)}
  };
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
