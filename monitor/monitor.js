'use strict';
const $=id=>document.getElementById(id);
let data, page=0, stopped=false, polling=false, previous='';
const time=t=>new Date(t*1000).toLocaleString('zh-CN',{hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
const label={ok:'正常',error:'异常',locked:'需登录',pending:'未接入',none:'待检测'};
const series=id=>data.rows.filter(r=>r.id===id);
const latest=id=>series(id).at(-1)||{state:'none',detail:'等待首次检测'};
const name=id=>data.services.find(s=>s[0]===id)[1];
const ms=n=>n==null?'—':n.toLocaleString()+' ms';
const badge=state=>'<span class="pill '+state+'"><i class="'+state+'"></i>'+label[state]+'</span>';
const dialog=(title,html)=>{
  $('dtitle').textContent=title;$('body').innerHTML=html;$('dialog').showModal();
};
function detail(id){
  const [,title,provider,path]=data.services.find(s=>s[0]===id),r=latest(id);
  let guide='';
  if(r.detail.includes('PGRST205'))guide='匿名检测无法确认这张表是否存在。请在 Supabase 表编辑器核对表和接口缓存，保留登录权限限制。建表脚本见项目中的 supabase-vocabulary.sql。';
  if(r.state==='pending')guide='Worker 部署后，在项目 supabase-config.js 填写公开地址。下次检测会自动接入。';
  dialog(title,badge(r.state)+'<p>'+provider+' · '+(r.ts?time(r.ts):'等待中')+'</p><code>'+path+'</code><p>HTTP '+(r.code||'—')+'　'+ms(r.ms)+'</p><p>'+r.detail+'</p><p class="dim">'+guide+'</p><button id="trend">查看响应趋势 ↓</button>');
  $('trend').onclick=()=>{$('dialog').close();$('service').value=id;chart();$('chart').scrollIntoView({block:'center'})};
}
function chart(){
  const rows=series($('service').value).filter(r=>r.state!=='pending').slice(-30),dom=$('chart');
  if(rows.length<2){dom.textContent=rows.length?'首次检测耗时 '+ms(rows[0].ms)+'，第二次检测后显示趋势。':'暂无检测记录';return;}
  const peak=Math.max(1,...rows.map(r=>r.ms)),x=i=>12+i*976/(rows.length-1),y=v=>130-117*v/peak;
  const points=rows.map((r,i)=>x(i)+','+y(r.ms)).join(' ');
  dom.innerHTML='<svg viewBox="0 0 1000 145" preserveAspectRatio="none"><path d="M0 13H1000M0 72H1000M0 130H1000" stroke="#dbe4e4" stroke-dasharray="4 4"/><polygon points="12,130 '+points+' 988,130" fill="#15988010"/><polyline points="'+points+'" fill="none" stroke="#168a72" stroke-width="2.5"/>'+rows.map((r,i)=>'<circle cx="'+x(i)+'" cy="'+y(r.ms)+'" r="5" fill="'+(r.state==='ok'?'#168a72':'#e16c4d')+'"><title>'+time(r.ts)+' · '+ms(r.ms)+' · '+label[r.state]+'</title></circle>').join('')+'</svg><div class="row dim"><span>'+time(rows[0].ts)+'</span><span>最高 '+ms(peak)+' · '+rows.length+' 次</span><span>'+time(rows.at(-1).ts)+'</span></div>';
}
function logs(){
  const incidents=[],open=new Map();
  for(const r of data.rows){
    if(r.state==='error'){
      const last=open.get(r.id);
      if(last&&last.detail===r.detail&&last.code===r.code){last.count++;continue}
      const entry={...r,count:1};incidents.push(entry);open.set(r.id,entry);
    }else if(r.state==='ok'&&open.has(r.id)){
      for(const entry of incidents)if(entry.id===r.id&&!entry.end)entry.end=r.ts;
      open.delete(r.id);
    }
  }
  const errors=incidents.reverse(),pages=Math.max(1,Math.ceil(errors.length/12));
  page=Math.min(Math.max(0,page),pages-1);
  $('logs').innerHTML=errors.slice(page*12,page*12+12).map(r=>'<p><span>'+time(r.ts)+'</span><b>'+name(r.id)+'</b><span>'+(r.end?'已恢复':'待复查')+'</span><span>'+(r.code||'连接异常')+' · '+r.detail+' × '+r.count+(r.end?' · 恢复于 '+time(r.end):'')+'</span></p>').join('')||'<p>暂无异常记录</p>';
  $('prev').disabled=!page;$('next').disabled=page+1>=pages;$('page').textContent=(page+1)+' / '+pages+' 页 · 共 '+errors.length+' 条';
}
function render(){
  const latestRows=data.services.map(s=>latest(s[0])),live=latestRows.filter(r=>['ok','error'].includes(r.state)),good=live.filter(r=>r.state==='ok').length,bad=live.length-good;
  const today=data.rows.filter(r=>['ok','error'].includes(r.state)&&r.ts>=data.now-86400);
  const rate=today.length?(today.filter(r=>r.state==='ok').length*100/today.length).toFixed(1):'—';
  const healthy=live.filter(r=>r.state==='ok').map(r=>r.ms);
  const avg=healthy.length?Math.round(healthy.reduce((a,b)=>a+b)/healthy.length):'—';
  const ring='<svg viewBox="0 0 40 40" width="50"><circle cx="20" cy="20" r="16" stroke="#ffffff30" stroke-width="4" fill="none"/><circle cx="20" cy="20" r="16" stroke="#74dbc1" stroke-width="4" stroke-linecap="round" transform="rotate(-90 20 20)" stroke-dasharray="'+(good/(live.length||1)*100.53)+' 101" fill="none"/></svg>';
  $('metrics').innerHTML='<div>当前运行状态'+ring+'<strong>'+(!live.length?'等待检测':bad?'部分异常':'运行正常')+'</strong><small>'+good+' 项正常 · '+bad+' 项异常 · '+(latestRows.length-live.length)+' 项未验证</small></div>'+
    '<div class="'+(bad?'issue':'')+'">异常服务<strong>'+bad+'<span>/ '+live.length+'</span></strong><small>仅统计已接入服务</small></div>'+
    '<div>近 24 小时检测成功率<strong>'+rate+'<span>%</span></strong><small>共 '+today.length+' 次接口检测</small></div>'+
    '<div>平均响应时间<strong>'+avg.toLocaleString()+'<span>ms</span></strong><small>本轮正常服务</small></div>';
  $('list').innerHTML=data.services.map(([id,title,provider])=>{
    const r=latest(id),rows=series(id).slice(-30);
    const bars='<em class="none"></em>'.repeat(30-rows.length)+rows.map(v=>'<em class="'+(v.state==='pending'?'none':v.state)+'" title="'+time(v.ts)+' · '+label[v.state]+' · '+ms(v.ms)+'"></em>').join('');
    return '<tr tabindex="0" data-id="'+id+'"><td><b>'+title+'</b><small>'+provider+'</small></td><td>'+badge(r.state)+'</td><td>'+ms(r.ms)+'</td><td><div class="bars">'+bars+'</div></td><td>'+(r.code?r.code+' · ':'')+r.detail+'</td><td>›</td></tr>';
  }).join('');
  document.querySelectorAll('tr[data-id]').forEach(row=>{row.onclick=()=>detail(row.dataset.id);row.onkeydown=e=>{if(e.key==='Enter')row.click()}});
  if(!$('service').options.length)$('service').innerHTML=data.services.map(([id,title])=>'<option value="'+id+'">'+title+'</option>').join('');
  chart();logs();
}
function warn(text){$('alert').hidden=!text;$('alert').textContent=text}
async function poll(){
  if(stopped||polling)return;polling=true;
  try{
    const res=await fetch('/api/status'+(data?'?after='+data.last:''));
    if(!res.ok)throw Error();
    const update=await res.json();
    // 首次为完整历史，后续只接收上次时间戳之后的检测批次。
    const history=update.rows??(update.append?data.rows.concat(update.append):data.rows);
    delete update.append;
    data={...data,...update,rows:history};
    if(history.length&&history[0].ts<update.now-7*86400)data.rows=history.filter(r=>r.ts>=update.now-7*86400);
    warn('');
    if(document.activeElement!==$('interval'))$('interval').value=data.period;
    $('time').textContent=(data.last?'最近检测 '+time(data.last):'尚无检测记录')+'　·　'+(data.busy?'正在检测…':data.period?'下次检测 '+time(data.last+data.period):'已暂停自动检测');
    $('refresh').disabled=data.busy||data.now-data.last<8;
    $('refresh').querySelector('span').textContent=data.busy?'检测中…':data.now-data.last<8?'请稍候':'立即检测';
    const key=[data.last,data.busy,data.rows.length,Math.floor(data.now/60)].join('/');
    if(key!==previous){render();previous=key}
  }catch{warn('无法连接本机监控服务。请重新打开桌面快捷方式，以下为上次结果。')}
  finally{polling=false}
}
async function action(path){
  try{
    const r=await fetch('/api/'+path,{method:'POST',headers:{'X-Monitor':'1'}});
    if(!r.ok)throw Error();
    if(path==='stop'){window.clearWords?.();stopped=true;$('dialog').close();warn('监控已停止。再次打开桌面快捷方式即可启动。');$('interval').disabled=$('refresh').disabled=true;return}
    await poll();
  }catch{warn('本机服务操作失败，请重新打开监控面板。')}
}
$('settings').onclick=()=>{
  dialog('监控设置','<p>当前仅在这台电脑上运行。关闭网页后继续检测，退出服务或关机后停止。</p><p>在顶部选择检测间隔或暂停。检测历史在本机保留 7 天。</p><p class="dim">监控地址仅允许本机访问。接口返回正常不代表具体账号一定能完成同步。</p><a href="/api/export" download>导出检测记录 CSV</a><button id="stop">停止本机监控服务</button>');
  $('stop').onclick=()=>action('stop');
};
$('close').onclick=()=>$('dialog').close();
$('refresh').onclick=()=>action('check');
$('interval').onchange=e=>action('period/'+e.target.value);
$('service').onchange=chart;
$('prev').onclick=()=>{page--;logs()};$('next').onclick=()=>{page++;logs()};
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('nav button').forEach(n=>n.setAttribute('aria-selected',String(n===b)));
  $('ai').hidden=b.dataset.tab!=='ai';
  $('words').hidden=b.dataset.tab!=='words';$('people').hidden=b.dataset.tab!=='people';$('reports').hidden=b.dataset.tab!=='reports';document.querySelector('.heading').hidden=!['home','events'].includes(b.dataset.tab);
  window.wordView?.(b.dataset.tab);
  $('title').textContent=b.textContent;$('events').hidden=b.dataset.tab!=='events';$('home').hidden=b.dataset.tab!=='home';
});
poll();setInterval(()=>{if(!document.hidden)poll()},4000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll()});
