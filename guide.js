/* 一次性的使用引导。仅记录引导偏好，不请求网络、不读取密钥、不修改学习进度。
 * 真实操作通过app.js提供的回调执行；设置可随时重新打开。
 */
window.VocabGuide=(()=>{
  const KEY='wordspace-guide-v1';let config,dialog,step=0,timer,previousFocus;
  const steps=[
    {tag:'01 · 收集',title:'从你遇到的一个词开始',body:'添加时先输入英文。中文义、音标和词性优先从本地匹配；其他内容需要时再展开。',points:['按回车或点「保存并继续」连录多个词，点「完成」退出。','例句和近义词可按需补充；已有内容由你决定是否覆盖。'],example:'retain',sub:'保留；记住 · verb'},
    {tag:'02 · 回忆',title:'先想一想，再看答案',body:'新词先选词义，下一题再选词性，两题都对并评为正确或轻松才通过。无词性的词只测词义。间隔至少 30 分钟连续通过两轮后解锁进阶。',points:['词性回忆：选择正确词性，多词性题会标明需要选择的数量，选好后点击确认。','拼写和填空使用内置英文键盘；例句可点击词块排序或拖到插入竖线处。点击“检查答案”后才核对顺序。','中途退出后可在首页继续上次练习。首页的「同义词辨认」独立计分，可用 DeepSeek 查找库内词对和待补充的词。'],example:'retain → ?',sub:'首次进入会自动演示操作，触碰界面即可继续'},
    {tag:'03 · 评分',title:'按刚才的真实表现评分',body:'评分按钮就在核心答案下方。每种能力单独安排复习，不需要把同一个词全部判成“会”或“不会”。',points:['忘记：想不起来或答错；模糊：很慢、靠提示或不确定。','正确：能独立答对；轻松：准确且很快。看过提示或犹豫时不要选择轻松。'],example:'忘记 · 模糊 · 正确 · 轻松',sub:'答错约30分钟后重试，其他间隔按表现延长'},
    {tag:'04 · 保留',title:'把进步留在自己手里',body:'词库和复习记录默认先在本机保存。到“数据与设置”定期导出完整JSON备份，换设备时再导入。',points:['清理应用数据或卸载可能删除本机记录，备份要另存。','覆盖安装会保留应用私有数据，但正式升级前仍建议导出一次备份。'],example:'录词 → 回忆 → 使用 → 复习',sub:'随时可在设置里重新查看这份引导'},
    {tag:'05 · AI 补全',title:'单词补全或一键补全词库',body:'单个词可在词库展开后点击“DeepSeek 补全”；整本词库可到“数据与设置 → 内容补全和专项学习”点击“一键补全”。先配置自己的 API Key。',points:['批量模式逐词发送英文和汉译，必要时附带该词原句以核验词义和补充例句汉译，可随时停止。','生成与核验结果会保存在本机，后续优先读取缓存。费用提示会在开始前显示。','批量模式只填空字段，每完成一个词立即保存；翻译失败时保留其他可用资料，并显示具体原因。默认词典也只作为核验线索。'],example:'配置 → 一键补全 → 生成与核验 → 保存',sub:'AI 内容可能出错，重要词义仍可在详情里修改'},
    {tag:'06 · 同步',title:'注册账号，跨设备继续学习',body:'打开“数据与设置”的跨设备同步，先点“检查并修复同步连接”。填写账户名和密码创建词间账号，已有账号直接登录。',points:['新版始终使用内置词间服务，旧版残留的手动项目配置不会再挡住同步。','注册或登录后必须完成首次双向合并才会显示成功；账号密码只用于词间同步服务。','登录过期时会回到登录表单，本机词库不会因此删除。'],example:'检查连接 → 注册或登录 → 双向安全合并',sub:'建议在换手机前先导出一次完整备份'}
  ];
  function markSeen(){try{localStorage.setItem(KEY,'done');}catch{}}
  function close(action){if(dialog?.open)dialog.close();markSeen();document.activeElement?.blur?.();window.AndroidHost?.dismissKeyboard?.();if(action)action();else if(previousFocus?.isConnected&&!/^(INPUT|TEXTAREA)$/.test(previousFocus.tagName))previousFocus.focus({preventScroll:true});}
  function render(){
    const s=steps[step],last=step===steps.length-1,hasWords=typeof config.hasWords==='function'?config.hasWords():config.hasWords;
    dialog.innerHTML=`<div class="guide-top"><span class="guide-tag">快速上手 · ${step+1} / ${steps.length}</span><button type="button" class="guide-close" aria-label="关闭使用引导">×</button></div><div class="guide-progress" aria-label="使用引导进度">${steps.map((_,i)=>`<span class="${i<=step?'done':''}"></span>`).join('')}</div><div class="guide-body"><span class="guide-tag">${s.tag}</span><h2 id="guide-title" tabindex="-1">${s.title}</h2><p>${s.body}</p><div class="guide-example"><strong>${s.example}</strong><span>${s.sub}</span></div><ul>${s.points.map(p=>`<li>${p}</li>`).join('')}</ul></div><div class="guide-footer"><button type="button" class="button quiet" id="guide-prev" ${step===0?'disabled':''}>上一步</button><button type="button" class="button primary" id="guide-next">${last?(hasWords?'开始学习':'添加第一个词'):'下一步'}</button></div><div class="guide-extra">${last&&!hasWords?'<button type="button" class="button quiet" id="guide-demo">用4个示例词体验</button>':'<button type="button" class="button quiet" id="guide-skip">暂时跳过</button>'}</div>`;
    dialog.querySelector('.guide-close').onclick=()=>close();dialog.querySelector('#guide-prev').onclick=()=>{if(step>0){step--;render();}};
    dialog.querySelector('#guide-next').onclick=()=>{if(!last){step++;render();}else close(hasWords?()=>config.navigate('today'):config.addWord);};
    if(dialog.querySelector('#guide-demo'))dialog.querySelector('#guide-demo').onclick=()=>close(config.loadDemo);
    if(dialog.querySelector('#guide-skip'))dialog.querySelector('#guide-skip').onclick=()=>close();
    dialog.scrollTop=0;dialog.querySelector('#guide-title').focus({preventScroll:true});
  }
  function open(){
    clearTimeout(timer);if(!config)return;if(document.querySelector('dialog[open]'))return;
    dismissCue();cueSeen.clear();try{localStorage.removeItem(CUE_KEY);}catch{}
    previousFocus=document.activeElement;step=0;
    if(!dialog){dialog=document.createElement('dialog');dialog.id='usage-guide';dialog.setAttribute('aria-labelledby','guide-title');dialog.addEventListener('cancel',e=>{e.preventDefault();close();});dialog.addEventListener('close',markSeen);document.body.append(dialog);}
    render();dialog.showModal();dialog.querySelector('#guide-title').focus({preventScroll:true});
  }
  const CUE_KEY='wordspace-action-cues-v1';
  let cueSeen=new Set(),cue,cueTimer,cueFrame,lastScreen='';
  try{cueSeen=new Set(JSON.parse(localStorage.getItem(CUE_KEY)||'[]'));}catch{}
  function dismissCue(){
    clearTimeout(cueTimer);
    if(cue){cue.element.remove();cue=null;}
  }
  function cueForScreen(){
    const modal=document.querySelector('dialog[open]');
    if(modal){
      if(modal.id==='editor')return {key:'editor',target:modal.querySelector('[name="word"]'),kind:'tap'};
      if(modal.id==='usage-guide')return null;
      return {key:'dialog-'+modal.id,target:modal.querySelector('textarea,input,.button.primary'),kind:'focus'};
    }
    if(document.querySelector('.sentence-puzzle'))return {key:'sentence',target:document.querySelector('.sentence-answer'),from:document.querySelector('.sentence-bank [data-tile-id]'),kind:'drag'};
    if(document.querySelector('.rating-area'))return {key:'rating',target:document.querySelector('.recommended-rating')||document.querySelector('[data-rating]'),kind:'tap'};
    if(document.querySelector('.spelling-keyboard'))return {key:'spelling',target:document.querySelector('.spelling-keyboard'),kind:'focus'};
    if(document.querySelector('.choice-question'))return {key:'choices',target:document.querySelector('.choice-grid'),kind:'focus'};
    if(document.querySelector('.word-list'))return {key:'library',target:document.querySelector('.word-item'),kind:'tap'};
    if(document.querySelector('#home-add-word'))return {key:'home',target:document.querySelector('#home-add-word'),kind:'tap'};
    return {key:'ai',target:document.querySelector('#complete-library-ai:not(:disabled)'),kind:'tap'};
  }
  function visible(element){
    if(!element?.isConnected||!element.getClientRects().length)return false;
    const r=element.getBoundingClientRect();
    return r.width>0&&r.height>0&&r.top>=0&&r.bottom<=window.innerHeight&&r.left>=0&&r.right<=window.innerWidth;
  }
  function showCue(item){
    if(!visible(item.target)||item.kind==='drag'&&!visible(item.from))return;
    const target=item.target.getBoundingClientRect(),from=item.from?.getBoundingClientRect();
    const parent=item.target.closest('dialog[open]')||document.body;
    const parentBounds=parent===document.body?{left:0,top:0}:parent.getBoundingClientRect();
    const offsetX=parent===document.body?0:parent.scrollLeft,offsetY=parent===document.body?0:parent.scrollTop;
    const layer=document.createElement('div');layer.className='action-cue '+item.kind;layer.setAttribute('aria-hidden','true');
    layer.style.position=parent===document.body?'fixed':'absolute';
    layer.style.left=(target.left-parentBounds.left+offsetX)+'px';layer.style.top=(target.top-parentBounds.top+offsetY)+'px';
    layer.style.width=target.width+'px';layer.style.height=target.height+'px';
    const ring=document.createElement('span');ring.className='action-cue-ring';
    const touch=document.createElement('span');touch.className='action-cue-touch';
    layer.append(ring,touch);
    if(from){
      const sx=from.left+from.width/2-target.left,sy=from.top+from.height/2-target.top;
      const ex=Math.min(target.width-18,32),ey=Math.min(target.height-18,30);
      layer.style.setProperty('--cue-from-x',sx+'px');layer.style.setProperty('--cue-from-y',sy+'px');
      layer.style.setProperty('--cue-to-x',ex+'px');layer.style.setProperty('--cue-to-y',ey+'px');
      const ghost=document.createElement('span');ghost.className='action-cue-word';ghost.textContent=item.from.textContent;
      layer.append(ghost);
    }
    parent.append(layer);cue={element:layer,target:item.target,key:item.key};
    cueSeen.add(item.key);try{localStorage.setItem(CUE_KEY,JSON.stringify([...cueSeen]));}catch{}
    cueTimer=setTimeout(dismissCue,3200);
  }
  function attachActionGuides(){
    const selectors='p.hint,span.hint,.page-heading>p,.study-plan-card>div>p,.cloud-auth-hint,.cloud-direction>p,.empty-actions>span';
    function scan(){
      cueFrame=0;
      document.querySelectorAll(selectors).forEach(source=>{
        if(source.classList.contains('guide-note-source')||source.id||source.textContent.trim().length<12)return;
        if(source.closest('label,.choice-question,.rating-area,.review-primary,.sentence-answer,.sentence-bank,.content-candidate,.ai-cache-note,.ai-batch-card,.cloud-settings,#usage-guide,[role="status"],[role="alert"],[aria-live],.empty'))return;
        if(/目标词：|参考答案|API|费用|密钥|许可|来源|错误|失败|暂无|待补充/.test(source.textContent))return;
        source.classList.add('guide-note-source');
      });
      const item=cueForScreen();
      if(!item){dismissCue();lastScreen='';return;}
      if(item.key!==lastScreen){dismissCue();lastScreen=item.key;}
      if(cue&&!cue.target.isConnected)dismissCue();
      let introSeen=false;try{introSeen=localStorage.getItem(KEY)==='done';}catch{introSeen=true;}
      if(cue||!introSeen||cueSeen.has(item.key)||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      showCue(item);
    }
    const schedule=()=>{if(!cueFrame)cueFrame=requestAnimationFrame(scan);};
    const observer=new MutationObserver(records=>{
      if(records.every(record=>record.target.closest?.('.action-cue,#spelling-text,.spelling-keyboard,#notice')))return;
      schedule();
    });
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
    document.addEventListener('pointerdown',()=>dismissCue(),{capture:true,passive:true});
    document.addEventListener('keydown',dismissCue,{capture:true});
    document.addEventListener('scroll',()=>{dismissCue();schedule();},{capture:true,passive:true});
    window.addEventListener('resize',()=>{dismissCue();schedule();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)dismissCue();else schedule();});
    scan();
  }
  function init(options){config=options;attachActionGuides();let seen=false;try{seen=localStorage.getItem(KEY)==='done';}catch{}if(!seen){const showWhenFree=()=>{if(document.querySelector('dialog[open]')){timer=setTimeout(showWhenFree,500);return;}open();};timer=setTimeout(showWhenFree,250);}}
  return {init,open};
})();
