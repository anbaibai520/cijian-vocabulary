/*
 * 界面与应用编排。领域计算在 core.js，外部数据查询在 providers.js。
 * 状态只在 commit() 成功写入后更新；磁盘配额/浏览器禁用存储时不假装保存成功。
 * 所有用户/接口内容均通过 textContent 或 escapeHTML 输出，避免导入恶意 HTML。
 */
(() => {
  'use strict';
  const C=window.VocabCore, STORAGE_KEY='wordspace-v1';
  window.VocabSession=window.VocabReviewView.practiceSession(C);
  const $=s=>document.querySelector(s);
  // 外观偏好独立于词库版本；切换主题不触碰复习与词条数据。
  let theme='blue';
  try{theme=localStorage.getItem('wordspace-theme')||'blue';}catch{}
  if(!['blue','dark','mono','glass'].includes(theme))theme='blue';
  document.documentElement.dataset.theme=theme;
  $('#theme-select').value=theme;
  $('#theme-select').onchange=e=>{document.documentElement.dataset.theme=e.target.value;try{localStorage.setItem('wordspace-theme',e.target.value);}catch{notice('外观已切换，但浏览器未允许保存偏好。',true);}};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=n=>new Date(n).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  let state={version:C.VERSION,words:[],logs:[],plan:C.normalizePlan()},view='today',search='',session=null,selectedId=null,lookupToken=0,pendingReferences=[];
  let storageHealthy=true,practiceType='all',definitionMode='both';
  try{definitionMode=(window.VocabProfile||localStorage).getItem('wordspace-definition-mode')||'both';}catch{}
  if(!['zh','en','both'].includes(definitionMode))definitionMode='both';
  let libraryStatus='all',libraryPos='all',librarySort='added',librarySelecting=false,librarySelection=new Set(),actionWordId=null;
  let libraryCollection='all';
  const AI_BATCH_FIELDS=['meaning','pos','definition','example','family','collocations','synonyms'],AI_BATCH_PAIRS=[['morphologyPrompt','morphologyAnswer'],['synonymPrompt','synonymAnswer'],['transferPrompt','transferAnswer']];
  function batchRecordKey(word){return 'cijian-ai-batch-v1:'+JSON.stringify([word.id,word.word,word.meaning]);}
  function batchRecord(word){try{return (window.VocabProfile||localStorage).getItem(batchRecordKey(word));}catch{return null;}}
  const needsAICompletion=word=>{
    if(word.synonymPrompt&&word.synonymAnswer&&(!word.synonymExplanation||word.synonymExplanationKey!==window.VocabContentKit.explanationKey(word)))return true;
    const record=batchRecord(word);
    if(record==='pending'||record==='rejected'||(word.example&&!word.exampleTranslation))return true;
    return !record&&(AI_BATCH_FIELDS.some(name=>!String(word[name]||'').trim())||AI_BATCH_PAIRS.some(([prompt,answer])=>!String(word[prompt]||'').trim()&&!String(word[answer]||'').trim()));
  };
  let aiBatch=null,paintBatchResult=null;
  const Syn=window.VocabSynonymPractice;
  const synonymAI=window.VocabSynonymAI.create(C,{
    getItem:key=>(window.VocabProfile||localStorage).getItem(key),setItem:(key,value)=>(window.VocabProfile||localStorage).setItem(key,value),removeItem:key=>(window.VocabProfile||localStorage).removeItem(key)
  });
  const synonymSlot=kind=>'cijian-synonym-round-v1:'+kind;
  let synonymTab='inside',synonymJob=null,synonymMessage='';
  try {state=window.VocabStorage.load().state;}
  catch(e){storageHealthy=false;setTimeout(()=>notice('本地数据无法读取。为保护旧数据，已暂停写入；请先到设置导出原始数据。'+e.message,true),0);}
  state.plan=C.normalizePlan(state.plan);
  let checkpointTimer;
  function persistSession(){
    clearTimeout(checkpointTimer);
    if(!session)return true;
    if(session.drill){
      const slot=window.VocabProfile||localStorage;
      try{
        const snapshot=window.VocabSession.snapshot(session,state.words);
        if(snapshot)slot.setItem('cijian-errors-v1',JSON.stringify(snapshot));
        else slot.removeItem('cijian-errors-v1');
        return true;
      }catch{notice('错题进度保存失败，请检查存储空间。',true);return false;}
    }
    if(session.special){
      // 专项与每日练习可同时暂停。绝不把这个断点写到每日练习的存储位置。
      try{
        const key=synonymSlot(session.special),saved=Syn.snapshot(session);
        if(saved)(window.VocabProfile||localStorage).setItem(key,JSON.stringify(saved));else (window.VocabProfile||localStorage).removeItem(key);
      }catch{notice('专项进度未保存，请检查可用空间。日常练习不受影响。',true);}
      return true;
    }
    try{window.VocabStorage.saveSession(window.VocabSession.snapshot(session,state.words));return true;}
    catch(error){notice('练习进度保存失败：'+error.message,true);return false;}
  }
  function scheduleCheckpoint(){clearTimeout(checkpointTimer);checkpointTimer=setTimeout(persistSession,300);}
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persistSession();});
  window.addEventListener('pagehide',persistSession);
  // 云端只是本机保存后的副本。收到远端资料时先写入同一份可靠本地存储，
  // 这样断网、Supabase 暂停或升级失败都不会影响继续学习。
  let appInitialized=false;
  const cloudSync=window.VocabCloudSync?.create({
    onRemoteState(next){
      try{window.VocabStorage.save(next);state=next;state.plan=C.normalizePlan(state.plan);if(appInitialized&&!session)render();}
      catch(error){throw new Error('云端已读取，本机保存失败：'+error.message);}
    },
    onStatus(){if(appInitialized&&view==='settings')window.dispatchEvent(new Event('cijian-cloud-status'));}
  });
  window.CijianGenerateForAccount=cloudSync?.generateForAccount;
  window.CijianGeneratedVocabulary={queue:(input,rows)=>cloudSync?.queueGenerated(input,rows)};
  let lastPointerAction=null;
  document.addEventListener('pointerdown',event=>{lastPointerAction={target:event.target.closest('button,summary,input,textarea,a')||event.target,time:Date.now()};},{capture:true,passive:true});
  document.addEventListener('pointercancel',()=>{lastPointerAction=null;},{capture:true,passive:true});
  document.addEventListener('keydown',()=>{lastPointerAction=null;},{capture:true});
  document.addEventListener('click',event=>{
    if(!event.detail||!lastPointerAction||Date.now()-lastPointerAction.time>900)return;
    const original=lastPointerAction.target;
    if(!event.composedPath().includes(original)&&!original.contains(event.target)){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  let noticeTimer;
  function notice(message,error=false){clearTimeout(noticeTimer);const n=$('#notice');n.textContent=message;n.className=error?'visible error':'visible';const close=document.createElement('button');close.type='button';close.setAttribute('aria-label','关闭提示');close.textContent='×';close.onclick=()=>{n.className='';};n.append(close);if(!error)noticeTimer=setTimeout(()=>{n.className='';},2600);}
  // 提交后先释放网页焦点，再让原生壳收起IME；新页面不主动把焦点交给搜索框。
  function dismissKeyboard(){document.activeElement?.blur?.();window.AndroidHost?.dismissKeyboard?.();}
  function closeEditor(){dismissKeyboard();$('#editor').close();requestAnimationFrame(dismissKeyboard);}
  // 写入边界：先落盘，再切换内存对象。调用方在 commit 抛错时不前进题目索引。
  function commit(next){
    if(window.VocabProfile?.changed())throw Error('当前账号已切换，请刷新页面。');
    if(!storageHealthy)throw new Error('本地存储异常，当前无法保存；请先导出原始数据并检查浏览器设置。');
    try {window.VocabStorage.save(next);state=next;syncNativeReminder();cloudSync?.markLocalChange(state);}
    catch(e){throw new Error('保存失败，本次内容未提交。'+e.message+' 请导出备份并检查可用空间。');}
  }
  // 提醒既包含全部到期复习，也包含今天仍可主动开启的新词。否则“没有到期题、
  // 但还有新词额度”会被原生层误记为任务已完成。
  function pendingPlanCount(plan){return plan.tasks.length+Math.min(plan.remainingNew,plan.waitingWords);}
  // 仅向原生提醒保存“今天还有几项任务”这一摘要，不传输词库、答案或学习记录。
  function syncNativeReminder(count){if(!window.AndroidHost?.updateReminderProgress)return;const plan=Number.isFinite(count)?null:C.studyPlan(state.words,state.logs,Date.now(),state.plan,'all'),pending=Number.isFinite(count)?count:pendingPlanCount(plan);const day=new Date().toLocaleDateString('sv-SE');try{window.AndroidHost.updateReminderProgress(Math.max(0,Math.min(10000,pending)),day);}catch{}}
  function safe(action){try{action();}catch(e){notice(e.message,true);}}
  // 切换页面结束当前临时会话；已评分题持久化，未评分回答不冒充学习记录。
  function navigate(name){
    if(!persistSession())return;
    listObserver?.disconnect();
    const order=['today','library','settings','synonyms'],dir=Math.sign(order.indexOf(name)-order.indexOf(view));
    dismissKeyboard();view=name;session=null;document.body.classList.remove('is-reviewing','has-app-keyboard');render();window.scrollTo(0,0);
    if(dir&&window.matchMedia('(prefers-reduced-motion: no-preference)').matches)
      $('#view').animate?.([{opacity:.65,translate:(dir*8)+'px 0'},{opacity:1,translate:'0 0'}],{duration:160,easing:'ease-out'});
  }
  // Android 返回键先交给网页处理：背诵、词库和设置均回到首页；只有首页才允许原生退到桌面。
  window.CijianNavigation={back(){
    if(session?.special){navigate('synonyms');return true;}
    if(session){if(!persistSession())return true;dismissKeyboard();session=null;view='today';document.body.classList.remove('is-reviewing','has-app-keyboard');renderToday();window.scrollTo(0,0);return true;}
    if(view!=='today'){navigate('today');return true;}
    return false;
  }};
  function resetLibraryFilters(){search='';libraryStatus='all';libraryPos='all';librarySort='added';libraryCollection='all';selectedId=null;librarySelecting=false;librarySelection.clear();}
  function enterFullLibrary(){resetLibraryFilters();navigate('library');}
  function label(t){return C.TYPES[t];}
  function wordById(id){return state.words.find(w=>w.id===id);}
  function bindQuestionWords(blocked=[]){
    const host=$('.review-card');if(!host)return;
    const walker=document.createTreeWalker(host,NodeFilter.SHOW_TEXT),nodes=[];
    while(walker.nextNode()){
      const node=walker.currentNode;
      if(node.parentElement.closest('.review-primary,.review-notes')&&!node.parentElement.closest('button,summary'))nodes.push(node);
    }
    for(const node of nodes){
      const fragment=document.createDocumentFragment();
      for(const part of node.textContent.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*)/g)){
        if(!/^[A-Za-z]/.test(part)||blocked.includes(C.key(part))){fragment.append(document.createTextNode(part));continue;}
        const button=document.createElement('button');button.type='button';button.className='question-word';
        button.textContent=part;button.setAttribute('aria-label','查看单词 '+part);
        button.onclick=()=>openQuestionWord(part);
        fragment.append(button);
      }
      node.replaceWith(fragment);
    }
  }
  function openQuestionWord(text){
    let dialog=$('#question-word-dialog');
    if(!dialog){
      dialog=document.createElement('dialog');dialog.id='question-word-dialog';dialog.setAttribute('aria-label','添加题目单词');
      dialog.innerHTML='<h2></h2><p data-original></p><p data-meaning></p><div class="dialog-footer"><button type="button" class="button" data-close>继续答题</button><button type="button" class="button primary" data-add>添加到词库</button></div>';
      document.body.append(dialog);dialog.querySelector('[data-close]').onclick=()=>dialog.close();
      let outsideDown=false;
      const outside=event=>{const r=dialog.getBoundingClientRect();return event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom;};
      dialog.addEventListener('pointerdown',event=>{outsideDown=outside(event);});
      dialog.addEventListener('click',event=>{if(outsideDown&&outside(event))dialog.close();outsideDown=false;});
    }
    const original=text.toLowerCase().replace(/’/g,"'"),word=window.VocabEnrichment.lemma(original,window.VocabDictionaryData||{}),existing=state.words.find(item=>C.key(item.word)===C.key(word));
    const local=window.VocabEnrichment.localLookup(word,window.VocabDictionaryData||{});
    dialog.querySelector('h2').textContent=word;
    const originalLine=dialog.querySelector('[data-original]');originalLine.hidden=word===original;originalLine.textContent='原文词形：'+original;
    dialog.querySelector('[data-meaning]').textContent=existing?'已在词库中。'+existing.meaning:local?.meaning?'本地词典参考：'+local.meaning:'本地词典暂无释义，添加后可用 DeepSeek 补全。';
    const add=dialog.querySelector('[data-add]');add.disabled=Boolean(existing);add.textContent=existing?'已在词库':'添加到词库';
    add.onclick=()=>safe(()=>{
      if(state.words.some(item=>C.key(item.word)===C.key(word))){add.disabled=true;add.textContent='已在词库';return;}
      const entry=C.normalizeWord({...local,word,source:'学习题目'});
      commit({...state,words:[...state.words,entry]});
      dialog.close();notice('已将 '+word+' 添加到词库。');
    });
    dialog.showModal();
  }
  function saveAlternative(word,type,answer,add){
    const current=wordById(word.id);
    if(!current||C.ruleScope(current,type)!==C.ruleScope(word,type))throw Error('此题已更新，请重新核对。');
    const next=C.withAlternative(current,type,answer,add);
    commit({...state,words:state.words.map(w=>w.id===current.id?next:w)});
  }
  // 对照卡与反馈使用同一份作答快照。切换词义/词性时销毁上一题的异步回调。
  function openQuestionAudit(word,type,selected){
    const round=session,item=round.queue[round.index],special=!!round.special;
    const paired=!special&&type==='pos'&&round.firstChoice?.index===round.index;
    const inputs=paired?['meaning','pos']:[type];
    const value=k=>k==='meaning'&&paired?round.firstChoice.answer:round.answer;
    const kind=selected||inputs.find(k=>!C.grade(word,k,value(k),round))||type;
    const raw=String(value(kind)||''),q=C.questionFor(word,kind);
    const question={
      prompt:special?item.sentence:kind==='spelling'?$('.review-primary h1')?.textContent||q.prompt:q.prompt,
      answer:special?item.answer:q.answers||q.answer,
      options:special?item.options:kind==='meaning'&&paired?round.firstChoice.options:['meaning','pos'].includes(kind)?round.choiceOptions||[]:[],
      pos:word.pos,studentAnswer:round.skipped?'':raw,skipped:!!round.skipped
    };
    const display=x=>Array.isArray(x)?x.join(' / '):String(x??'').split('|').join(' / ');
    const reference=display(question.answer),mine=round.skipped?'已跳过':raw||'未作答';
    const preview=[word.word,special?question.prompt:q.prompt,question.options?.length?'选项 · '+display(question.options):'', '参考答案 · '+reference,'我的回答 · '+mine].filter(Boolean).join('\n');
    const dialog=document.createElement('dialog');dialog.id='question-audit';dialog.setAttribute('aria-labelledby','audit-title');
    dialog.innerHTML=`<form><div class="dialog-head"><h2 id="audit-title">核对答案</h2><button type="button" class="button quiet" data-close aria-label="关闭">×</button></div>
      <div class="audit-tabs"></div>
      <section class="audit-compare"><div><small>我的回答</small><strong data-mine></strong></div><div><small>参考答案</small><strong data-ref></strong></div></section>
      <details class="audit-prompt"><summary>查看题目与选项</summary><p class="report-preview"></p></details>
      <div class="correction-actions"><button type="button" class="button" data-accept>本题改判正确</button>
        <button type="button" class="button primary" data-remember>以后也接受</button></div>
      <p class="report-note" data-scope></p>
      <p data-error role="alert" class="danger"></p>
      <section class="audit-result" role="status"></section>
      <div class="audit-utilities"><button type="submit" class="button">AI 核查</button><button type="button" data-edit class="button">编辑词条</button></div>
      <p class="report-note">AI 核查会发送本题、你的回答与说明，可能消耗额度。</p>
      <details class="audit-send"><summary>反馈给管理员</summary>
      <label>问题类型<select name="category"><option>答案有误</option><option>选项重复或歧义</option><option>释义或词性</option><option>例句或汉译</option><option>界面与操作</option><option>其他</option></select></label>
      <label>补充说明<textarea name="issue" maxlength="400" rows="2" placeholder="例如另一种拼法也正确，请勿填写个人信息"></textarea></label>
      <p class="report-note">提交会发送上方题目、作答及说明。仅提交反馈不会改变成绩。</p>
      <button type="button" data-report class="button primary">提交给管理员</button><p data-sent role="status"></p></details>
    </form>`;
    document.body.append(dialog);
    const find=s=>dialog.querySelector(s),form=find('form'),status=find('.audit-result'),submit=find('[type="submit"]');
    const live=()=>dialog.open&&session===round&&round.queue[round.index]===item;
    const close=()=>{dialog.close();dialog.remove()};
    dialog.onclose=()=>dialog.remove();find('[data-close]').onclick=close;
    for(const k of inputs){
      const button=document.createElement('button');
      button.type='button';button.className='button';button.textContent=special?'近义词辨认':label(k);
      button.setAttribute('aria-pressed',String(kind===k));
      button.onclick=()=>{
        if(k===kind||!live())return;
        if(form.elements.issue.value.trim()&&!confirm('切换题目会清空当前说明，继续吗？'))return;
        close();openQuestionAudit(word,type,k);
      };
      find('.audit-tabs').append(button);
    }
    find('[data-mine]').textContent=kind==='pos'?mine.replaceAll('|',' / '):mine;
    find('[data-ref]').textContent=reference;
    find('.report-preview').textContent=preview;
    const send=find('[data-report]'),edit=find('[data-edit]'),accept=find('[data-accept]'),remember=find('[data-remember]');
    const manual=!!round.overrides?.[kind]||!!round.accepted,personal=!special&&C.acceptedByUser(word,kind,raw);
    const wrong=special?!C.matchesAnswer(raw,item.answer):C.baseAnswer(word,kind,raw)===false;
    const retried=kind==='context'&&(round.retried||round.sentenceFailed&&raw!==round.firstSentenceAnswer);
    const can=wrong&&!round.skipped&&!!raw.trim()&&!retried;
    accept.hidden=!can||personal;
    remember.hidden=!can||special||!C.validAlternative(word,kind,raw);
    accept.textContent=manual?'撤销本题改判':'本题改判正确';
    remember.textContent=personal?'移除此答案':'以后也接受';
    find('[data-scope]').textContent=personal?'该回答已加入个人答案。移除后，本题将重新判定。':
      !remember.hidden?'“以后也接受”会同时改判这次，仅对你词库中的同一道题生效。':
      !accept.hidden?'仅修改这次作答，不改变词库。':round.skipped?'已跳过的题目不能改判。':retried?'重排仅用于练习，成绩按首次作答记录。':'';
    accept.onclick=()=>{
      if(accept.hidden||!live())return;
      delete round.accepted;round.overrides={...round.overrides,[kind]:!manual};
      close();renderReview();
    };
    remember.onclick=()=>{
      if(remember.hidden||!live())return;
      try{
        saveAlternative(word,kind,raw,!personal);
        delete round.accepted;if(round.overrides)delete round.overrides[kind];
        close();renderReview();
      }catch(e){find('[data-error]').textContent=e.message}
    };
    edit.hidden=!word.id||!wordById(word.id);
    edit.onclick=()=>{close();editWord(wordById(word.id))};
    send.onclick=async()=>{
      if(send.disabled)return;
      const note=find('[data-sent]');
      if(preview.length>2500){note.textContent='题目过长，请先精简词条。';return;}
      send.disabled=true;send.textContent='提交中…';
      try{
        await cloudSync.submitReport({word:word.word,kind,category:form.elements.category.value,question:preview,issue:form.elements.issue.value.trim()});
        if(!live())return;
        send.textContent='已提交';note.textContent='可在「数据与设置 → 我的反馈」查看回复。';
      }catch(e){if(live()){note.textContent=e.message;send.disabled=false;send.textContent='重新提交';}}
    };
    let revision=0;
    form.elements.issue.oninput=()=>{revision++;submit.disabled=false;submit.textContent='AI 核查';status.replaceChildren();};
    form.onsubmit=async event=>{
      event.preventDefault();if(submit.disabled)return;
      const id=++revision;submit.disabled=true;status.textContent='正在核查…';
      try{
        const issue=[round.skipped?'已跳过，仅检查题目。':'请判断 studentAnswer 中的回答是否也可接受，说明与参考答案的区别。',form.elements.issue.value].join('\n');
        const result=await contentEditor.auditQuestion(word,kind,question,issue);
        if(!live()||revision!==id)return;
        const heading=document.createElement('strong'),body=document.createElement('p');
        heading.textContent={ok:'未发现明显问题',ambiguous:'可能有多个合理答案',incorrect:'题目或答案可能有误',unverified:'证据不足，暂时无法判断'}[result.verdict];
        body.textContent=[result.reason,result.explanation].filter(Boolean).join('\n');status.replaceChildren(heading,body);
        submit.textContent='已核查';
      }catch(error){if(live()&&revision===id){status.textContent=error.message;submit.disabled=false;submit.textContent='重试核查';}}
    };
    dialog.showModal();
  }
  // 词义始终四选一。多词性的词改为“全部选出”的多选题，至少保留一个干扰项；
  // 单词性仍保持原来的四选一，避免把简单题变复杂。
  function reviewChoices(w,type,index){
    return window.VocabSession.choices(w,type,state.words);
  }
  const heading=(kicker,title,description)=>`<div class="page-heading"><span class="eyebrow">${kicker}</span><h1>${title}</h1><p>${description}</p></div>`;
  function render(){
    if(!session){document.querySelector('#app-keyboard-portal')?._stopFit?.();document.querySelector('#app-keyboard-portal')?.remove();document.body.classList.remove('is-reviewing','has-app-keyboard');}
    document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===(view==='synonyms'?'today':view)));
    // 移动端导航的选中底板由容器独立移动，按钮本身不改尺寸，避免相邻标签切换时粘连。
    const nav=document.querySelector('.sidebar nav');
    if(nav)nav.dataset.activeIndex=String(['today','library','settings'].indexOf(view==='synonyms'?'today':view));
    if(view==='today')renderToday();else if(view==='library')renderLibrary();else if(view==='synonyms')renderSynonyms();else renderSettings();
  }
  // 到期任务由领域层生成。UI 只按用户选择的题型过滤，不改动持久化日程。
  // 首页筛选不再借用原生 select 弹窗：选项在触发点下方展开，切换后保持当前滚动位置。
  function practiceControlsHTML(){
    const picker=(id,label,value,items)=>`<details class="home-choice" id="${id}"><summary><span>${label}</span><strong>${esc(items.find(([key])=>key===value)?.[1]||'请选择')}</strong></summary><div class="home-choice-menu" role="listbox" aria-label="${label}">${items.map(([key,name])=>`<button type="button" data-${id}="${esc(key)}" class="${key===value?'active':''}" role="option" aria-selected="${key===value}">${esc(name)}</button>`).join('')}</div></details>`;
    return `<div class="practice-controls">${picker('practice-type','练习范围',practiceType,[['all','所有到期练习'],...C.DAILY_TYPES.map(type=>[type,C.TYPES[type]])])}${picker('definition-mode','释义显示',definitionMode,[['zh','汉译'],['en','英文释义'],['both','二者都要']])}</div>`;
  }
  function placeMenu(){
    const menu=document.querySelector('.home-choice[open]');if(!menu)return;
    const rect=menu.querySelector('summary').getBoundingClientRect(),nav=document.querySelector('.sidebar nav');
    const floor=nav&&getComputedStyle(nav).position==='fixed'?Math.min(innerHeight,nav.getBoundingClientRect().top):innerHeight;
    const above=rect.top-16,below=floor-rect.bottom-16;
    // 打开时确定方向，滚动只更新可用高度。
    const requested=Math.min(260,menu.lastElementChild.scrollHeight+2);
    const up=menu.dataset.side?menu.dataset.side==='up':below<requested&&above>below;
    menu.dataset.side=up?'up':'down';
    menu.classList.toggle('opens-up',up);
    menu.style.setProperty('--menu-room',Math.max(48,Math.min(260,up?above:below))+'px');
  }
  window.addEventListener('resize',placeMenu);
  window.addEventListener('scroll',placeMenu,{passive:true});
  document.addEventListener('pointerdown',event=>{
    const el=event.target.closest('button,summary');if(!el||el.closest('.spelling-keyboard'))return;
    const rect=el.getBoundingClientRect();
    el.style.setProperty('--touch-x',(event.clientX-rect.left)+'px');
    el.style.setProperty('--touch-y',(event.clientY-rect.top)+'px');
    if(document.documentElement.dataset.theme!=='glass'||!el.matches('.button,.select-trigger,.home-add-word,.syn-entry,summary,nav button,.home-choice-menu button')||!el.animate||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    // 只在一次触碰的短时间内重绘按钮，不对整张玻璃卡片持续做模糊动画。
    const light=el.matches('.primary,.dark') ? .09 : .26;
    el._shine?.cancel();
    el.classList.add('lit-glass');
    
    
    const shine=el._shine=el.animate([{'--press-light':light},{'--press-light':0}],{duration:320,easing:'ease-out'});
    shine.onfinish=()=>{if(el._shine===shine){el.classList.remove('lit-glass');el._shine=null;}};
  },{passive:true});
  // 已开的小组也可扩容。当前题放首位，跳过本组已评过的词，绝不提前拉入未到期的题。
  function remainingReview(saved){
    if(saved.admittedIds.size)return [];
    const pending=saved.queue.slice(saved.index);
    if(!saved.shortScope)return pending;
    const seen=new Set(saved.queue.map(task=>task.id));
    const more=C.studyPlan(state.words,state.logs,Date.now(),state.plan,saved.shortScope).tasks;
    return pending.concat(more.filter(task=>!seen.has(task.id)));
  }
  function reviewSize(){
    try{const n=Number((window.VocabProfile||localStorage).getItem('cijian-review-size'));if(Number.isSafeInteger(n)&&n>0)return n;}catch{}
    return 20;
  }
  function studyPlanHTML(planned,upcoming,overall){
    // 完整做完一轮后，当天允许衔接新词，刚到期的旧词继续保留在复习计划中。
    const hasSelectedReview=planned.tasks.length>0,hasAnyReview=overall.tasks.length>0,nextGroup=overall.canStartNew,defaultBatch=Math.max(1,Math.min(planned.plan.newPerDay||8,overall.remainingNew||1));
    const pending=window.VocabSession.restore(window.VocabStorage.loadSession(),state.words);
    const pool=pending?remainingReview(pending):planned.tasks;
    const available=new Set(pool.map(q=>q.id)).size;
    const shortCount=available>1&&pool.length>1?Math.min(pending?.batchSize||reviewSize(),available):0;
    const shortAction=shortCount?`<div class="batch-pick"><label>本轮 <input type="number" inputmode="numeric" id="review-size" min="1" max="${available}" value="${shortCount}" required aria-label="本轮复习词数"> / ${available} 词</label><button type="button" class="button short-round ${!pending&&!nextGroup?'primary':''}" id="short-review">${pending?'从当前题分组':'按词复习'}</button></div>`:'';
    // 结束本轮只释放断点。已评分项在评分时就已写入，未评分项不更动到期时间。
    const endAction=pending?`<details class="end-round"><summary>本轮到此结束</summary>
      <p>已完成 ${pending.index} 项，成绩保留。剩余 ${pending.queue.length-pending.index} 项留待下次，当前未评分的答案会清空。</p>
      <button type="button" class="button" id="end-round">确认结束本轮</button></details>`:'';
    const mainAction=pending?`<button class="button primary home-start" id="resume-review">继续上次练习 <small>${pending.index+1} / ${pending.queue.length}</small></button>`:nextGroup?`<div class="next-group-control"><label>本组新词 <input id="next-group-size" type="number" min="1" max="${Math.min(overall.waitingWords,overall.remainingNew)}" value="${Math.min(defaultBatch,overall.waitingWords)}"> 个</label><button class="button primary home-next-group" id="start-next-group">开始新词 · 先测词义 <span>→</span></button></div>`:hasSelectedReview?`<button class="button ${shortCount?'':'primary'} home-start" id="start-review">${shortCount?'全部复习 · '+planned.tasks.length+' 项':'开始到期复习'} <span>→</span></button>`:hasAnyReview?`<button class="button home-start" id="show-all-review">还有其他到期练习</button>`:overall.waitingWords>0?`<button class="button home-start" disabled>今日新词已达上限</button>`:`<button class="button home-start" disabled>${upcoming.length?'等待下次复习':'今日计划已完成'}</button>`;
    if(!state.words.length)return '<section class="study-plan-card home-study-card intro-plan"><div><span class="eyebrow">TODAY’S PLAN</span><h2>从第一个单词开始</h2><div>输入英文，自动匹配释义。学过的词会按进度安排复习。</div></div><button class="button primary" id="home-add-word">＋ 添加第一个单词</button></section>';
    const activeTasks=pending?pending.queue.slice(pending.index):nextGroup?[]:shortCount?C.shortReview(planned.tasks,state.logs,Date.now(),false,shortCount):planned.tasks;
    const samples=state.logs.slice(-80).filter(r=>r.elapsed>=1000&&r.elapsed<90000);
    const seconds=samples.length?samples.reduce((n,r)=>n+r.elapsed,0)/1000/samples.length:12;
    const estimate=activeTasks.length?'<small class="time-remaining" data-seconds="'+seconds+'">'+(pending?'本轮剩余 ':shortCount?'本组 ':'本轮 ')+activeTasks.length+' 项 · 预计 '+Math.max(1,Math.ceil(activeTasks.length*seconds/60))+' 分钟</small>':'';
    const title=pending?'上次练习尚未完成':nextGroup?'可以开始新词学习':shortCount?'按词分组，每词一题':hasAnyReview?'今天有到期复习':upcoming.length?'本轮已完成，等待下次复习':'今天的计划已完成';
    const active=state.words.filter(w=>!w.draft&&Number.isFinite(w.introducedAt));
    const stages=[0,0,0];for(const w of active)stages[C.meaningPasses(w)]++;
    const meter=`<div class="daily-meter"><div>今日新词 <b>${planned.newToday} / ${planned.plan.newPerDay}</b> · 还可学 ${Math.min(overall.waitingWords,overall.remainingNew)} 个</div><progress aria-label="今日新词" max="${planned.plan.newPerDay||1}" value="${Math.min(planned.newToday,planned.plan.newPerDay)}"></progress><div class="stage-track"><span>初测 ${stages[0]}</span>→<span>复测 ${stages[1]}</span>→<span>进阶 ${stages[2]}</span></div><small>词义、已标注词性各过两次 · 复测间隔 30 分钟</small></div>`;
    return `<section class="study-plan-card home-study-card"><div><span class="eyebrow">TODAY'S PLAN</span><h2>${title}</h2><p>到期复习不设题量上限；每日计划只限制新词数量。</p>${upcoming.length?`<small>下一次到期：${date(Math.min(...upcoming))}</small>`:''}${meter}${estimate}</div><div class="plan-numbers">${nextGroup&&!pending&&hasSelectedReview?`<button id="start-review" class="due-link" aria-label="单独开始到期复习"><strong>${planned.tasks.length}</strong> 道到期复习 ↗</button>`:`<span><strong>${new Set(planned.tasks.map(q=>q.id)).size}</strong> 个词待复习</span>`}<span><strong>${practiceType==='all'?planned.doneToday:overall.tasks.length}</strong> ${practiceType==='all'?'项今日已练':'道全部到期'}</span><span><strong>${planned.waitingWords}</strong> 个等待安排</span></div><div class="home-study-controls">${pending?'':shortAction}<div class="home-action-row">${mainAction}<button type="button" class="home-add-word" id="home-add-word"><span class="home-add-icon">＋</span><span><small>COLLECT A WORD</small><strong>添加新词</strong></span></button></div>${pending?shortAction:''}${endAction}${practiceControlsHTML()}</div><details><summary>调整每日计划</summary><div class="plan-inputs"><label>每天新词<input id="plan-new" type="number" min="0" max="50" value="${planned.plan.newPerDay}"></label><button type="button" class="button" id="save-plan">保存计划</button></div><p class="hint">所有到期复习都会保留，不受每日新词上限和当天练习次数影响。</p></details></section>`;
  }
  let dueRefresh;
  // 只取近七天各能力的最后一次结果。错题练习有独立断点，不改日程和正式成绩。
  function recentErrors(){
    const byId=new Map(state.words.map(w=>[w.id,w])),last=new Map(),cutoff=Date.now()-7*C.DAY;
    for(const row of state.logs){
      if(row.time<cutoff)continue;
      const key=row.wordId+':'+row.type;
      if(!last.has(key)||last.get(key).time<row.time)last.set(key,row);
    }
    return [...last.values()].filter(r=>(r.correct===false||r.rating==='again')&&byId.has(r.wordId)&&
      C.unlockedTypes(byId.get(r.wordId)).includes(r.type)).sort((a,b)=>b.time-a.time)
      .map(r=>({id:r.wordId,type:r.type,due:r.time}));
  }
  function renderToday(){
    clearTimeout(dueRefresh);
    document.body.classList.toggle('is-reviewing',Boolean(session));
    if(session)return renderReview();
    document.querySelector('#app-keyboard-portal')?._stopFit?.();document.querySelector('#app-keyboard-portal')?.remove();document.body.classList.remove('has-app-keyboard');
    document.querySelector('.sentence-drop-marker')?.remove();
    const now=Date.now(),planned=C.studyPlan(state.words,state.logs,now,state.plan,practiceType),overallPlan=practiceType==='all'?planned:C.studyPlan(state.words,state.logs,now,state.plan,'all'),ready=state.words.filter(w=>!w.draft);syncNativeReminder(pendingPlanCount(overallPlan));
    const upcoming=ready.filter(w=>Number.isFinite(w.introducedAt)).flatMap(w=>C.unlockedTypes(w).map(t=>w.review[t].due)).filter(t=>t>now);
    if(upcoming.length)dueRefresh=setTimeout(()=>{
      if(view==='today'&&!session&&!document.querySelector('dialog[open]')){
        const size=$('#next-group-size')?.value;
        renderToday();
        if(size&&$('#next-group-size'))$('#next-group-size').value=size;
      }
    },Math.min(86400000,Math.min(...upcoming)-now+100));
    $('#view').innerHTML=heading('A LITTLE, EVERY DAY','让记忆，长成表达。','旧词优先复习，新词按每日计划逐步加入。')+studyPlanHTML(planned,upcoming,overallPlan)+`
      <button type="button" class="syn-entry" id="open-synonyms"><span class="syn-emblem" aria-hidden="true">≈</span><span><strong>同义词辨认</strong><small>独立专项 · 不计入每日计划</small></span><span aria-hidden="true">→</span></button>
      <details class="learn-paths"><summary>学习方法 · 从认识到使用</summary><div class="path-grid">${[['01','记住意思','看英文，主动回忆核心义。'],['02','主动产出','看释义，尝试拼写英文。'],['03','走进语境','排列例句词块，点击检查后核对顺序。']].map(([n,t,d])=>`<article class="path"><span>${n}</span><h3>${t}</h3><p>${d}</p></article>`).join('')}</div></details>
      <div class="empty-actions"><button class="button" id="load-demo">${state.words.length?'加载或补充示例练习':'加载 4 个示例词'}</button><span>含词性、易混词和新语境练习；保留已有笔记。</span></div>`;
    const mistakes=recentErrors();
    if(mistakes.length){
      const entry=document.createElement('button');entry.className='syn-entry';entry.id='review-errors';
      let paused;
      try{paused=window.VocabSession.restore(JSON.parse((window.VocabProfile||localStorage).getItem('cijian-errors-v1')),state.words);}catch{}
      const currentErrors=new Set(mistakes.map(q=>JSON.stringify([q.id,q.type,q.due])));
      if(paused&&!paused.queue.slice(paused.index).every(q=>currentErrors.has(JSON.stringify([q.id,q.type,q.due]))))paused=null;
      entry.innerHTML='<span class="syn-emblem">↻</span><span><strong>'+(paused?'继续错题练习':'近期错题')+'</strong><small>近 7 天 · '+mistakes.length+' 项 · 不改变复习时间</small></span><span>→</span>';
      $('#open-synonyms').before(entry);
      entry.onclick=()=>{
        session={...(paused||{queue:mistakes,index:0,answer:'',revealed:false,definitionMode,started:Date.now()}),drill:true};
        renderReview();
      };
    }
    if($('#end-round'))$('#end-round').onclick=()=>safe(()=>{
      const saved=window.VocabSession.restore(window.VocabStorage.loadSession(),state.words);
      if(!saved)return renderToday();
      // 先保存本轮学习资格，再清理断点。写入失败时仍可继续原题。
      if(saved.index>0&&!saved.admittedIds.size)commit({...state,plan:{...state.plan,reviewCompletedAt:Date.now()}});
      window.VocabStorage.saveSession(null);
      renderToday();
      notice('已保留完成的成绩，剩余任务未计分。');
    });
    const sizeInput=$('#review-size');
    if(sizeInput)sizeInput.oninput=()=>{
      const note=$('.time-remaining');
      if(!note||$('#resume-review'))return;
      const n=sizeInput.valueAsNumber;
      note.textContent=sizeInput.validity.valid?'本组 '+n+' 项 · 预计 '+Math.max(1,Math.ceil(n*(Number(note.dataset.seconds)||12)/60))+' 分钟':'请输入 1 至 '+sizeInput.max+' 的整数';
    };
    if($('#short-review'))$('#short-review').onclick=()=>{
      if(!sizeInput.reportValidity())return;
      const count=sizeInput.valueAsNumber;
      if(sizeInput.value!==sizeInput.defaultValue)try{(window.VocabProfile||localStorage).setItem('cijian-review-size',String(count));}catch{}
      const saved=window.VocabSession.restore(window.VocabStorage.loadSession(),state.words);
      if(!saved)return startShortReview(practiceType,count);
      if(saved.admittedIds.size)return renderToday();
      const remaining=remainingReview(saved);
      const portion=C.shortReview(remaining,state.logs,Date.now(),true,count);saved.batchSize=count;
      saved.shortScope=saved.shortScope||(remaining.every(t=>t.type===remaining[0].type)?remaining[0].type:'all');
      saved.queue=saved.queue.slice(0,saved.index).concat(portion);
      session=saved;renderReview();
    };
    if($('#resume-review'))$('#resume-review').onclick=()=>{session=window.VocabSession.restore(window.VocabStorage.loadSession(),state.words);if(session)renderReview();else renderToday();};
    if($('#start-review'))$('#start-review').onclick=()=>{const current=C.studyPlan(state.words,state.logs,Date.now(),state.plan,practiceType),tasks=current.tasks;if(!tasks.length)return notice('当前范围没有到期练习；可切换范围或开始新词学习。');session={queue:tasks,index:0,revealed:false,started:Date.now(),answer:'',definitionMode,admittedIds:new Set()};renderReview();};
    if($('#show-all-review'))$('#show-all-review').onclick=()=>{practiceType='all';renderToday();notice('已切换到所有到期练习。');};
    $('#home-add-word').onclick=()=>editWord();
    $('#open-synonyms').onclick=()=>navigate('synonyms');
    if($('#start-next-group'))$('#start-next-group').onclick=()=>safe(()=>{
      const now=Date.now(),current=C.studyPlan(state.words,state.logs,now,state.plan,'all'),batchSize=Math.min(current.remainingNew,50,Math.max(1,Number($('#next-group-size')?.value)||state.plan.newPerDay||8)),batch=state.words.filter(w=>!w.draft&&!Number.isFinite(w.introducedAt)&&C.availableTypes(w).every(t=>w.review[t].attempts===0)&&(practiceType==='all'||C.availableTypes(w).includes(practiceType))).sort((a,b)=>a.createdAt-b.createdAt).slice(0,batchSize);
      if(current.remainingNew<=0)return notice('今天的新词数量已经达到每日上限。',true);
      if(!batch.length)return notice(practiceType==='all'?'没有等待安排的新词。':'等待词中没有支持当前练习范围的词，请切换练习范围。',true);
      const ids=new Set(batch.map(w=>w.id)),tasks=C.queue(batch,now);
      if(!tasks.length)return notice('当前范围无法生成新词练习，请切换练习范围。',true);
      // 仅组题不写入“已学习”：退出本轮时不会把尚未作答的新词误判为完成。
      session={queue:tasks,index:0,revealed:false,started:now,answer:'',definitionMode,admittedIds:ids};renderReview();
    });
    const refreshControls=()=>{const top=window.scrollY,amount=$('#next-group-size')?.value,chosen=$('#review-size')?.valueAsNumber;
      renderToday();const size=$('#review-size');if(size&&chosen>0){size.value=Math.min(chosen,Number(size.max));size.oninput();}if(amount&&$('#next-group-size'))$('#next-group-size').value=amount;requestAnimationFrame(()=>window.scrollTo({top,behavior:'auto'}));};
    // 两个首页菜单共享同一浮层层级：打开一个时收起另一个，避免菜单相互覆盖。
    document.querySelectorAll('.home-choice').forEach(menu=>menu.addEventListener('toggle',()=>{delete menu.dataset.side;if(menu.open){document.querySelectorAll('.home-choice').forEach(other=>{if(other!==menu)other.open=false;});placeMenu();}}));
    document.querySelectorAll('[data-practice-type]').forEach(button=>button.onclick=()=>{practiceType=button.dataset.practiceType;refreshControls();});
    document.querySelectorAll('[data-definition-mode]').forEach(button=>button.onclick=()=>{definitionMode=button.dataset.definitionMode;try{(window.VocabProfile||localStorage).setItem('wordspace-definition-mode',definitionMode);}catch{}refreshControls();});
    if($('#save-plan'))$('#save-plan').onclick=()=>safe(()=>{const plan=C.normalizePlan({...state.plan,newPerDay:Number($('#plan-new').value)});commit({...state,plan});renderToday();notice('每日新词上限已保存；到期复习不限制数量。');});
    if($('#load-demo'))$('#load-demo').onclick=()=>safe(()=>{
      const demos=demoWords(),merged=C.mergeWords(state.words,demos);
      const words=merged.words.map(w=>{const example=demos.find(d=>C.key(d.word)===C.key(w.word));if(!example)return w;const next={...w};for(const fields of Object.values(C.QUESTION_FIELDS))if(fields.every(f=>!w[f]))for(const f of fields)next[f]=example[f];return C.normalizeWord(next);});
      commit({...state,words});notice('示例词与专项练习已就绪，已有内容未覆盖。');render();
    });
  }
  // 同义词页只在进入时读取本机候选。库内需双方都有记录，补充区只列缺少的另一方。
  function savedSynonyms(kind,rows){
    try{return Syn.restore(JSON.parse((window.VocabProfile||localStorage).getItem(synonymSlot(kind))),rows);}catch{return null;}
  }
  function beginSynonyms(rows,previous=null){
    session=previous||Syn.makeRound(rows);
    if(session)renderReview();
  }
  function renderSynonyms(){
    if(session)return;
    const generated=synonymAI.read(state.words),groups=Syn.groups(C,state.words,generated),plan=synonymAI.plan(state.words);
    plan.pairs=generated.length;
    plan.words=state.words;
    const kind=synonymTab,rows=groups[kind],ready=Syn.readyGroups(C,state.words,groups);
    const playable=ready[kind],pending=savedSynonyms(kind,playable);
    const others=ready.contrast,old=savedSynonyms('contrast',others),demo=savedSynonyms('examples',groups.examples);
    const startLabel=(round,list)=>round?'继续专项 · '+(round.index+1)+' / '+round.queue.length:'开始练习 · '+Math.min(10,list.length)+' 题';
    const empty=kind==='inside'?'还没有两个词都已收录的词对。可以识别个人词库，或从补充词汇中收录。':'暂无待补充的近义词。添加新词后可以再次识别。';
    const tabs=[['inside','词库内近义词'],['extra','补充词汇']];
    $('#view').innerHTML=`<section class="syn-hub">
      <button id="syn-home" class="button quiet">← 今日学习</button>
      <h1>同义词辨认</h1>
      <div class="syn-tabs" role="group" aria-label="词汇来源">${tabs.map(([value,name])=>`<button data-syn-tab="${value}" aria-pressed="${kind===value}">${name} <b>${groups[value].length}</b></button>`).join('')}</div>
      <section class="syn-panel">
        <p>${kind==='inside'?'两个词都在个人词库里。':'从已收录的词出发，练习尚未收录的近义词。'}</p>
        ${rows.length?`<button class="button primary" id="syn-start">${startLabel(pending,rows)}</button>
        <details id="syn-list"><summary>查看 ${rows.length} 组词对</summary><div class="syn-pairs"></div></details>`:`<p class="syn-muted">${empty}</p>`}
      </section>
      <section class="syn-panel">
        <div class="syn-line"><h2>DeepSeek 识别</h2><button class="button quiet" id="syn-config">配置</button></div>
        <div id="syn-state" aria-live="polite" role="status"></div>
        <button class="button" id="syn-scan"></button>
      </section>
      ${others.length?`<button class="syn-entry" id="syn-contrast"><span><strong>个人辨析题</strong><small>易混词与搭配 · ${others.length} 题</small></span><span>${old?'继续':'练习'} →</span></button>`:''}
      ${groups.examples.length?`<button class="button quiet" id="syn-examples">${demo?'继续示例练习':'试试内置示例题'} →</button>`:''}
    </section>`;
    $('#syn-home').onclick=()=>navigate('today');
    document.querySelectorAll('[data-syn-tab]').forEach(b=>b.onclick=()=>{
      if(synonymTab!==b.dataset.synTab){synonymTab=b.dataset.synTab;renderSynonyms();}
    });
    if($('#syn-start')){
      const start=$('#syn-start');
      start.disabled=!playable.length;
      start.textContent=playable.length?startLabel(pending,playable):'完成基础检测后解锁';
      start.onclick=()=>beginSynonyms(playable,pending);
      if(playable.length<rows.length)start.insertAdjacentHTML('afterend','<p>还有 '+(rows.length-playable.length)+' 组等待库内单词完成基础检测。</p>');
    }
    if($('#syn-contrast'))$('#syn-contrast').onclick=()=>beginSynonyms(others,old);
    if($('#syn-examples'))$('#syn-examples').onclick=()=>beginSynonyms(groups.examples,demo);
    const list=$('#syn-list');
    if(list){
      let count=0;
      const showMore=()=>{
        const box=list.querySelector('.syn-pairs');box.querySelector('[data-more]')?.remove();
        for(const item of rows.slice(count,count+30)){
          const row=document.createElement('div');row.className='syn-line';
          row.innerHTML=`<span><b lang="en">${esc(item.word)} ≈ ${esc(item.answer)}</b><small>${esc(item.meaning)} · ${esc(item.source)}</small></span>`;
          if(kind==='extra'){
            const add=document.createElement('button');add.className='button';add.textContent='收录';add.setAttribute('aria-label','收录 '+item.answer);
            add.onclick=()=>safe(()=>{
              if(state.words.some(w=>C.key(w.word)===C.key(item.answer)))return renderSynonyms();
              const local=window.VocabEnrichment.localLookup(item.answer,window.VocabDictionaryData||{});
              const entry=C.normalizeWord({word:item.answer,meaning:item.meaning,phonetic:local?.phonetic||'',pos:item.pos,
                example:item.sentence.replace('___',item.answer),synonyms:item.word+' · '+item.note,source:'同义词专项 · '+item.source});
              commit({...state,words:[...state.words,entry]});
              renderSynonyms();if($('#syn-list'))$('#syn-list').open=true;
              notice('已收录 '+item.answer+'，词对已移至「词库内近义词」。');
            });
            row.append(add);
          }
          box.append(row);
        }
        count+=30;
        if(count<rows.length){
          const more=document.createElement('button');more.className='button quiet';more.dataset.more='';more.textContent='显示更多';more.onclick=showMore;box.append(more);
        }
      };
      list.ontoggle=()=>{if(list.open&&!count)showMore();};
    }
    $('#syn-config').onclick=()=>contentEditor.configure();
    paintSynonymJob(plan);
    $('#syn-scan').onclick=()=>{
      if(synonymJob){synonymJob.stop=true;paintSynonymJob();return;}
      if(!plan.batches.length||aiBatch)return;
      const count=plan.total-plan.cached;
      const dialog=document.createElement('dialog');dialog.className='syn-confirm';
      dialog.innerHTML=`<h2>识别 ${count} 个词的近义词？</h2>
        <p>将分 ${plan.batches.length} 批发送英文、简短汉译、词性和相关候选词给 DeepSeek，按你的 API 用量计费。</p>
        <p>结果保存在本机。已识别的词会跳过，补充词汇需手动收录。</p>
        <div class="dialog-footer"><button class="button" data-cancel>取消</button>${plan.batches.length>1?'<button class="button" data-first>先识别 8 个</button>':''}<button class="button primary" data-go>${plan.batches.length>1?'识别全部':'开始识别'}</button></div>`;
      document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
      const first=dialog.querySelector('[data-first]');
      if(first)first.onclick=()=>{dialog.close();runSynonymScan({...plan,batches:plan.batches.slice(0,1)});};
      dialog.querySelector('[data-go]').onclick=()=>{dialog.close();runSynonymScan(plan);};
      dialog.showModal();
    };
  }
  function paintSynonymJob(plan){
    const area=$('#syn-state'),button=$('#syn-scan');if(!area||!button)return;
    const job=synonymJob,total=job?.total??plan?.total??0,done=job?.done??plan?.cached??0;
    area.innerHTML=`<p>已识别 ${done} / ${total} 个词</p>${job?'':'<p>AI 去重后 '+plan.pairs+' 组 · 暂无匹配 '+plan.skipped+' 个词</p>'}<progress max="${total||1}" value="${done}" aria-label="词库识别进度"></progress>`;
    const info=document.createElement('p');info.textContent=job?job.message:synonymMessage||(!total?'先把想学的英文单词加入个人词库。':'');
    if(info.textContent)area.append(info);
    button.disabled=job?job.stop:!plan?.batches.length||Boolean(aiBatch);
    button.textContent=job?(job.stop?'正在停止…':'停止识别'):!total?'等待录入单词':!plan?.batches.length?'已全部识别':aiBatch?'请等词库补全结束':done?'识别剩余 '+(total-done)+' 个词':'识别词库近义词';
  }
  async function runSynonymScan(plan){
    if(synonymJob||!plan.batches.length)return;
    const job=synonymJob={done:plan.cached,total:plan.total,stop:false,message:''};
    const times=[];
    let generated=0,skipped=0,incomplete=0;
    try{
      for(const [index,batch] of plan.batches.entries()){
        // 桌面本地服务每分钟最多 6 次，等待期间也能立即停止，不会自动重试收费请求。
        while(!window.AndroidHost?.generate&&times.length>=6&&!job.stop){
          const wait=61000-(Date.now()-times[0]);if(wait<=0){times.shift();continue;}
          job.message='等待下一批 · '+Math.ceil(wait/1000)+' 秒';paintSynonymJob();
          await new Promise(resolve=>setTimeout(resolve,Math.min(1000,wait)));
        }
        if(job.stop)break;
        if(state.words!==plan.words&&JSON.stringify(state.words.map(w=>[w.word,w.meaning,w.pos]))!==JSON.stringify(plan.words.map(w=>[w.word,w.meaning,w.pos])))throw new Error('词库已更改，请按当前词库继续识别。');
        job.message='正在识别第 '+(index+1)+' / '+plan.batches.length+' 批';paintSynonymJob();
        times.push(Date.now());
        let result;
        try{result=await synonymAI.run(batch,contentEditor);}
        catch(error){if(!error.partial)throw error;result=error.partial;incomplete+=result.invalid;}
        job.done+=result.processed;generated+=result.generated;skipped+=result.skipped;
      }
      synonymMessage=(job.stop?'已停止。':incomplete?'部分完成。':'本次识别完成。')+'已保存 '+generated+' 个词的匹配结果，'+skipped+' 个词暂无合适的近义词。'+(incomplete?incomplete+' 个词的结果无效，可重试。':'');
    }catch(error){synonymMessage='识别暂停，已保存的结果仍可使用。'+error.message;}
    finally{
      synonymJob=null;
      if(view==='synonyms'&&!session)renderSynonyms();
      else notice(synonymMessage);
    }
  }
  let listObserver;
  function renderLibrary(keepSearch=false){
    listObserver?.disconnect();
    const existing=keepSearch&&$('#search')?.closest('.library-compact-bar');
    const mount=existing?document.createElement('div'):$('#view');
    const statusRows=state.words.map(w=>[w,C.statusOf(w)]),statusCounts=Object.fromEntries(['waiting','new','learning','due','reviewing','mastered','draft'].map(key=>[key,statusRows.filter(([,s])=>s.key===key).length]));
    const posLabels={all:'全部词性',verb:'动词',noun:'名词',adjective:'形容词',adverb:'副词',other:'其他',unknown:'未标注'};
    const statusMatches=s=>libraryStatus==='all'||(libraryStatus==='active'?['new','learning','reviewing'].includes(s.key):s.key===libraryStatus);
    let filtered=statusRows.filter(([w,s])=>C.key([w.word,w.meaning,w.tags,w.pos].join(' ')).includes(C.key(search))&&statusMatches(s)&&(libraryPos==='all'||C.posGroups(w).includes(libraryPos)));
    if(libraryCollection!=='all')filtered=filtered.filter(([word])=>(word.collection||'默认词库')===libraryCollection);
    const statusOrder={due:0,learning:1,new:2,waiting:3,reviewing:4,mastered:5,draft:6};
    filtered.sort(([a,sa],[b,sb])=>librarySort==='az'?a.word.localeCompare(b.word):librarySort==='status'?statusOrder[sa.key]-statusOrder[sb.key]||a.word.localeCompare(b.word):librarySort==='due'?Math.min(...C.availableTypes(a).map(t=>a.review[t].due),Infinity)-Math.min(...C.availableTypes(b).map(t=>b.review[t].due),Infinity):b.createdAt-a.createdAt);
    const filteredWords=filtered.map(([w])=>w);
    if(selectedId&&(!wordById(selectedId)||!filteredWords.some(w=>w.id===selectedId)))selectedId=null;
    const activeCount=(statusCounts.new||0)+(statusCounts.learning||0)+(statusCounts.reviewing||0),hasFilter=Boolean(search)||libraryStatus!=='all'||libraryPos!=='all'||librarySort!=='added'||libraryCollection!=='all';
    // 搜索不到英文词时不让用户绕去“添加单词”入口：直接给出当前搜索词。
    // 只对看起来像英文单词/短语的查询展示，避免把中文释义或筛选条件误当新词。
    const suggestedWord=search.trim();
    const canSuggestAdd=filtered.length===0&&/^[A-Za-z][A-Za-z' -]{0,119}$/.test(suggestedWord)&&!state.words.some(w=>C.key(w.word)===C.key(suggestedWord));
    const emptyLibrary=canSuggestAdd?`<div class="empty"><p>词库里还没有「${esc(suggestedWord)}」。</p><button type="button" class="button primary" id="library-add-suggestion">将「${esc(suggestedWord)}」加入词库</button><small>会先优先匹配本地词典；你可选择是否联网补充。</small></div>`:'<div class="empty">当前筛选下没有词条，可清除筛选查看全部内容。</div>';
    // 常用状态只保留为一行切换；细分归类和排序放入按需展开的次级入口。
    const quickGroups=[['all','全部',state.words.length],['due','待复习',statusCounts.due||0],['active','学习中',activeCount],['mastered','已掌握',statusCounts.mastered||0]];
    const rowsHTML=items=>items.map(([w,status])=>{const expanded=!librarySelecting&&w.id===selectedId,chosen=librarySelection.has(w.id);return `<article class="word-row ${expanded?'expanded':''} ${chosen?'chosen':''}" data-word-row="${esc(w.id)}"><div class="word-swipe-actions" aria-label="${esc(w.word)} 的快捷操作"><button type="button" data-word-action="status" data-word-id="${esc(w.id)}">状态</button><button type="button" class="danger" data-word-action="delete" data-word-id="${esc(w.id)}">删除</button></div><button class="word-item ${expanded?'selected':''} ${librarySelecting?'selecting':''}" data-select="${esc(w.id)}" aria-expanded="${expanded}" aria-controls="detail-${esc(w.id)}">${librarySelecting?`<span class="word-pick ${chosen?'checked':''}" aria-hidden="true">${chosen?'✓':''}</span>`:''}<div class="word-item-top"><strong>${esc(w.word)}</strong><span class="memory-status ${status.tone}">${status.label}</span></div><span>${esc(C.conciseMeaning(w.meaning)||'待补充释义')}</span><small>${esc(w.pos||'词性未标注')} <b aria-hidden="true">${librarySelecting?(chosen?'已选择':'选择'):(expanded?'收起⌃':'详情⌄')}</b></small></button>${expanded?`<section class="word-detail word-inline-detail" id="detail-${esc(w.id)}">${detailHTML(w)}</section>`:''}</article>`;}).join('');
    mount.innerHTML=heading('YOUR WORDS, IN ORDER','总词库','轻触词条查看资料；上下滑动浏览全部内容。')+`
      <section class="library-compact-bar"><label class="search-label"><span>搜索词库</span><input id="search" value="${esc(search)}" placeholder="输入单词、释义或标签"></label><button class="button" id="batch">批量录入</button><button class="button ${librarySelecting?'primary':''}" id="library-manage">${librarySelecting?'完成':'管理'}</button></section>
      <div class="library-quick-tabs" role="tablist" aria-label="按学习状态查看词库">${quickGroups.map(([key,name,count])=>`<button type="button" ${key==='all'?'id="library-all"':''} data-library-group="${key}" class="library-quick-tab ${libraryStatus===key?'active':''}" role="tab" aria-selected="${libraryStatus===key}">${name}<strong>${count}</strong></button>`).join('')}<button type="button" class="library-filter-toggle ${hasFilter?'active':''}" id="library-more-filters">筛选与排序 ${hasFilter?'•':''}</button></div>
      <details class="library-organizer" id="library-organizer"><summary><span>更多筛选与排列</span><small>${hasFilter?`当前 ${filtered.length} 个词`:'按词性、复习时间或字母排列'}</small></summary><div class="library-filters"><label>学习阶段<select id="library-status">${[['all','全部阶段'],['waiting','待安排'],['active','学习中（合并）'],['new','今日新词'],['learning','学习中'],['due','待复习'],['reviewing','巩固中'],['mastered','已掌握'],['draft','草稿']].map(([v,n])=>`<option value="${v}" ${v===libraryStatus?'selected':''}>${n}</option>`).join('')}</select></label><label>词性归类<select id="library-pos">${Object.entries(posLabels).map(([v,n])=>`<option value="${v}" ${v===libraryPos?'selected':''}>${n}</option>`).join('')}</select></label><label>排列顺序<select id="library-sort">${[['added','最近添加'],['status','学习状态'],['due','复习时间'],['az','A–Z']].map(([v,n])=>`<option value="${v}" ${v===librarySort?'selected':''}>${n}</option>`).join('')}</select></label>${hasFilter?'<button type="button" class="button quiet" id="library-reset">清除筛选</button>':''}</div></details>
      <p class="library-count" aria-live="polite">${librarySelecting?`已选择 ${librarySelection.size} 个词`:filtered.length===state.words.length?`共 ${state.words.length} 个词`:`显示 ${filtered.length} / ${state.words.length} 个词`}</p>
      ${librarySelecting?`<div class="library-selection-bar"><button type="button" class="button quiet" id="select-visible">${filteredWords.every(w=>librarySelection.has(w.id))?'取消全选':'全选当前'}</button><button type="button" class="button danger" id="delete-selected-words" ${librarySelection.size?'':'disabled'}>删除已选 ${librarySelection.size||''}</button></div>`:''}
      <div class="library-layout"><div class="word-list" aria-label="词库列表">${filtered.length?'':emptyLibrary}</div></div>`;
    // 搜索时只替换筛选区和列表，保留原输入节点、光标及输入法候选。
    if(existing){
      while(existing.nextElementSibling)existing.nextElementSibling.remove();
      existing.previousElementSibling?.remove();
      existing.after(...Array.from(mount.querySelector('.library-compact-bar').parentNode.children).slice(2));
    }
    const collections=[...new Set(state.words.map(word=>word.collection||'默认词库'))].sort();
    const libraryTools=document.createElement('section');libraryTools.className='library-compact-bar';
    libraryTools.innerHTML=`<label>个人子词库<select id="personal-collection"><option value="all">全部个人词库</option>${collections.map(name=>`<option value="${esc(name)}" ${name===libraryCollection?'selected':''}>${esc(name)}</option>`).join('')}</select></label><button type="button" class="button" id="open-shared-library">共享总词库</button>`;
    $('#view').querySelector('.page-heading').after(libraryTools);
    $('#personal-collection').onchange=event=>{libraryCollection=event.target.value;selectedId=null;renderLibrary();};
    $('#open-shared-library').onclick=()=>renderSharedLibrary();
    // 中文输入法还没选字时保留原输入框，避免每敲一个字母就打断组词。
    const updateSearch=e=>{
      if(e.isComposing||e.target.value===search)return;
      search=e.target.value;renderLibrary(true);
    };
    $('#search').oninput=updateSearch;$('#search').oncompositionend=updateSearch;
    $('#batch').onclick=()=>$('#import-dialog').showModal();
    if($('#library-add-suggestion'))$('#library-add-suggestion').onclick=()=>{editWord();const field=$('#word-form').elements.word;field.value=suggestedWord;field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();};
    $('#library-status').onchange=e=>{libraryStatus=e.target.value;renderLibrary();};$('#library-pos').onchange=e=>{libraryPos=e.target.value;renderLibrary();};$('#library-sort').onchange=e=>{librarySort=e.target.value;renderLibrary();};
    $('#library-all').onclick=()=>{resetLibraryFilters();renderLibrary();};if($('#library-reset'))$('#library-reset').onclick=()=>{resetLibraryFilters();renderLibrary();};
    $('#library-more-filters').onclick=()=>{const panel=$('#library-organizer');panel.open=!panel.open;};
    document.querySelectorAll('[data-library-group]').forEach(b=>{if(b.id==='library-all')return;b.onclick=()=>{const next=b.dataset.libraryGroup;libraryStatus=libraryStatus===next?'all':next;search='';renderLibrary();};});
    if(librarySelecting){const ai=document.createElement('button');ai.className='button';ai.textContent='补全缺资料的词（'+state.words.filter(needsAICompletion).length+'）';$('#batch').parentElement.after(ai);ai.onclick=()=>{navigate('settings');$('#complete-library-ai').click();};}
    $('#library-manage').onclick=()=>{librarySelecting=!librarySelecting;selectedId=null;if(!librarySelecting)librarySelection.clear();renderLibrary();};
    if($('#select-visible'))$('#select-visible').onclick=()=>{const all=filteredWords.every(w=>librarySelection.has(w.id));for(const w of filteredWords){if(all)librarySelection.delete(w.id);else librarySelection.add(w.id);}renderLibrary();};
    if($('#delete-selected-words'))$('#delete-selected-words').onclick=()=>deleteWords([...librarySelection]);
    function bindRows(block){
    block.querySelectorAll('[data-word-action]').forEach(b=>b.onclick=e=>{e.stopPropagation();const id=b.dataset.wordId;if(b.dataset.wordAction==='delete')deleteWords([id]);else openWordActions(id);});
    block.querySelectorAll('[data-select]').forEach(b=>{
      const MAX_SWIPE=152;let startX=0,startY=0,startOffset=0,longPress=null,moved=false,swiping=false,ignoreClick=false,swipeAllowed=false;
      const row=b.closest('.word-row'),cancel=()=>{if(longPress){clearTimeout(longPress);longPress=null;}};
      const paintSwipe=value=>row.style.setProperty('--swipe-x',`${Math.max(-MAX_SWIPE,Math.min(0,value))}px`);
      const clearSwipePaint=()=>{row.classList.remove('swiping');row.style.removeProperty('--swipe-x');};
      b.onpointerdown=e=>{if(e.pointerType==='mouse'&&e.button!==0)return;startX=e.clientX;startY=e.clientY;moved=false;swiping=false;swipeAllowed=!row.classList.contains('expanded')&&!librarySelecting;startOffset=row.classList.contains('swiped')?-MAX_SWIPE:0;cancel();b.setPointerCapture?.(e.pointerId);longPress=setTimeout(()=>{if(!moved&&!librarySelecting){ignoreClick=true;openWordActions(b.dataset.select);navigator.vibrate?.(12);setTimeout(()=>{ignoreClick=false;},0);}},520);};
      b.onpointermove=e=>{const dx=e.clientX-startX,dy=e.clientY-startY;if(!swipeAllowed){if(Math.abs(dx)>10||Math.abs(dy)>10){moved=true;cancel();}return;}if(!swiping&&Math.abs(dx)>10&&Math.abs(dx)>Math.abs(dy)){swiping=true;moved=true;cancel();row.classList.add('swiping');}if(swiping){e.preventDefault();paintSwipe(startOffset+dx);}};
      b.onpointercancel=()=>{cancel();clearSwipePaint();};
      b.onpointerup=e=>{cancel();if(!swipeAllowed&&moved){ignoreClick=true;setTimeout(()=>{ignoreClick=false;},220);return;}if(swiping){const offset=Math.max(-MAX_SWIPE,Math.min(0,startOffset+e.clientX-startX));const open=offset<-MAX_SWIPE*.38;document.querySelectorAll('.word-row.swiped').forEach(other=>{if(other!==row)other.classList.remove('swiped');});row.classList.toggle('swiped',open);clearSwipePaint();ignoreClick=true;setTimeout(()=>{ignoreClick=false;},220);return;}if(Math.abs(e.clientX-startX)>10||Math.abs(e.clientY-startY)>10)moved=true;};
      b.onclick=()=>{if(ignoreClick){ignoreClick=false;return;}if(row.classList.contains('swiped')){row.classList.remove('swiped');return;}const top=window.scrollY;if(librarySelecting){if(librarySelection.has(b.dataset.select))librarySelection.delete(b.dataset.select);else librarySelection.add(b.dataset.select);}else{
        const before=b.getBoundingClientRect().top;
        const old=$('.word-row.expanded');
        if(old){
          const item=old.querySelector('.word-item');
          old.classList.remove('expanded');item.classList.remove('selected');item.setAttribute('aria-expanded','false');
          item.querySelector('small b').textContent='详情⌄';old.querySelector('.word-inline-detail')?.remove();
        }
        selectedId=selectedId===b.dataset.select?null:b.dataset.select;
        if(selectedId){
          const word=wordById(selectedId);
          row.classList.add('expanded');b.classList.add('selected');b.setAttribute('aria-expanded','true');
          b.querySelector('small b').textContent='收起⌃';
          const detail=document.createElement('section');detail.className='word-detail word-inline-detail';
          detail.id='detail-'+word.id;detail.innerHTML=detailHTML(word);row.append(detail);bindDetail(word);
        }
        const shift=b.getBoundingClientRect().top-before;
        if(Math.abs(shift)>1)window.scrollBy(0,shift);
        return;
      }renderLibrary();requestAnimationFrame(()=>window.scrollTo({top,behavior:'auto'}));};
    });
    }
    // 每个分段首次出现后记录实际高度，离屏后只保留占位，长释义不会导致滚动跳动。
    const list=$('.word-list'),size=32;
    function fill(block){
      if(block.childElementCount)return;
      const start=Number(block.dataset.offset);
      block.style.height='';block.innerHTML=rowsHTML(filtered.slice(start,start+size));bindRows(block);
      if(selectedId&&block.querySelector('.expanded'))bindDetail(wordById(selectedId));
    }
    if(filtered.length>size&&window.IntersectionObserver){
      listObserver=new IntersectionObserver(entries=>{
        for(const e of entries){
          const block=e.target;if(!block.isConnected)continue;
          if(e.isIntersecting)fill(block);
          else if(block.childElementCount&&!block.querySelector('.expanded,:focus-within,.swiping')){
            block.style.height=block.offsetHeight+'px';block.replaceChildren();
          }
        }
      },{rootMargin:'950px 0px'});
    }
    for(let i=0;i<filtered.length;i+=size){
      const block=document.createElement('div');block.className='word-block';block.dataset.offset=i;
      block.style.height=Math.min(size,filtered.length-i)*108+'px';list.append(block);
      if(!i||!window.IntersectionObserver||filtered.length<=size)fill(block);
      if(filtered.length>size)listObserver?.observe(block);
    }
    function bindDetail(selected){if(selected){$('#edit-selected').onclick=()=>editWord(selected);if($('#complete-selected'))$('#complete-selected').onclick=()=>editWord(selected,true);$('#speak-word').onclick=()=>speak(selected.word);$('#delete-selected').onclick=()=>{
      if(confirm(`删除「${selected.word}」及其复习安排？此操作无法撤销，建议先导出备份。`))safe(()=>{commit({...state,words:state.words.filter(w=>w.id!==selected.id),logs:state.logs.filter(l=>l.wordId!==selected.id)});renderLibrary();notice('已删除词条及其复习安排。');});
    };}}
  }
  function renderSharedLibrary(){
    $('#view').innerHTML=heading('SHARED VOCABULARY','共享总词库','AI 生成候选，加入个人词库前可查看内容。')+'<div class="actions"><button class="button" id="back-personal">返回个人词库</button><button class="button" id="refresh-shared">刷新本页</button><button class="button" id="retry-vocabulary-upload">补传本机生成记录</button></div><form id="shared-search" class="library-compact-bar"><label>搜索英文<input name="term" maxlength="120"></label><label>加入子词库<input name="collection" maxlength="100" placeholder="默认词库"></label><button class="button" type="submit">查询</button></form><p id="shared-status" role="status"></p><div id="shared-results"></div><div class="actions" id="shared-pages"></div>';
    const form=$('#shared-search'),status=$('#shared-status'),results=$('#shared-results'),pages=$('#shared-pages');
    let currentTerm='',currentOffset=0,visit=0;
    const refresh=$('#refresh-shared');
    refresh.onclick=()=>loadPage(currentTerm,currentOffset,true);
    $('#back-personal').onclick=()=>renderLibrary();
    $('#retry-vocabulary-upload').onclick=async()=>{try{const count=contentEditor.backfillGenerated();status.textContent='已整理 '+count+' 条本机生成记录，正在补传…';await cloudSync.flushGenerated();if(status.isConnected)status.textContent=cloudSync.vocabularyStatus().message;}catch(error){status.textContent=error.message;}};
    form.onsubmit=event=>{event.preventDefault();loadPage(form.elements.term.value.trim(),0);};
    async function loadPage(term,offset,force=false){
      const turn=++visit;refresh.disabled=true;
      const samePage=term===currentTerm&&offset===currentOffset;
      status.textContent='正在读取共享词库…';
      try{
        const {rows,more}=await cloudSync.vocabularyPage(term,offset,{force});
        if(turn!==visit||!results.isConnected)return;
        const open=new Set(samePage?[...results.querySelectorAll('details[open]')].map(d=>d.dataset.entry):[]);
        currentTerm=term;currentOffset=offset;
        results.replaceChildren();pages.replaceChildren();
        status.textContent=rows.length?'AI 候选资料，尚非人工审定词典。':'当前查询暂无共享词条。';
        for(const row of rows){
          const article=document.createElement('article');article.className='word-detail';
          const title=document.createElement('h3'),meaning=document.createElement('p'),details=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('p'),add=document.createElement('button');
          details.dataset.entry=row.entry_id;details.open=open.has(row.entry_id);
          title.textContent=row.word;meaning.textContent=[row.content?.pos,row.content?.meaning].filter(Boolean).join(' · ');summary.textContent='查看学习资料';body.textContent=[row.content?.definition,row.content?.example,row.content?.exampleTranslation,row.content?.synonyms].filter(Boolean).join('\n');details.append(summary,body);
          add.type='button';add.className='button';add.textContent=state.words.some(word=>C.key(word.word)===C.key(row.word))?'已在个人词库':'加入个人子词库';add.disabled=add.textContent==='已在个人词库';
          add.onclick=()=>safe(()=>{
            if(state.words.some(word=>C.key(word.word)===C.key(row.word)))return notice('该词已经在个人词库中。');
            const word=C.normalizeWord({...window.VocabContentKit.fields(row.content),word:row.word,collection:form.elements.collection.value.trim(),source:'共享总词库 · AI候选'});
            commit({...state,words:[...state.words,word]});add.disabled=true;add.textContent='已加入个人词库';notice('词条已加入，学习进度从新词开始。');
          });
          article.append(title,meaning,details,add);results.append(article);
        }
        for(const [label,next,disabled] of [['上一页',Math.max(0,offset-40),offset===0],['下一页',offset+40,!more]]){const button=document.createElement('button');button.className='button';button.textContent=label;button.disabled=disabled;button.onclick=()=>loadPage(term,next);pages.append(button);}
        const position=document.createElement('span');position.textContent='第 '+(1+offset/40)+' 页';
        pages.insertBefore(position,pages.lastElementChild);
        if(!samePage)form.scrollIntoView({block:'start'});
      }catch(error){
        if(turn===visit&&status.isConnected)status.textContent=error.message+(results.children.length?' 仍显示上次查询结果。':'');
      }finally{if(turn===visit)refresh.disabled=false}
    }
    loadPage('',0);
  }
  function deleteWords(ids){
    const unique=[...new Set(ids)].filter(id=>wordById(id));if(!unique.length)return;
    const names=unique.slice(0,3).map(id=>wordById(id).word).join('、');
    if(!confirm(`删除 ${unique.length} 个词${names?`（${names}${unique.length>3?'…':''}）`:''}及其复习安排？此操作无法撤销，建议先导出备份。`))return;
    safe(()=>{const removed=new Set(unique);commit({...state,words:state.words.filter(w=>!removed.has(w.id)),logs:state.logs.filter(log=>!removed.has(log.wordId))});for(const id of removed)librarySelection.delete(id);if(selectedId&&removed.has(selectedId))selectedId=null;renderLibrary();notice(`已删除 ${unique.length} 个词及其复习安排。`);});
  }
  function manualStatus(word,status){
    const now=Date.now(),review={...word.review},types=C.availableTypes(word);
    for(const type of types){const current=review[type]||{stage:0,due:now,attempts:0,successes:0};if(status==='waiting')review[type]={...current,stage:0,due:now,attempts:0,successes:0};else if(status==='learning')review[type]={...current,stage:1,due:now+C.DAY,attempts:Math.max(1,current.attempts),successes:Math.max(0,current.successes)};else if(status==='due')review[type]={...current,stage:1,due:now,attempts:Math.max(1,current.attempts),successes:Math.max(0,current.successes)};else review[type]={...current,stage:5,due:now+60*C.DAY,attempts:Math.max(1,current.attempts),successes:Math.max(1,current.successes)};}
    // 保留首次进入学习的时间；手动改成“待复习/已掌握”不能把旧词伪装成今日新词。
    const introducedAt=status==='waiting'?null:Number.isFinite(word.introducedAt)?word.introducedAt:word.createdAt;
    review.meaning={...review.meaning,passes:status==='waiting'?0:2};
    review.pos={...review.pos,passes:review.meaning.passes};
    return {...word,introducedAt,review,updatedAt:now};
  }
  function openWordActions(id){const word=wordById(id);if(!word)return;actionWordId=id;$('#word-actions-name').textContent=`${word.word} · ${word.meaning||'待补充释义'}`;$('#word-actions').showModal();}
  function detailHTML(w){
    // 展开词条只保留“此刻可用”的信息；空字段不再制造一串“待填写”的区块。
    const block=(title,text,kind='')=>text?`<section class="detail-section ${kind}"><h3>${title}</h3><p>${esc(text)}</p></section>`:'';
    const examples=[block('例句',w.example,'example'),block('汉译提示',w.exampleTranslation,'translation'),block('我的例句',w.personal,'personal')].filter(Boolean).join('');
    const study=[block('词族与词形',w.family),block('搭配与句型',w.collocations),block('近义词辨析',w.synonyms),...Object.entries(C.QUESTION_FIELDS).filter(([,fields])=>fields.every(f=>w[f])).map(([type,[p,a]])=>block(label(type),w[p]+'\n参考答案：'+w[a]))].filter(Boolean).join('');
    const sources=[w.source?`<p>来源：${esc(w.source)}</p>`:'',...w.references.map(r=>`<p>词典来源：${esc(r.label)}${r.license?` · ${esc(r.license)}`:''} ${/^https:\/\//.test(r.url)?`<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">原词条</a>`:''}</p>`)].filter(Boolean).join('');
    const missing=[['meaning','汉译'],['pos','词性'],['phonetic','音标'],['definition','英文释义'],['example','例句'],['family','词形'],['collocations','搭配'],['synonyms','同义词辨析']].filter(([field])=>!w[field]).map(([,name])=>name);
    return `<div class="detail-utility"><div class="detail-pronunciation"><span>${esc(C.formatPhonetic(w.phonetic)||'音标待完善')}</span><button class="button quiet" id="speak-word">▷ 朗读</button></div><div class="detail-edit-actions">${missing.length?`<button class="button" id="complete-selected">DeepSeek 补全${missing.length}项</button>`:''}<button class="button quiet" id="edit-selected">编辑</button><details class="detail-danger-menu"><summary aria-label="更多操作">•••</summary><button class="button quiet danger" id="delete-selected">删除词条</button></details></div></div>${missing.length?`<p class="detail-missing hint">待补充：${esc(missing.join('、'))}。点击 DeepSeek 补全后预览并勾选采用，不会直接覆盖已有资料。</p>`:''}${w.definition?`<section class="detail-definition"><span>英文释义</span><p>${esc(w.definition)}</p></section>`:''}${examples?`<details class="detail-fold" open><summary>例句与语境</summary><div class="detail-fold-content">${examples}</div></details>`:''}${study?`<details class="detail-fold"><summary>词形、搭配与辨析</summary><div class="detail-fold-content detail-study-grid">${study}</div></details>`:''}${sources?`<details class="detail-fold detail-sources"><summary>来源与资料</summary><div class="detail-fold-content hint">${sources}</div></details>`:''}`;
  }
  /* 学习卡状态机：未揭示 -> 记录回答并揭示 -> 评分保存 -> 下一题。
   * 显式答案题通过 questionFor / matchesAnswer 判定；词义和造句由用户自评。
   * 后续 AI 反馈可增加在揭示阶段，但应独立保留用户评分，不直接改日程。
   */
  function finishSynonyms(){
    const round=session,wrong=round.queue.filter(row=>round.wrongIds.includes(row.id));
    document.body.classList.remove('has-app-keyboard');
    $('#view').innerHTML=`<section class="syn-hub syn-end"><h1>专项练习完成</h1>
      <article class="syn-panel"><b>答对 ${round.queue.length-wrong.length} / ${round.queue.length} 题</b>
        <p>每日学习计划与复习时间保持不变。</p>
        ${wrong.length?`<button class="button primary" id="syn-again">重练错题 · ${wrong.length} 题</button>`:''}
        <button class="button" id="syn-back">返回同义词辨认</button><button class="button quiet" id="syn-home">回到今日学习</button>
      </article></section>`;
    if(wrong.length)$('#syn-again').onclick=()=>beginSynonyms(wrong);
    $('#syn-back').onclick=()=>navigate('synonyms');
    $('#syn-home').onclick=()=>navigate('today');
    window.scrollTo(0,0);
  }
  function synonymQuestionHTML(item,w){
    const V=window.VocabReviewView,contrast=item.kind==='contrast',shown=session.revealed;
    const right=shown&&!session.skipped&&(session.overrides?.synonym||C.matchesAnswer(session.answer,item.answer));
    const labels={inside:'词库内近义词',extra:'补充词汇',examples:'内置示例',contrast:'个人辨析题'};
    const [before,after]=item.sentence.split('___');
    const prompt=contrast?V.promptHTML(item.sentence):`<p>哪个词能替换句中标出的词？</p><h1 lang="en">${esc(before)}<mark>${esc(item.word)}</mark>${esc(after)}</h1>`;
    const choices=item.options.map((option,i)=>{
      const picked=shown&&C.key(option)===C.key(session.answer);
      const match=shown&&(C.matchesAnswer(option,item.answer)||picked&&session.overrides?.synonym);
      return `<button type="button" class="button syn-choice ${match?'syn-right':picked?'syn-wrong':''}" ${shown?'disabled':''} data-choice="${esc(option)}"><span>${match?'✓':picked?'×':String.fromCharCode(65+i)}</span>${esc(option)}</button>`;
    }).join('');
    const validNote=w.synonymExplanation&&w.synonymExplanationKey===window.VocabContentKit.explanationKey(w);
    const savedNote=validNote?w.synonymExplanation:w.synonyms;
    const explanation=contrast?`${savedNote?V.conciseExplanation(savedNote):''}${!validNote||savedNote.length>260?'<button class="button" id="explain-question">用 DeepSeek 生成简短解析</button><p id="explanation-status" role="status"></p>':''}`
      :`<p><b lang="en">${esc(item.word)} ≈ ${esc(item.answer)}</b> · ${esc(item.meaning)}</p><p>${esc(item.note)}</p><button class="button quiet" data-syn-voice>▷ 听替换后的句子</button>`;
    return `<div class="review-heading"><button class="button quiet" id="exit-review">← 返回专项</button><span>${session.index+1} / ${session.queue.length}</span></div>
      <progress max="${session.queue.length}" value="${session.index+Number(shown)}" aria-label="专项进度"></progress>
      <article class="review-card syn-card" data-review-type="synonym">
        <div class="question-tools"><span class="badge">${labels[item.kind]}</span><button class="button quiet" id="report-question">提交问题</button></div>
        <div class="review-primary">${prompt}</div>
        ${choices?`<div class="choice-question"><div class="choice-grid syn-grid">${choices}</div></div>`:!shown?V.keyboard(w,session,'synonym'):''}
        ${shown?`<div class="syn-result" role="status"><strong class="${right?'syn-ok':'syn-miss'}">${right?(session.overrides?.synonym?'本题已改判正确':'答对了'):'正确答案是 '+esc(item.answer.split('|').join(' / '))}</strong>
          ${!choices&&session.answer?`<p>你的回答 · ${esc(session.answer)}</p>`:''}${explanation}</div>
          <button type="button" class="button primary" id="syn-next">${session.index+1===session.queue.length?'查看结果':'下一题 →'}</button>`:''}
      </article>`;
  }
  function startShortReview(scope,count=reviewSize()){
    const now=Date.now(),plan=C.studyPlan(state.words,state.logs,now,state.plan,scope);
    const queue=C.shortReview(plan.tasks,state.logs,now,false,count);
    if(!queue.length){session=null;return renderToday();}
    session={queue,index:0,revealed:false,started:now,answer:'',definitionMode,admittedIds:new Set(),shortScope:scope,batchSize:count};
    renderReview();
  }
  function renderReview(keepScroll=false,movedTile=null){
    const previousScroll=window.scrollY;
    if(!keepScroll)$('#view').scrollTop=0;
    if(!keepScroll&&!session.revealed&&$('#notice')?.classList.contains('visible')&&!$('#notice').classList.contains('error'))$('#notice').className='';
    document.querySelector('#app-keyboard-portal')?._stopFit?.();
    // 键盘脱离带 transform 动画的题卡，避免 position:fixed 误以题卡为视口。
    document.querySelector('#app-keyboard-portal')?.remove();
    document.querySelector('.sentence-drop-marker')?.remove();
    document.querySelector('.drag-word-preview')?.remove();
    document.body.classList.add('is-reviewing');
    if(session.index>=session.queue.length){
      persistSession();
      if(session.special)return finishSynonyms();
      if(session.drill){
        const correct=(session.results||[]).filter(r=>r.correct).length;
        $('#view').innerHTML=heading('PRACTICE','错题练习完成','本轮不改变原有复习时间。')+'<div class="completion"><strong>✓</strong><p>本轮答对 '+correct+' / '+session.queue.length+' 项</p><button class="button primary" id="finish">回到今日学习</button></div>';
        $('#finish').onclick=()=>navigate('today');return;
      }
      const plan=C.studyPlan(state.words,state.logs,Date.now(),state.plan,'all');
      $('#view').innerHTML=heading('SESSION COMPLETE','这一轮，完成了。','复习安排已自动更新。')+`<div class="completion"><strong>✓</strong>${plan.canStartNew?`<label>本组新词 <input id="completion-new-size" type="number" min="1" max="${plan.remainingNew}" value="${Math.max(1,Math.min(plan.plan.newPerDay,plan.remainingNew,plan.waitingWords))}"> 个</label><button class="button primary" id="finish-new">接着学今日新词</button>`:''}<button class="button" id="finish">回到今日学习</button></div>`;
      $('.completion').classList.add('daily-finish');
      const results=session.results||[];
      if(results.length){
        const summary=document.createElement('p');summary.className='round-results';
        const correct=results.filter(r=>r.correct).length,again=results.filter(r=>r.rating==='again').length;
        summary.textContent='答对 '+correct+' / '+results.length+' 项　·　需再练 '+again+' 项　·　新解锁 '+(session.unlockedIds?.length||0)+' 词';
        $('.completion strong').after(summary);
      }
      if(session.shortScope){
        const scope=session.shortScope,remaining=scope==='all'?plan.tasks:plan.tasks.filter(q=>q.type===scope);
        const note=document.createElement('p');
        note.textContent=remaining.length?'剩余 '+remaining.length+' 项，可稍后继续。':'当前范围的到期练习已完成。';
        $('.completion strong').after(note);
        if(remaining.length){
          const more=document.createElement('button');more.className='button';more.id='more-review';
          more.textContent='再复习 '+C.shortReview(remaining,state.logs,Date.now(),false,session.batchSize||reviewSize()).length+' 个词';
          more.onclick=()=>startShortReview(scope,session.batchSize||reviewSize());
          $('#finish').before(more);
        }
      }
      const unlocked=new Set(session.unlockedIds||[]);
      const advanced=plan.tasks.filter(task=>unlocked.has(task.id)&&task.type!=='meaning');
      const waiting=new Set(session.queue.filter(task=>['meaning','pos'].includes(task.type)&&wordById(task.id)&&C.meaningPasses(wordById(task.id))<2).map(task=>task.id));
      if(waiting.size){
        const info=document.createElement('p');
        const due=Math.min(...[...waiting].map(wordById).map(w=>w.review[C.unlockedTypes(w)[0]]?.due??Infinity));
        info.textContent=waiting.size+' 个词还需检测，'+(due<=Date.now()?'现在可复测':'最早 '+date(due)+' 可复测')+'。词义和已标注的词性各连续通过两次后进阶。';
        $('.completion strong').after(info);
      }
      if(unlocked.size){
        const lines=[];
        for(const type of ['spelling','context','morphology','transfer']){
          const due=[...unlocked].map(wordById).filter(w=>w&&C.unlockedTypes(w).includes(type)&&!w.review[type].attempts).map(w=>w.review[type].due);
          if(due.length){const earliest=Math.min(...due);lines.push(label(type)+' · '+(earliest<=Date.now()?'现在可练':date(earliest)));}
        }
        if(lines.length){const info=document.createElement('p');info.className='next-abilities';info.textContent='新解锁项目最早可练时间\n'+lines.join('\n');$('.completion strong').after(info);}
      }
      if(advanced.length){
        const next=document.createElement('button');next.className='button primary';next.id='start-advanced';
        next.textContent='继续进阶练习 · '+advanced.length+' 题';
        next.onclick=()=>{session={queue:advanced,index:0,revealed:false,started:Date.now(),answer:'',definitionMode,admittedIds:new Set()};renderReview();};
        $('#finish').before(next);
      }
      $('#finish').onclick=()=>{session=null;renderToday();};
      if($('#finish-new'))$('#finish-new').onclick=()=>{
        const count=Math.max(1,Number($('#completion-new-size').value)||1);
        session=null;renderToday();
        if($('#next-group-size'))$('#next-group-size').value=count;
        $('#start-next-group')?.click();
      };
      return;
    }
    const task=session.queue[session.index],special=Boolean(session.special);
    const w=special&&task.kind!=='contrast'?{
      word:task.word,meaning:task.meaning,pos:task.pos,
      synonymPrompt:'替换句中的 '+task.word+'：'+task.sentence.replace('___',task.word),synonymAnswer:task.answer
    }:wordById(task.id);
    if(!w||(!special&&!C.unlockedTypes(w).includes(task.type))){session.index++;return renderReview();}
    const paired=!special&&!session.drill&&C.needsPosStep(w,task.type);
    const second=paired&&session.firstChoice?.index===session.index;
    const t=special?'synonym':second?'pos':task.type;
    if(special)session.choiceOptions=task.options;
    const choiceKey=`${session.index}:${task.id}:${t}`;
    if(['meaning','pos'].includes(t)&&session.choiceKey!==choiceKey){session.choiceKey=choiceKey;session.choiceOptions=reviewChoices(w,t,session.index);session.choiceSelected=[];}
    if(t==='context'&&session.puzzleKey!==session.index){session.puzzle=C.sentenceTiles(w.example);session.puzzleKey=session.index;}
    $('#view').innerHTML=special?synonymQuestionHTML(task,w):window.VocabReviewView.html(C,w,t,session);
    if(keepScroll||second||session.revealed)$('.review-card')?.classList.add('steady-card');
    if(keepScroll){$('.sentence-puzzle')?.classList.add('editing');if(movedTile!==null)document.querySelector('[data-remove-tile="'+movedTile+'"]')?.classList.add('arrived');}
    if($('#spelling-answer')){const panel=$('.spelling-keyboard');panel.id='app-keyboard-portal';document.body.append(panel);}
    $('#exit-review').onclick=()=>navigate(special?'synonyms':'today');
    if($('#syn-next'))$('#syn-next').onclick=()=>{Syn.advance(C,session);renderReview();};
    if($('[data-syn-voice]'))$('[data-syn-voice]').onclick=()=>speak(task.sentence.replace('___',task.answer));
    document.querySelectorAll('[data-speak-review]').forEach(button=>button.onclick=()=>speak(w.word));
    if(session.revealed||!['meaning','pos'].includes(t))bindQuestionWords(session.revealed?[]:[w.word,C.questionFor(w,t).answer].flatMap(value=>C.key(value).split(/[^a-z'-]+/)));
    if(session.revealed)$('#report-question').textContent='核对答案';
    $('#report-question').onclick=()=>{if(!session.revealed)return notice('先提交答案，再核查题目，避免提前看到答案。');openQuestionAudit(w,t);};
    const explainButton=$('#explain-question');
    if(explainButton)explainButton.onclick=async()=>{
      const status=$('#explanation-status');
      if(!confirm('将向 DeepSeek 发送本题的英文词、汉译、题干和参考答案生成解析，可能产生费用。生成后会保存并复用。继续？'))return;
      explainButton.disabled=true;status.textContent='正在生成本题解析…';
      try{
        const explanation=await contentEditor.explainQuestion(w),current=wordById(w.id);
        if(!current||window.VocabContentKit.explanationKey(current)!==window.VocabContentKit.explanationKey(w))throw new Error('题目已修改，本次解析未写入词库。');
        commit({...state,words:state.words.map(item=>item.id===w.id?C.normalizeWord({...item,synonymExplanation:explanation,synonymExplanationKey:window.VocabContentKit.explanationKey(w),updatedAt:Date.now()}):item)});
        if(status.isConnected)renderReview(true);
        notice('本题解析已保存，之后直接显示。');
      }catch(error){if(status.isConnected){status.textContent='解析未保存：'+error.message;explainButton.disabled=false;}}
    };
    document.querySelectorAll('[data-definition-mode]').forEach(button=>button.onclick=()=>{definitionMode=button.dataset.definitionMode;session.definitionMode=definitionMode;try{(window.VocabProfile||localStorage).setItem('wordspace-definition-mode',definitionMode);}catch{}renderReview(true);});
    const reveal=()=>{
      session.answer=t==='context'?C.selectedSentence(session.puzzle):$('#answer')?.value??session.answer??'';
      if(t==='context'){if(session.firstSentenceAnswer===undefined)session.firstSentenceAnswer=session.answer;if(!C.grade(w,'context',session.answer,session))session.sentenceFailed=true;}
      dismissKeyboard();session.revealed=true;renderReview();
    };
    if($('#answer-entry')){$('#answer-entry').onsubmit=e=>{e.preventDefault();reveal();};if($('#answer'))$('#answer').onkeydown=e=>{if(t!=='usage'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('#answer-entry').requestSubmit();}};}else if($('#reveal'))$('#reveal').onclick=reveal;
    document.querySelectorAll('[data-choice]').forEach(button=>button.onclick=()=>{
      const multi=t==='pos'&&C.questionFor(w,t).multiple;
      if(!multi){
        if(paired&&!second){
          session.firstChoice={index:session.index,options:session.choiceOptions,answer:button.dataset.choice};
          session.answer='';session.revealed=false;
        }else{session.answer=button.dataset.choice;session.revealed=true;}
        return renderReview();
      }
      const selected=new Set(session.choiceSelected||[]),choice=button.dataset.choice;
      if(selected.has(choice))selected.delete(choice);else if(selected.size<C.questionFor(w,t).answers.length)selected.add(choice);else return;
      // 多选只更新当前选项与计数，不重绘整张题卡；否则卡片入场动画会在每次点击时闪烁。
      session.choiceSelected=[...selected];session.answer=session.choiceSelected.join('|');
      const chosen=selected.has(choice);button.classList.toggle('selected',chosen);button.setAttribute('aria-checked',String(chosen));button.setAttribute('aria-pressed',String(chosen));
      const q=C.questionFor(w,t),hint=document.querySelector('.choice-question>.hint'),count=session.choiceSelected.length;
      if(hint){const strong=document.createElement('strong');strong.textContent=String(q.answers.length);hint.replaceChildren('请选择 ',strong,` 项符合的词性（已选 ${count} / ${q.answers.length}），再点击确认核对。`);}
      const confirm=$('#check-choices');if(confirm)confirm.disabled=count!==q.answers.length;
      scheduleCheckpoint();
    });
    if($('#check-choices'))$('#check-choices').onclick=()=>{if(session.choiceSelected?.length!==C.questionFor(w,t).answers.length)return;session.answer=(session.choiceSelected||[]).join('|');session.revealed=true;renderReview();};
    if($('#skip-input'))$('#skip-input').onclick=()=>{session.skipped=true;session.answer='';reveal();};
    if(t==='context'&&!session.revealed){
      // 选完最后一个词块仍停留在可编辑状态；用户明确点击“检查答案”后才判定对错。
      const moveTile=(id,targetId=null,after=false)=>{
        if(id===targetId)return;
        const selected=session.puzzle.selected,old=selected.indexOf(id);if(old>=0)selected.splice(old,1);
        const target=targetId===null?selected.length:selected.indexOf(targetId);
        selected.splice(target<0?selected.length:target+Number(after),0,id);renderReview(true,id);
      };
      document.querySelectorAll('[data-tile]').forEach(b=>b.onclick=()=>{const id=Number(b.dataset.tile);if(!session.puzzle.selected.includes(id))moveTile(id);});
      document.querySelectorAll('[data-remove-tile]').forEach(b=>b.onclick=()=>{session.puzzle.selected=session.puzzle.selected.filter(id=>id!==Number(b.dataset.removeTile));renderReview(true);});
      const answerArea=$('.sentence-answer');
      const marker=document.createElement('span');marker.className='sentence-drop-marker';marker.hidden=true;marker.setAttribute('aria-hidden','true');document.body.append(marker);
      const dropAt=(e,draggedId)=>{
        const items=[...answerArea.querySelectorAll('[data-tile-id]')].filter(item=>Number(item.dataset.tileId)!==draggedId).map(item=>{
          const bounds=item.getBoundingClientRect();return {id:Number(item.dataset.tileId),left:bounds.left,right:bounds.right,top:bounds.top,bottom:bounds.bottom};
        });
        return window.VocabReviewView.sentenceDropPosition(answerArea.getBoundingClientRect(),items,e.clientX,e.clientY);
      };
      document.querySelectorAll('[data-tile-id]').forEach(tile=>{
        let gesture,suppressClick=false;
        const clear=()=>{marker.hidden=true;gesture?.ghost?.remove();tile.classList.remove('dragging');gesture=null;};
        tile.style.touchAction='none';
        tile.draggable=false;
        tile.oncontextmenu=e=>e.preventDefault();
        tile.onpointerdown=e=>{
          if(e.button!==0||gesture)return;
          suppressClick=false;
          gesture={id:e.pointerId,x:e.clientX,y:e.clientY,active:false};
          tile.setPointerCapture(e.pointerId);
        };
        tile.onpointermove=e=>{
          if(gesture?.id!==e.pointerId)return;
          if(!gesture.active&&Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)<8)return;
          if(!gesture.active){
            gesture.active=true;
            const ghost=gesture.ghost=document.createElement('div');
            ghost.className='drag-word-preview';ghost.textContent=tile.textContent;ghost.setAttribute('aria-hidden','true');
            document.body.append(ghost);tile.classList.add('dragging');
          }
          gesture.ghost.style.transform='translate3d('+e.clientX+'px,'+e.clientY+'px,0) translate(-50%,-115%)';
          const drop=dropAt(e,Number(tile.dataset.tileId));
          marker.hidden=!drop;
          if(drop){marker.style.left=drop.left+'px';marker.style.top=drop.top+'px';marker.style.height=drop.height+'px';}
        };
        tile.onpointerup=e=>{
          if(gesture?.id!==e.pointerId)return;
          const drop=gesture.active?dropAt(e,Number(tile.dataset.tileId)):null;
          suppressClick=gesture.active;
          clear();
          if(!drop)return;
          const id=Number(tile.dataset.tileId);
          moveTile(id,drop.targetId,drop.after);
        };
        tile.onpointercancel=tile.onlostpointercapture=e=>{if(gesture?.id===e.pointerId)clear();};
        tile.addEventListener('click',e=>{if(suppressClick&&e.detail){e.preventDefault();e.stopImmediatePropagation();}suppressClick=false;},true);
      });
      $('#undo-tile').onclick=()=>{session.puzzle.selected.pop();renderReview(true);};
      $('#clear-tiles').onclick=()=>{session.puzzle.selected=[];renderReview(true);};$('#check-sentence').onclick=reveal;
    }
    if($('#retry-sentence'))$('#retry-sentence').onclick=()=>{delete session.overrides;session.retried=true;session.revealed=false;session.puzzle.selected=[];session.answer='';renderReview();};
    document.body.classList.toggle('has-app-keyboard',Boolean($('#spelling-answer')));
    if($('#spelling-answer')){
      const panel=$('#app-keyboard-portal'),field=$('#spelling-answer');
      // 输入和跳过一起固定到键盘上沿，题干在独立区域滚动。
      const audio=$('.review-speak-prompt');
      if(audio){audio.textContent='▷ 朗读';$('.question-tools').insertBefore(audio,$('#report-question'));}
      const dock=document.createElement('section');dock.className='answer-dock';
      const skip=$('#skip-input');
      // 只在真正有缺口的题干中移动同一个编辑器，避免重复答题框、重复按键和重绘整句。
      const heading=$('.review-primary h1');
      const gap=['transfer','morphology','synonym'].includes(t)&&heading&&
        [...heading.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&/[_＿]{2,}/.test(n.data));
      if(gap){
        const match=/[_＿]{2,}/.exec(gap.data),blank=gap.splitText(match.index);
        blank.splitText(match[0].length);blank.replaceWith(field);
        field.classList.add('inline-answer');field.setAttribute('aria-label','填入空格的英文答案');
        if(skip)$('.question-tools').insertBefore(skip,$('#report-question'));
      }else{dock.append(field);if(skip)dock.append(skip);}
      const keys=document.createElement('div');keys.id='key-layout';
      keys.append(...panel.childNodes);if(!gap)panel.append(dock);panel.append(keys);
      const fit=()=>{
        if(!field.isConnected)return;
        const viewRect=$('#view').getBoundingClientRect();
        panel.style.setProperty('--key-centre',(viewRect.left+viewRect.width/2)+'px');
        panel.style.setProperty('--key-width',viewRect.width+'px');
        const rect=panel.getBoundingClientRect();
        document.body.style.setProperty('--key-height',Math.ceil(rect.height+12)+'px');
        document.body.style.setProperty('--question-room',Math.max(96,innerHeight-rect.height)+'px');
      };
      requestAnimationFrame(()=>requestAnimationFrame(fit));
      if(window.ResizeObserver){const observer=new ResizeObserver(fit);observer.observe(panel);observer.observe($('#view'));panel._stopFit=()=>observer.disconnect();}
    }
    if($('#spelling-answer')&&!session.revealed){
      const V=window.VocabReviewView;
      const answerHost=$('#spelling-text'),revealButton=$('#reveal');let paintFrame=0;
      const paintNow=()=>{
        if(!answerHost.isConnected)return;paintFrame=0;const fragment=document.createDocumentFragment(),chars=[...session.answer];session.cursor=Math.max(0,Math.min(chars.length,session.cursor??chars.length));
        for(let i=0;i<=chars.length;i++){if(i===session.cursor){const caret=document.createElement('span');caret.className='spell-caret';caret.textContent='▏';fragment.append(caret);}if(i<chars.length){const char=document.createElement('span');char.textContent=chars[i];char.dataset.char=String(i);fragment.append(char);}}
        answerHost.replaceChildren(fragment);
        const caret=answerHost.querySelector('.spell-caret'),box=$('#spelling-answer');
        if(box.classList.contains('inline-answer')&&caret){
          const view=$('#view'),r=box.getBoundingClientRect(),bounds=view.getBoundingClientRect();
          if(r.bottom>bounds.bottom-6||r.top<bounds.top+45)view.scrollTop+=r.top-bounds.top-Math.max(52,bounds.height/2);
        }
        if(caret&&box.scrollHeight>box.clientHeight){const offset=caret.getBoundingClientRect().top-box.getBoundingClientRect().top;if(offset<0||offset+26>box.clientHeight)box.scrollTop+=offset-box.clientHeight/2;}const empty=!session.answer.trim();revealButton.disabled=empty;const submit=$('.key-submit');if(submit)submit.disabled=empty;
      };
      // 快速连按时只在下一帧绘制一次，答案状态仍在每次按下时立即更新，不会漏键。
      const paint=()=>{if(!paintFrame)paintFrame=requestAnimationFrame(paintNow);};
      const edit=(action,value='')=>{V.editAnswer(session,action,value);const empty=!session.answer.trim();revealButton.disabled=empty;const submit=$('.key-submit');if(submit)submit.disabled=empty;paint();scheduleCheckpoint();};
      const bindKeys=()=>{
        const panel=$('#key-layout'),activate=key=>{
          if(key.classList.contains('key-submit')){if(session.answer.trim())reveal();}
          else if(key.dataset.key!==undefined){edit('insert',session.spellUpper?key.dataset.key.toUpperCase():key.dataset.key);if(session.spellUpper){session.spellUpper=false;redraw();}}
          else if(key.dataset.spell){const a=key.dataset.spell;if(a==='shift'){session.spellUpper=!session.spellUpper;redraw();}else if(a==='symbols'){session.symbols=!session.symbols;redraw();}else if(a==='newline')edit('insert','\n');else edit(a);}
        };
        // 按下与松开必须位于同一个按键，滑到相邻键时取消，不把删除误当提交。
        V.bindPointerKeys(panel,activate);
      };
      const redraw=()=>{if(paintFrame)cancelAnimationFrame(paintFrame);$('#key-layout').innerHTML=V.keyboardKeys(w,session,t);bindKeys();paintNow();};
      $('#spelling-answer').onclick=e=>{session.cursor=e.target.dataset.char===undefined?[...session.answer].length:Number(e.target.dataset.char);paint();$('#spelling-answer').focus({preventScroll:true});};
      $('.review-card').onkeydown=e=>{if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing||e.target.closest('button'))return;
        const actions={ArrowLeft:'left',ArrowRight:'right',Home:'home',End:'end',Backspace:'backspace',Delete:'delete'};
        if(actions[e.key]){e.preventDefault();edit(actions[e.key]);}else if(e.key==='Enter'){e.preventDefault();if(t==='usage'&&e.shiftKey)edit('insert','\n');else if(session.answer.trim())reveal();}else if(e.key.length===1){e.preventDefault();edit('insert',e.key);}
      };if(!$('.review-card').contains($('#spelling-answer')))$('#spelling-answer').onkeydown=$('.review-card').onkeydown;$('.spelling-keyboard').addEventListener('touchmove',event=>event.preventDefault(),{passive:false});bindKeys();paintNow();
    }
    if(session.drill&&session.revealed){
      const area=$('.rating-area');const next=document.createElement('button');
      next.className='button primary';next.id='drill-next';next.textContent='继续练习';
      area.querySelector('.ratings').replaceWith(next);
      area.querySelector('.hint')?.remove();
      if(area.querySelector('.danger'))area.querySelector('.danger').textContent='再看一眼参考答案，稍后可以重练。';
      next.onclick=()=>{
        const correct=!(t==='context'&&session.sentenceFailed&&session.firstSentenceAnswer===undefined)&&C.grade(w,t,session.firstSentenceAnswer??session.answer,session)===true;
        session={queue:session.queue,index:session.index+1,started:Date.now(),answer:'',revealed:false,definitionMode,
          drill:true,results:[...(session.results||[]),{correct}]};
        renderReview();
      };
    }
    if(!special)document.querySelectorAll('[data-rating]').forEach(b=>b.onclick=()=>safe(()=>{
      const now=Date.now(),result=second?C.recallResult(w,session.firstChoice.answer,session.answer,session):null;
      const rating=session.skipped?'again':result&&!result.passed?(result.meaning?'good':'again'):b.dataset.rating;
      const isNewAdmission=session.admittedIds?.has(w.id)&&!Number.isFinite(w.introducedAt);
      const review={...w.review,[task.type]:C.scheduleFor(w,task.type,rating,now)};
      if(task.type==='meaning'&&C.rawMeaning(w)<2)review.meaning.options=(second?session.firstChoice.options:session.choiceOptions)||[];
      const updated={...w,introducedAt:isNewAdmission?now:w.introducedAt,updatedAt:now,review};
      const entries=[{wordId:w.id,type:task.type,rating,time:now,elapsed:now-session.started,answer:second?session.firstChoice.answer:session.firstSentenceAnswer??session.answer,skipped:Boolean(session.skipped),usedHint:t==='context'&&Boolean(session.sentenceHintUsed)}];
      // 客观判分与自评分别保存。组句重试按照首次提交统计。
      const scored=C.questionFor(w,task.type);
      if(!session.skipped&&scored.answer!=null){
        entries[0].correct=second?result.meaning:!(t==='context'&&session.sentenceFailed&&session.firstSentenceAnswer===undefined)&&C.grade(w,task.type,entries[0].answer,session);
      }
      if(second){
        const posRating=result.pos?(result.passed?rating:'good'):'again';
        review.pos=C.scheduleFor(w,'pos',posRating,now);
        // 分题保存，各自累计独立通过次数。

        entries.push({wordId:w.id,type:'pos',rating:posRating,...(!session.skipped?{correct:result.pos}:{}),time:now,elapsed:0,answer:session.answer,usedHint:false});
      }
      const completed=session.index===session.queue.length-1;
      if(['meaning','pos'].includes(task.type)&&C.meaningPasses(w)<2&&C.meaningPasses(updated)===2){
        for(const type of ['context','transfer','morphology'])if(review[type]&&!review[type].attempts)review[type]={...review[type],due:now+(type==='context'?1800000:C.DAY)};
        session.unlockedIds=[...new Set([...(session.unlockedIds||[]),w.id])];
      }
      commit({...state,plan:completed?{...state.plan,reviewCompletedAt:now}:state.plan,words:state.words.map(x=>x.id===w.id?updated:x),logs:[...state.logs,...entries]});
      (session.results??=[]).push(...entries.map(({correct,rating})=>({correct:!!correct,rating})));
      delete session.firstChoice;delete session.retried;delete session.skipped;delete session.accepted;delete session.overrides;
      dismissKeyboard();session.index++;session.answer='';session.revealed=false;session.puzzle=null;session.puzzleKey=null;session.choiceKey=null;session.choiceOptions=null;session.choiceSelected=[];session.sentenceFailed=false;session.sentenceHintOpen=false;session.sentenceHintUsed=false;session.firstSentenceAnswer=undefined;session.spellUpper=false;session.symbols=false;session.cursor=0;session.started=Date.now();renderReview();
    }));
    if(keepScroll&&t==='context'&&!session.revealed)scheduleCheckpoint();else persistSession();
    // 先保留题目上下文。评分行超出可见区时，仅移动必要距离，避免键盘收起后还要手动找按钮。
    const card=$('.review-card');
    requestAnimationFrame(()=>{
      if(!card?.isConnected)return;
      if(keepScroll){window.scrollTo(0,previousScroll);return;}
      const ratings=card.querySelector('.ratings');
      if(!ratings){$('#view').scrollIntoView({block:'start',behavior:'auto'});return;}
      const top=window.scrollY+$('#view').getBoundingClientRect().top;
      const viewport=window.visualViewport;
      const bottom=(viewport?.height||window.innerHeight)+(viewport?.offsetTop||0);
      const end=window.scrollY+ratings.getBoundingClientRect().bottom+24;
      window.scrollTo({top:Math.max(0,top,end-bottom),behavior:'instant'});
    });
  }
  // 报告只汇总实际日志，不把选择题或自评转换成未经验证的掌握概率。
  function renderInsights(){
    $('#view').innerHTML=heading('PROGRESS YOU CAN SEE','学习记录','用实际练习记录认识自己，各类能力独立查看。')+`<div class="insight-grid">${Object.keys(C.TYPES).filter(t=>t!=='usage').map(t=>{const logs=state.logs.filter(l=>l.type===t),successful=logs.filter(l=>['good','easy'].includes(l.rating));return `<article class="stat-card"><h2>${label(t)}</h2><strong>${logs.length}<small> 次练习</small></strong><p>明确答对 ${successful.length} 次 · 模糊 ${logs.filter(l=>l.rating==='hard').length} 次 · 答错 ${logs.filter(l=>l.rating==='again').length} 次</p><span class="hint">${['usage','meaning','pos'].includes(t)?'此维度以个人自评为准':'此维度结合答案匹配与自评'}</span></article>`;}).join('')}</div><div class="section-title"><h2>最近练习</h2><span>最近 30 次</span></div><div class="table-wrap"><table><thead><tr><th>单词</th><th>练习</th><th>结果</th><th>时间</th></tr></thead><tbody>${state.logs.slice(-30).reverse().map(l=>`<tr><td>${esc(wordById(l.wordId)?.word)}</td><td>${label(l.type)}</td><td>${{again:'忘记 / 答错',hard:'模糊 / 很慢',good:'正确',easy:'正确且轻松'}[l.rating]}</td><td>${date(l.time)}</td></tr>`).join('')||'<tr><td colspan="4">还没有记录，完成第一轮主动回忆后会显示在这里。</td></tr>'}</tbody></table></div><p class="hint">本版展示真实次数，不推算掌握概率。新语境题来自你录入或示例题库；反复练习后不再代表未见过的测试。</p>`;
  }
  // 用户单独选择可见范围，默认关闭。只展示服务器确认的授权状态。
  function supportSettings(section){
    const panel=document.createElement('details');
    panel.className='provider-panel support-settings';
    panel.innerHTML=`<summary>诊断授权与访问记录</summary>
      <p>仅在需要排查问题时开启。指定管理员可在 15 分钟内只读查看所选的云端资料。</p>
      <p data-state role="status"></p>
      <div data-options hidden>
        <label>管理员账号<input type="text" maxlength="32" autocomplete="off" placeholder="填写协助你的管理员账号" autocapitalize="none"></label>
        <div class="support-scopes">
          <label><input type="checkbox" value="words"> 词库 · 单词、词性和汉译</label>
          <label><input type="checkbox" value="notes"> 笔记 · 单词和个人笔记</label>
          <label><input type="checkbox" value="answers"> 答题 · 单词、答案、时间及评分</label>
        </div>
        <button type="button" class="button primary" data-grant>授权 15 分钟</button>
      </div>
      <div class="actions"><button type="button" class="button" data-revoke hidden>立即撤销</button>
      <button type="button" class="button" data-reload>刷新状态</button></div>
      <h3>最近操作</h3><p>管理员可查看学习统计和平台 AI 用量。诊断记录保留 90 天，展示最近 50 条。</p>
      <div data-audit></div>`;
    section.append(panel);
    const find=s=>panel.querySelector(s),state=find('[data-state]'),options=find('[data-options]'),revoke=find('[data-revoke]');
    const labels={words:'词库',notes:'个人笔记',answers:'答题记录',summary:'学习统计'};
    const format=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
    let busy=false,timer;
    async function update(input){
      if(busy||!panel.isConnected)return;
      busy=true;state.textContent='正在核对授权…';
      panel.querySelectorAll('button').forEach(b=>b.disabled=true);
      try{
        const {grant,events,now}=await cloudSync.support(input);
        if(!panel.isConnected)return;
        clearTimeout(timer);options.hidden=!!grant;revoke.hidden=!grant;
        state.textContent=grant?grant.admin+' 可查看'+grant.scopes.map(k=>labels[k]).join('、')+'，截止 '+format(grant.expires):'当前未授权查看明细';
        if(grant)timer=setTimeout(()=>{if(panel.open&&panel.isConnected)update()},Math.max(100,grant.expires-now+150));
        if(input)panel.querySelectorAll('[type=checkbox]').forEach(c=>c.checked=false);
        const history=find('[data-audit]');history.replaceChildren();
        for(const e of events){
          const p=document.createElement('p');
          p.textContent=format(e.at)+' · '+e.actor+' '+({view:'查看',grant:'授权',revoke:'撤销授权'}[e.action]||'操作')+
            e.scope.split(',').map(k=>labels[k]||'').join('、');
          history.append(p);
        }
        if(!events.length)history.textContent='暂无操作';
        if(input&&panel.open){
          const target=grant?revoke:find('[data-state]');
          target.scrollIntoView({block:'center',behavior:'instant'});
        }
      }catch(e){state.textContent='未确认授权状态，请刷新核对。'+e.message}
      finally{busy=false;panel.querySelectorAll('button').forEach(b=>b.disabled=false)}
    }
    panel.ontoggle=()=>{if(panel.open)update();else clearTimeout(timer)};
    find('[data-reload]').onclick=()=>update();
    revoke.onclick=()=>update({action:'revoke'});
    find('[data-grant]').onclick=()=>{
      const scopes=Array.from(panel.querySelectorAll('input:checked'),c=>c.value);
      const admin=find('input[type=text]').value.trim().toLowerCase();
      if(!admin||!scopes.length){state.textContent='请填写管理员账号，并选择至少一项。';return}
      if(confirm('允许 '+admin+' 在 15 分钟内查看'+scopes.map(k=>labels[k]).join('、')+'？'))update({action:'grant',admin,scopes});
    };
  }
  function cloudSettingsSection(){
    const sync=cloudSync?.status?.()||{configured:false,signedIn:false,phase:'不可用',message:'当前资源未加载同步模块。',projectUrl:'',account:''};
    const section=document.createElement('section');section.className='settings-section cloud-settings';section.dataset.signedIn=String(Boolean(sync.signedIn));
    const projectConfig=sync.managed?`<details class="provider-panel"><summary>同步服务信息</summary><p class="hint">项目配置已随词间更新包统一下发。当前服务：${esc(sync.projectUrl)}</p></details>`:`<details class="provider-panel" ${sync.configured?'':'open'}><summary>Supabase 项目配置</summary><p class="hint">小规模测试只需项目地址和公开的 anon / publishable key。请勿填写 service_role 管理密钥。</p><div class="cloud-config"><label>项目地址<input id="cloud-url" type="url" inputmode="url" value="${esc(sync.projectUrl||'')}" placeholder="https://xxxx.supabase.co"></label><label>公开密钥<input id="cloud-anon-key" type="password" autocomplete="off" placeholder="anon / publishable key"></label></div><div class="actions"><button type="button" class="button" id="cloud-save-config">保存项目配置</button></div></details>`;
    section.innerHTML=`<div class="cloud-heading"><div><h2>跨设备同步 <span class="cloud-badge">测试</span></h2></div><span id="cloud-sync-phase" class="cloud-state">${esc(sync.phase)}</span></div><p id="cloud-sync-status" class="hint">${esc(sync.message)}</p><div class="actions cloud-check-actions"><button type="button" class="button" id="cloud-diagnose">检查并修复同步连接</button></div>
      ${sync.signedIn?`<div class="cloud-account"><span>当前账户</span><strong>${esc(sync.account||'已登录')}</strong></div><div class="cloud-direction"><strong>默认：双向安全合并</strong></div><div class="actions"><button type="button" class="button primary" id="cloud-sync-now">双向安全合并</button><button type="button" class="button" id="cloud-upload-local">上传本机 → 云端</button><button type="button" class="button" id="cloud-download-remote">下载云端 → 本机</button><button type="button" class="button" id="cloud-logout">退出同步账号</button></div><details class="provider-panel"><summary>修改同步密码</summary><div class="cloud-login"><label>新密码<input id="cloud-new-password" type="password" autocomplete="new-password" placeholder="输入新密码"></label></div><div class="actions"><button type="button" class="button" id="cloud-change-password">保存新密码</button></div></details>`:`<div class="cloud-login"><label>账户名<input id="cloud-account" autocomplete="username" maxlength="32" value="${esc(sync.account||'')}" placeholder="3–32 位英文或数字"></label><label>密码<input id="cloud-password" type="password" autocomplete="current-password" placeholder="输入密码"></label></div><div class="actions"><button type="button" class="button primary" id="cloud-login">登录同步账号</button><button type="button" class="button" id="cloud-signup">创建词间账号</button></div>`}
      ${projectConfig}`;
    const updateStatus=()=>{const current=cloudSync?.status?.();if(!current)return;const phase=section.querySelector('#cloud-sync-phase'),message=section.querySelector('#cloud-sync-status');if(phase)phase.textContent=current.phase;if(message)message.textContent=current.message;};
    if(sync.signedIn&&cloudSync.support)supportSettings(section);
    if(sync.signedIn&&window.VocabProfile){
      const guest=window.VocabProfile.guest();
      let guestCount=0;try{guestCount=JSON.parse(guest)?.words?.length||0;}catch{}
      if(guestCount){
        const button=document.createElement('button');
        button.className='button';button.textContent='导入本机游客词库';
        button.onclick=()=>safe(()=>{
          if(!confirm('将游客词库和练习记录合入当前账号并同步，游客原件保留。仅在确认这些是你自己的数据时继续。'))return;
          const data=C.validateBackup(JSON.parse(window.VocabProfile.guest()));
          commit(cloudSync.merge(state,data));renderSettings();notice('已导入游客词库。');
        });
        section.querySelector('.cloud-account').after(button);
      }
    }
    window.CijianCloudStatusUpdate=updateStatus;
    if(section.querySelector('#cloud-save-config'))section.querySelector('#cloud-save-config').onclick=()=>safe(()=>{cloudSync.saveConfig({url:section.querySelector('#cloud-url').value,anonKey:section.querySelector('#cloud-anon-key').value});renderSettings();notice('Supabase 项目配置已保存在本机。');});
    const credentials=()=>({account:section.querySelector('#cloud-account')?.value.trim()||'',password:section.querySelector('#cloud-password')?.value||''});
    const runAuth=async(button,action,success)=>{if(!button||button.disabled)return;button.disabled=true;const label=button.textContent;button.textContent='处理中…';try{const authenticated=await action();if(!authenticated)throw new Error(cloudSync.status().message||'账号尚未完成登录。');if(window.VocabProfile?.changed()){window.VocabProfile.restart();return;}const synced=await cloudSync.start(()=>state);if(!synced)throw new Error(cloudSync.status().message||'登录成功，但首次同步未完成。');renderSettings();notice(success);}catch(error){button.disabled=false;button.textContent=label;notice(error.message,true);updateStatus();}};
    if(section.querySelector('#cloud-diagnose'))section.querySelector('#cloud-diagnose').onclick=async()=>{const button=section.querySelector('#cloud-diagnose');button.disabled=true;button.textContent='检查中…';const ok=await cloudSync.diagnose();if(view==='settings')renderSettings();notice(ok?(cloudSync.status().signedIn?'同步连接正常。':'同步服务正常，请登录后开始同步。'):'同步连接仍不可用，请查看红色错误提示。',!ok);};
    if(section.querySelector('#cloud-signup'))section.querySelector('#cloud-signup').onclick=()=>{const value=credentials();if(!value.account||!value.password){notice('请先填写账户名和密码。',true);return;}runAuth(section.querySelector('#cloud-signup'),()=>cloudSync.signUp(value.account,value.password),'词间账号已创建并开始同步。');};
    if(section.querySelector('#cloud-login'))section.querySelector('#cloud-login').onclick=()=>{const value=credentials();if(!value.account||!value.password){notice('请先填写账户名和密码。',true);return;}runAuth(section.querySelector('#cloud-login'),()=>cloudSync.signIn(value.account,value.password),'已登录并完成首次同步。');};
    if(section.querySelector('#cloud-sync-now'))section.querySelector('#cloud-sync-now').onclick=async()=>{const ok=await cloudSync.sync(state,{manual:true});updateStatus();notice(ok?'同步完成。':'同步未完成，请查看同步状态。',!ok);};
    if(section.querySelector('#cloud-upload-local'))section.querySelector('#cloud-upload-local').onclick=async()=>{if(!confirm('上传会把云端副本更新为本机当前数据。若另一台设备有尚未下载的内容，请先执行“双向安全合并”。继续上传？'))return;try{await cloudSync.uploadLocal(state);updateStatus();notice('已将本机数据上传到云端。');}catch(error){updateStatus();notice('上传失败：'+error.message,true);}};
    if(section.querySelector('#cloud-download-remote'))section.querySelector('#cloud-download-remote').onclick=async()=>{if(!confirm('下载会用云端数据替换本机当前词库。替换前会自动保留本机快照。继续下载？'))return;try{await cloudSync.downloadRemote(remote=>{state=window.VocabStorage.restore(JSON.stringify(remote));});state.plan=C.normalizePlan(state.plan);syncNativeReminder();renderSettings();notice('云端数据已下载到本机；原本机数据已保留为恢复快照。');}catch(error){updateStatus();notice('下载失败：'+error.message,true);}};
    if(section.querySelector('#cloud-change-password'))section.querySelector('#cloud-change-password').onclick=async()=>{try{await cloudSync.changePassword(section.querySelector('#cloud-new-password').value);section.querySelector('#cloud-new-password').value='';updateStatus();notice('同步密码已修改。');}catch(error){notice('修改密码失败：'+error.message,true);}};
    if(section.querySelector('#cloud-logout'))section.querySelector('#cloud-logout').onclick=()=>{cloudSync.logout();if(window.VocabProfile?.changed()){window.VocabProfile.restart();return;}renderSettings();notice('已退出同步账号，本机词库仍然保留。');};
    return section;
  }
  function showAnswerRules(){
    const d=document.createElement('dialog');d.id='answer-rules';
    d.innerHTML='<div class="dialog-head"><h2>个人答案</h2><button class="button">关闭</button></div><p class="report-note">移除后，下次练习按原答案判断。已保存的成绩不变。</p><section></section>';
    d.querySelector('button').onclick=()=>d.close();d.onclose=()=>d.remove();
    const list=d.querySelector('section');
    function draw(){
      list.replaceChildren();
      for(const word of state.words)for(const [kind,record] of Object.entries(word.answerRules||{})){
        if(record.scope!==C.ruleScope(word,kind))continue;
        const row=document.createElement('details'),title=document.createElement('summary'),desc=document.createElement('p');
        title.textContent=word.word+' · '+label(kind)+' · '+record.answers.length+' 条';
        const q=C.questionFor(word,kind);
        desc.textContent=q.prompt+'\n参考答案 · '+q.answer.split('|').join(' / ');
        row.append(title,desc);
        for(const answer of record.answers){
          const block=document.createElement('div'),value=document.createElement('span'),del=document.createElement('button');
          block.className='rule-row';value.textContent=answer.split('|').join(' / ');
          del.className='button quiet';del.textContent='移除';
          del.onclick=()=>{
            if(!confirm('移除这个个人答案？已经评分的练习不变。'))return;
            try{saveAlternative(word,kind,answer,false);draw()}catch(e){d.querySelector('.report-note').textContent=e.message}
          };
          block.append(value,del);row.append(block);
        }
        list.append(row);
      }
      if(!list.childElementCount)list.textContent='还没有个人答案。答题后打开「核对答案」，选择「以后也接受」。';
    }
    draw();document.body.append(d);d.showModal();
  }
  // 只为题干和原答案均吻合的旧反馈提供一键采纳。管理员的自由文本不能直接成为判分规则。
  function offerReportedAnswer(box,r,current){
    if(r.status!=='corrected'||!r.reply||!['transfer','morphology','spelling'].includes(r.kind))return;
    const q=C.questionFor(current,r.kind);
    if(!q.prompt||!q.answer||typeof r.question!=='string')return;
    // 拼写反馈按用户当时看到的题面核对，兼容汉译、英文和双语模式。
    const prompts=r.kind==='spelling'?['zh','en','both'].map(mode=>window.VocabReviewView.definitionText(C,current,mode)):[q.prompt];
    const prefix=prompts.flatMap(prompt=>[q.answer,q.answer.split('|').join(' / ')].map(ref=>current.word+'\n'+prompt+'\n参考答案 · '+ref+'\n我的回答 · ')).find(p=>r.question.startsWith(p));
    if(!prefix)return;
    const answer=r.question.slice(prefix.length);
    if(['未作答','已跳过'].includes(answer)||!C.validAlternative(current,r.kind,answer)||C.acceptedByUser(current,r.kind,answer))return;
    const button=document.createElement('button');button.className='button';button.textContent='以后也接受我的回答';
    button.onclick=()=>{
      if(!confirm('请先核对管理员回复。确定把“'+answer+'”作为这道题的个人答案？不追溯旧成绩。'))return;
      try{saveAlternative(current,r.kind,answer,true);button.disabled=true;button.textContent='已加入个人答案'}catch(e){button.textContent=e.message}
    };
    box.append(button);
  }
  async function showMyReports(){
    const d=document.createElement('dialog');d.id='my-feedback';
    d.innerHTML='<div class="dialog-head"><h2>我的反馈</h2><button class="button">关闭</button></div><section>正在读取…</section>';
    d.querySelector('button').onclick=()=>d.close();d.onclose=()=>d.remove();
    document.body.append(d);d.showModal();const target=d.querySelector('section');
    try{
      const list=await cloudSync.myReports();if(!d.open)return;
      target.textContent=list.length?'最近 50 条以内的反馈':'还没有提交过反馈。';
      for(const r of list){
        const box=document.createElement('details'),title=document.createElement('summary'),info=document.createElement('p');
        title.textContent=r.word+' · '+r.category+' · '+({pending:'待处理',corrected:'已给出纠正',explained:'已解释'}[r.status]||'待处理');
        info.textContent=[new Date(r.created_at).toLocaleString(),r.question,r.issue,r.reply?'管理员回复 · '+r.reply:''].filter(Boolean).join('\n');
        box.append(title,info);
        const current=state.words.find(w=>C.key(w.word)===C.key(r.word));
        if(current&&r.reply){offerReportedAnswer(box,r,current);const button=document.createElement('button');button.className='button';button.textContent='对照回复修改我的词条';button.onclick=()=>{d.close();editWord(current)};box.append(button)}
        target.append(box);
      }
    }catch(error){target.textContent=error.message}
  }
  function renderSettings(){
    $('#view').innerHTML=heading('YOUR DATA, IN YOUR HANDS','数据与设置','')+`<section class="settings-section"><h2>备份与恢复</h2><div class="actions"><button class="button primary" id="export">导出完整备份</button><label class="button file-button">导入备份或词表<input id="import-file" type="file" accept=".json,.csv,.tsv,.txt"></label><button class="button" id="export-raw">导出原始存储</button><button class="button" id="export-previous">导出恢复前快照</button></div></section>`;
    $('#view').querySelector('.page-heading').after(cloudSettingsSection());
    $('#export').onclick=()=>download('词间备份-'+new Date().toLocaleDateString('sv-SE')+'.json',JSON.stringify(state,null,2));
    const aiTargets=state.words.filter(word=>word.word&&needsAICompletion(word));
    const contentSettings=document.createElement('section');contentSettings.className='settings-section';contentSettings.innerHTML=`<h2>内容补全和专项学习</h2><div class="ai-batch-card"><div><strong>DeepSeek 一键补全词库</strong><p><span id="batch-count">待处理 ${aiTargets.length} 个词。</span></p></div><div class="actions"><button type="button" class="button primary" id="complete-library-ai" ${aiTargets.length?'':'disabled'}>一键补全 ${aiTargets.length} 个词</button><button type="button" class="button" id="stop-library-ai" hidden>停止补全</button></div><progress id="ai-batch-progress" value="0" max="${Math.max(1,aiTargets.length)}" hidden></progress><p class="hint" id="ai-batch-status"></p></div><div class="actions"><button type="button" class="button" id="load-content-pack">加载20词专项包</button><button type="button" class="button" id="settings-ai">配置 DeepSeek</button></div>`;$('#view').append(contentSettings);
    const guideButton=document.createElement('button');guideButton.type='button';guideButton.className='button';guideButton.textContent='重新查看使用引导';guideButton.onclick=()=>window.VocabGuide?.open();contentSettings.querySelector('.actions').append(guideButton);
    const vocabularyPanel=document.createElement('section');vocabularyPanel.className='settings-section';
    vocabularyPanel.innerHTML='<h2>总词库与生成记录</h2><p id="vocabulary-upload-state" role="status" aria-live="polite"></p><div class="actions"><button class="button" id="upload-generated-vocabulary">补传本机生成记录</button><button class="button" id="browse-shared-vocabulary">浏览共享总词库</button></div>';
    $('#view').append(vocabularyPanel);
    const feedback=document.createElement('button');feedback.className='button';feedback.textContent='我的反馈';feedback.id='my-reports';feedback.onclick=showMyReports;vocabularyPanel.append(feedback);
    const rules=document.createElement('button');rules.className='button';rules.id='my-answer-rules';rules.textContent='个人答案';rules.onclick=showAnswerRules;vocabularyPanel.append(rules);
    const paintVocabulary=()=>{const node=$('#vocabulary-upload-state');if(!node)return;const status=cloudSync.vocabularyStatus();node.textContent=status.message+' 待上传 '+status.pending+' 条。';};
    window.CijianVocabularyStatusUpdate=paintVocabulary;paintVocabulary();
    $('#upload-generated-vocabulary').onclick=async()=>{try{contentEditor.backfillGenerated();await cloudSync.flushGenerated();paintVocabulary();}catch(error){notice(error.message,true);}};
    $('#browse-shared-vocabulary').onclick=()=>{navigate('library');renderSharedLibrary();};
    if(contentEditor.isHosted())$('#settings-ai').textContent='平台 AI 与额度';
    $('#settings-ai').onclick=()=>contentEditor.configure();
    $('#complete-library-ai').onclick=async()=>{
      if(synonymJob)return notice('正在识别同义词，请等本次识别结束。',true);
      if(aiBatch)return notice('词库补全正在进行。',true);
      const ids=state.words.filter(word=>word.word&&needsAICompletion(word)).map(word=>word.id);if(!ids.length)return notice('当前词库已经没有需要 DeepSeek 补全的空字段。');
      if(!confirm(`将用 DeepSeek 补全 ${ids.length} 个词。必要时会另行核验词义，并发送词条例句以补充句子排序题的汉译提示。请求可能产生费用；已缓存的结果会复用。是否开始？`))return;
      paintBatchResult=null;
      const batch={stop:false,processed:0,total:ids.length,current:''};
      aiBatch=batch;
      let done=0,failed=0,cached=0,skipped=0;const skippedReasons=[],errors=[];
      batch.paint=()=>{
        const start=$('#complete-library-ai'),stop=$('#stop-library-ai'),bar=$('#ai-batch-progress'),status=$('#ai-batch-status');
        if(!bar)return;
        start.disabled=true;stop.hidden=false;stop.disabled=batch.stop;
        stop.onclick=()=>{batch.stop=true;batch.paint();};
        bar.hidden=false;bar.max=batch.total;bar.value=batch.processed;
        bar.setAttribute('aria-label','词库补全处理进度');
        status.textContent=`已处理 ${batch.processed} / ${batch.total} · 已保存 ${done} · 失败 ${failed}。${batch.stop?'当前词处理结束后停止。':batch.current?batch.current+' · '+(batch.stage||'准备补全')+'…':''}`;
      };
      batch.paint();
      for(const id of ids){
        if(batch.stop)break;
        const current=wordById(id);
        if(!current){skipped++;batch.processed++;batch.paint();continue;}
        batch.current=current.word;batch.stage='准备补全';batch.paint();
        try{
          const result=await contentEditor.enrichWord(current,()=>wordById(id),stage=>{batch.stage=stage;batch.paint();});
          if(result.filled.length){
            batch.stage='保存到本机';batch.paint();
            commit({...state,words:state.words.map(word=>word.id===id?result.word:word)});
            done++;
          }else skipped++;
          if(result.cacheHit)cached++;
          if(result.reason)skippedReasons.push(current.word+'：'+result.reason);
          const saved=wordById(id);
          if(saved&&result.word&&!result.needsRetry){
            try{(window.VocabProfile||localStorage).setItem(batchRecordKey(saved),'done');}catch{}
          }
        }
        catch(error){failed++;errors.push(current.word+"："+error.message);if(/平台 AI|试用码|API Key|密钥|余额|HTTP 401|HTTP 402|HTTP 403/.test(error.message)){batch.stop=true;notice('批量补全已暂停 · '+error.message,true);}}
        batch.processed++;
      }
      aiBatch=null;
      if(view==='synonyms'&&!session)renderSynonyms();
      paintBatchResult=()=>{
        const start=$('#complete-library-ai'),stop=$('#stop-library-ai'),bar=$('#ai-batch-progress'),status=$('#ai-batch-status');
        if(!bar)return;
        stop.hidden=true;bar.hidden=false;bar.max=batch.total;bar.value=batch.processed;
        bar.setAttribute('aria-label','词库补全处理进度');
        const remaining=state.words.filter(needsAICompletion).length;
        start.disabled=!remaining;start.textContent='一键补全 '+remaining+' 个词';
        $('#batch-count').textContent='待处理 '+remaining+' 个词。';
        status.textContent=`${batch.stop?'已停止':'本轮处理结束'}（${batch.processed} / ${batch.total}）。已保存 ${done} 个，失败 ${failed} 个，未修改 ${skipped} 个。生成缓存命中 ${cached} 次。`;
        for(const [label,messages] of [['跳过原因',skippedReasons],['失败原因',errors]]){
          if(!messages.length)continue;
          const details=document.createElement('details'),title=document.createElement('summary');
          title.textContent=label+'（'+messages.length+'）';details.append(title);details.open=!done;
          for(const message of messages){const row=document.createElement('p');row.textContent=message;details.append(row);}
          status.append(details);
        }
      };
      if(view==='settings')renderSettings();
    };
    if(aiBatch)aiBatch.paint();else paintBatchResult?.();
    $('#load-content-pack').onclick=()=>safe(()=>{const incoming=[...demoWords(),...Object.values(window.VocabContentBank).map(row=>{const local=window.VocabEnrichment.localLookup(row.word,window.VocabDictionaryData)||{};return C.normalizeWord({...local,...row,source:'词间自编专项包'});})];const merged=C.mergeWords(state.words,incoming);const words=merged.words.map(w=>{const row=incoming.find(r=>C.key(r.word)===C.key(w.word));return row?C.normalizeWord({...w,...window.VocabEnrichment.fillEmpty(w,row)}):w;});commit({...state,words});notice('专项包已加载：20词、60题；已保存的笔记与复习记录保留。');});
    $('#export-previous').onclick=()=>safe(()=>{const row=window.VocabStorage.snapshots().find(x=>x.id==='before-restore'||x.id===STORAGE_KEY+'-before-restore');if(!row)return notice('暂时没有恢复前快照。');download('词间恢复前快照.json',row.raw);});
    $('#export-raw').onclick=()=>safe(()=>download('词间原始数据.txt',window.VocabStorage.raw()));
    const recovery=document.createElement('section');recovery.className='settings-section';recovery.innerHTML='<h2>本机数据保护与恢复</h2><button type="button" class="button" id="check-recovery">检查可恢复快照</button><div id="recovery-list"></div>';$('#view').querySelector('.page-heading').after(recovery);
    $('#check-recovery').onclick=()=>safe(()=>{const rows=window.VocabStorage.snapshots(),box=$('#recovery-list');box.replaceChildren();if(!rows.length){box.textContent='没有找到有效快照。若曾导出JSON备份，请通过“导入备份”恢复。';return;}for(const row of rows){const card=document.createElement('div');card.className='recovery-snapshot';const text=document.createElement('p');text.textContent=`${row.label}：${row.words} 个词，${row.logs} 条记录`;card.append(text);const exportButton=document.createElement('button');exportButton.className='button';exportButton.textContent='先导出这份快照';exportButton.onclick=()=>download('词间恢复快照.json',row.raw);const restoreButton=document.createElement('button');restoreButton.className='button';restoreButton.textContent='恢复这份快照';restoreButton.onclick=()=>safe(()=>{if(!confirm(`将恢复 ${row.words} 个词和 ${row.logs} 条记录，并替换当前数据。当前数据会另存快照，是否继续？`))return;restoreBackup(C.validateBackup(JSON.parse(row.raw)));renderSettings();notice('快照已恢复。请立即导出完整备份。');});card.append(exportButton,restoreButton);box.append(card);}});
    $('#import-file').onchange=async e=>{const f=e.target.files[0];if(!f)return;if(f.size>20000000)return notice('文件过大，一次最多 20 MB。',true);try{const text=await f.text();if(f.name.toLowerCase().endsWith('.json')){const next=C.validateBackup(JSON.parse(text));if(confirm(`将用备份中的 ${next.words.length} 个词和 ${next.logs.length} 条记录替换当前数据。已导出备份后再继续？`)){restoreBackup(next);notice('备份已恢复，恢复前快照已保留。');render();}}else importText(text);}catch(err){notice('导入失败：'+err.message,true);}e.target.value='';};
  }
  /** 恢复前保存旧快照。即使主存储损坏，也能用已校验备份恢复；失败时不改内存。 */
  function restoreBackup(next){
    state=window.VocabStorage.restore(JSON.stringify(next));storageHealthy=true;
  }
  function download(filename,text){if(window.AndroidHost){window.AndroidHost.exportText(filename,text);return;}const url=URL.createObjectURL(new Blob([text],{type:'application/json;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function importText(text){const incoming=C.parseImport(text).map(w=>{const candidate=window.VocabEnrichment.localLookup(w.word,window.VocabDictionaryData||{});return candidate?C.normalizeWord({...w,...window.VocabEnrichment.fillEmpty(w,candidate),references:[...w.references,...candidate.references]}):w;}),result=C.mergeWords(state.words,incoming);commit({...state,words:result.words});notice(`已导入 ${result.added} 个词，跳过 ${result.skipped} 个重复词。已自动匹配本地词典；仍无中文义的词会保留为草稿。`);if($('#import-dialog').open){dismissKeyboard();$('#import-dialog').close();$('#import-form').reset();}navigate('library');requestAnimationFrame(dismissKeyboard);}
  function speak(text){if(window.AndroidHost){window.AndroidHost.speak(text);return;}if(!('speechSynthesis' in window))return notice('当前浏览器不支持朗读。',true);speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.lang='en-US';u.rate=.85;u.onerror=()=>notice('朗读不可用，请检查系统英语语音。',true);speechSynthesis.speak(u);}
  let adoptedAI=false,continuedCount=0,entryIds=[],entryChanged=false;
  function refreshEntryCount(){
    const latest=wordById(entryIds[0]);
    $('#entry-progress').textContent=latest?'已保存 '+entryIds.length+' · '+(latest.draft?'草稿 ':'')+latest.word:'';
  }
  // 另开轻量编辑层，保留正在输入的下一词、资料和联网选项。
  $('#entry-progress').onclick=()=>{
    const input=$('#word-form').elements.word,duplicate=state.words.find(w=>C.key(w.word)===C.key(input.value));
    const ids=[...new Set([duplicate?.id,...entryIds])].filter(id=>id&&wordById(id));if(!ids.length)return;
    const dialog=document.createElement('dialog');dialog.className='entry-history';
    dialog.innerHTML='<div class="dialog-head"><h2>编辑已录入词</h2><button type="button" class="icon-button" aria-label="关闭">×</button></div><div class="entry-list"></div><form><label>英文<input name="word" required maxlength="120"></label><label>汉译<textarea name="meaning" rows="3"></textarea></label><label>词性<input name="pos"></label><p role="status"></p><div class="dialog-footer"><button type="button" class="button danger" data-undo>撤销添加</button><button type="submit" class="button primary">保存修改</button></div></form>';
    const form=dialog.querySelector('form'),status=form.querySelector('p'),undo=form.querySelector('[data-undo]');
    let current;
    const select=id=>{
      current=wordById(id);status.textContent='';
      for(const field of ['word','meaning','pos'])form.elements[field].value=current[field];
      undo.hidden=!entryIds.includes(id);
      for(const button of dialog.querySelectorAll('[data-entry]'))button.classList.toggle('primary',button.dataset.entry===id);
    };
    for(const id of ids){
      const button=document.createElement('button');button.type='button';button.className='button';button.dataset.entry=id;
      button.textContent=wordById(id).word;button.onclick=()=>select(id);dialog.querySelector('.entry-list').append(button);
    }
    function save(remove){
      try{
        if(wordById(current.id)!==current)throw new Error('词条已变化，请关闭后重新打开。');
        if(remove&&(!entryIds.includes(current.id)||Number.isFinite(current.introducedAt)||state.logs?.some(log=>log.wordId===current.id)))throw new Error('只能撤销本次新增且未练习的词。');
        const next=remove?null:C.normalizeWord({...current,...Object.fromEntries(new FormData(form)),updatedAt:Date.now()});
        if(next&&state.words.some(w=>w.id!==current.id&&C.key(w.word)===C.key(next.word)))throw new Error('该单词已在词库。');
        if(remove&&!confirm('撤销本次添加的「'+current.word+'」？'))return;
        commit({...state,words:remove?state.words.filter(w=>w.id!==current.id):state.words.map(w=>w.id===current.id?next:w)});
        if(remove)entryIds=entryIds.filter(id=>id!==current.id);
        continuedCount=entryIds.length;entryChanged=true;refreshEntryCount();updateEntryActions();
        $('#editor-message').textContent=remove?'已撤销添加':'已保存修改';dialog.close();
      }catch(error){status.textContent=error.message;}
    }
    form.onsubmit=e=>{e.preventDefault();save(false);};undo.onclick=()=>save(true);
    dialog.querySelector('.icon-button').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);select(ids[0]);dialog.showModal();
  };
  function prepareEditorWord(word){
    // 手动词典、AI 预览和自动补全分别有自己的请求，切换词条时全部隔离。
    lookupToken++;adoptedAI=false;pendingReferences=word?.references?[...word.references]:[];
    $('#editor-message').textContent='';$('#lookup-result').textContent='';
    contentEditor.reset();
  }
  function updateEntryActions(){
    const empty=!$('#word-form').elements.word.value.trim(),done=continuedCount>0&&empty;
    $('#save-next').disabled=empty;
    const close=$('#close-editor');
    close.textContent=done?'完成':'×';
    close.setAttribute('aria-label',done?'完成连续录入':'关闭');
    $('#cancel-editor').textContent=done?'完成':'取消';
  }
  function editWord(word=null,openCompletion=false){
    const form=$('#word-form');
    continuedCount=0;entryIds=[];entryChanged=false;prepareEditorWord(word);form.reset();
    for(const name of ['id',...C.FIELDS]){
      const field=form.elements.namedItem(name);
      if(field)field.value=word?.[name]||'';
    }
    if(!word&&view==='library'&&libraryCollection!=='all'&&libraryCollection!=='默认词库')form.elements.collection.value=libraryCollection;
    $('#editor-title').textContent=word?'编辑词条':'添加单词';
    document.querySelectorAll('[data-editor-section]').forEach(section=>section.open=false);
    quickEditor.reset();updateEntryActions();$('#editor').showModal();
    if(!word)form.elements.word.focus({preventScroll:true});
    if(openCompletion){const panel=$('#content-completion');panel.open=true;requestAnimationFrame(()=>panel.scrollIntoView({block:'nearest',behavior:'smooth'}));}
  }
  const quickEditor=new window.QuickWordEditor($('#word-form'));
  const contentEditor=new window.VocabContentEditor($('#word-form'),quickEditor,refs=>{adoptedAI=refs.some(r=>r.label?.includes('DeepSeek'))||adoptedAI;for(const ref of refs)if(!pendingReferences.some(r=>r.label===ref.label&&r.url===ref.url))pendingReferences.push(ref);});
  $('#add-word').onclick=()=>editWord();
  $('.brand').onclick=e=>{e.preventDefault();navigate('today');};
  // 查询词发生变化时使旧请求和候选失效，防止填写另一词的信息。
  $('#word-form').elements.word.addEventListener('input',()=>{
    lookupToken++;$('#lookup-result').textContent='';$('#editor-message').textContent='';
    refreshEntryCount();
    updateEntryActions();
  });
  $('#close-editor').onclick=$('#cancel-editor').onclick=()=>{lookupToken++;closeEditor();};
  $('#editor').addEventListener('close',()=>{
    if($('#editor').open)return;
    lookupToken++;quickEditor.cancel();
    // 连续录入期间不重绘背景。退出时再刷新原页面，先前提交的词条不会随取消而撤销。
    if(continuedCount||entryChanged){
      const count=continuedCount;continuedCount=0;entryChanged=false;
      if(!session&&(view==='today'||view==='library'))render();
      notice(count?'本次已保存 '+count+' 个词。':'词库已更新。');
    }
  });
  $('#close-import').onclick=()=>{dismissKeyboard();$('#import-dialog').close();requestAnimationFrame(dismissKeyboard);};
  $('#close-word-actions').onclick=()=>{$('#word-actions').close();actionWordId=null;};
  $('#word-actions').addEventListener('close',()=>{actionWordId=null;});
  document.querySelectorAll('[data-manual-status]').forEach(button=>button.onclick=()=>safe(()=>{const word=wordById(actionWordId);if(!word)return;const status=button.dataset.manualStatus;commit({...state,words:state.words.map(item=>item.id===word.id?manualStatus(item,status):item)});$('#word-actions').close();renderLibrary();notice(`「${word.word}」已设为${{waiting:'待安排',learning:'学习中',due:'待复习',mastered:'已掌握'}[status]}。`);}));
  $('#delete-action-word').onclick=()=>{const id=actionWordId;$('#word-actions').close();deleteWords([id]);};
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>b.dataset.view==='library'?enterFullLibrary():navigate(b.dataset.view));
  $('#import-form').onsubmit=e=>{e.preventDefault();safe(()=>importText(e.target.elements.text.value));};
  // 保存词条时保留原 ID / 复习记录；可选专项题必须有配对题干与答案。
  $('#word-form').onsubmit=e=>{e.preventDefault();try {
    const values=Object.fromEntries(new FormData(e.target));
    for(const [p,a] of Object.values(C.QUESTION_FIELDS))if(Boolean(values[p].trim())!==Boolean(values[a].trim()))throw new Error('专项练习题干和答案需要成对填写。');
    const existing=wordById(values.id);
    const references=[...pendingReferences,...quickEditor.references.filter(ref=>!pendingReferences.some(item=>item.label===ref.label&&item.url===ref.url))];
    const w=C.normalizeWord({...existing,...values,id:existing?.id||C.uid(),updatedAt:Date.now(),references});
    if(!w.synonymExplanation)w.synonymExplanationKey='';
    else if(w.synonymExplanation!==existing?.synonymExplanation)w.synonymExplanationKey=window.VocabContentKit.explanationKey(w);
    if(state.words.some(x=>x.id!==w.id&&C.key(x.word)===C.key(w.word))){
      e.target.elements.word.focus({preventScroll:true});e.target.elements.word.select();
      const duplicate=state.words.find(x=>x.id!==w.id&&C.key(x.word)===C.key(w.word));
      if(!existing)$('#entry-progress').textContent='编辑 '+duplicate.word;
      throw new Error(existing?'这个单词已在词库中，请勿重复。':'这个词已在词库中，可直接输入下一个词。');
    }
    commit({...state,words:existing?state.words.map(x=>x.id===w.id?w:x):[...state.words,w]});
    if(adoptedAI)try{(window.VocabProfile||localStorage).setItem(batchRecordKey(w),'done');}catch{/* 缓存不可用时词条仍已落盘。 */}
    if(!existing&&e.submitter?.id==='save-next'){
      prepareEditorWord(null);
      entryIds.unshift(w.id);quickEditor.continueAfter(w,++continuedCount);
      updateEntryActions();
      return;
    }
    const count=continuedCount+1;continuedCount=0;
    selectedId=w.id;closeEditor();search='';
    notice(count>1?'本次已保存 '+count+' 个词。':w.draft?'英文已保存为草稿；补充中文义后即可加入复习。':'词条已保存在本机。');
    navigate('library');
  }catch(err){$('#editor-message').textContent=err.message;$('#editor-message').scrollIntoView({block:'nearest'});}};
  $('#lookup').onclick=async()=>{
    const form=$('#word-form'),word=form.elements.word.value.trim();if(!word)return notice('先填写英文单词。',true);
    const token=++lookupToken;$('#lookup-result').textContent='正在查询…';
    try {const results=await window.VocabProviders.freeDictionary.lookup(word);if(token!==lookupToken||!$('#editor').open||form.elements.word.value.trim()!==word)return;
      const container=$('#lookup-result');container.innerHTML=results.map((x,i)=>`<button type="button" class="candidate" data-candidate="${i}"><b>${esc(x.word||word)} · ${esc(x.pos||'词性未标注')}</b><span>${esc(C.conciseMeaning(x.meaning)||'汉译待补充')}</span><p>${esc(x.definition||'英文释义待补充')}</p><small>${esc(C.formatPhonetic(x.phonetic)||'音标待补充')} · ${esc(x.example||'例句待补充')}</small></button>`).join('')||'没有可用候选。';
      container.querySelectorAll('[data-candidate]').forEach(b=>b.onclick=()=>{const candidate=results[Number(b.dataset.candidate)];for(const field of ['phonetic','pos','definition','example','synonyms'])if(!form.elements[field].value)form.elements[field].value=candidate[field];pendingReferences=[...pendingReferences,...candidate.references];container.textContent='已填入空字段。近义词仅为候选，请补充区别；中文释义请自行确认填写。';quickEditor.render();});
    }catch(e){if(token===lookupToken)$('#lookup-result').textContent=e.name==='AbortError'?'查询超时，可手动录入。':e.message;}
  };
  $('#lookup-synonyms').onclick=async()=>{
    const form=$('#word-form'),word=form.elements.word.value.trim();if(!word)return;
    const token=++lookupToken;$('#lookup-result').textContent='正在查询近义词候选…';
    try{
      const words=await window.VocabProviders.datamuse.lookup(word);
      if(token!==lookupToken||!$('#editor').open||form.elements.word.value.trim()!==word)return;
      const box=$('#lookup-result');box.textContent=words.length?words.join(' / ')+'。候选按词义关联，不能保证可互换。':'没有找到候选，可自行整理。';
      if(!words.length)return;
      const button=document.createElement('button');button.type='button';button.className='button';button.textContent='加入待辨析笔记';
      button.onclick=()=>{form.elements.synonyms.value+=(form.elements.synonyms.value?'\n':'')+'候选待辨析：'+words.join(', ');pendingReferences.push({label:'Datamuse API',url:'https://www.datamuse.com/api/',license:'候选来源 Datamuse；使用要求见服务说明'});button.disabled=true;button.textContent='已加入，请自行补充区别';quickEditor.render();};box.append(document.createElement('br'),button);
    }catch(err){if(token===lookupToken)$('#lookup-result').textContent=err.name==='AbortError'?'近义词查询超时，可手动录入。':err.message;}
  };
  // 示例为本项目编写的少量演示材料，不冒充商业词典数据。
  function demoWords(){return [
    {word:'retain',meaning:'保留；记住',phonetic:'/rɪˈteɪn/',pos:'verb',definition:'To keep something or continue to have it.',example:'Short breaks help me retain new information.',personal:'I retain new words better when I use them in my journal.',family:'retain (v.) → retention (n.)',collocations:'retain information\nretain control of something',synonyms:'retain：强调持续保留。remember：强调记得或想起。不能在所有句子中互换。',tags:'记忆, 动词'},
    {word:'significant',meaning:'显著的；有重要意义的',phonetic:'/sɪɡˈnɪfɪkənt/',pos:'adjective',definition:'Large or important enough to deserve attention.',example:'Daily practice made a significant difference to my writing.',family:'significance (n.) → significant (adj.) → significantly (adv.)',collocations:'a significant difference\na significant increase',synonyms:'important：泛指重要。significant：强调值得注意的意义、影响或程度。crucial：强调成败关键。',tags:'近义词, 形容词'},
    {word:'decision',meaning:'决定；抉择',phonetic:'/dɪˈsɪʒən/',pos:'noun',definition:'A choice made after thinking about different possibilities.',example:'I made a decision to read for ten minutes every evening.',family:'decide (v.) → decision (n.) → decisive (adj.) → decisively (adv.)',collocations:'make a decision\nreach a decision',synonyms:'decision：做出决定这一结果。choice：可选项或选择行为。',tags:'词族, 名词'},
    {word:'adapt',meaning:'适应；调整；改编',phonetic:'/əˈdæpt/',pos:'verb',definition:'To change so that something works in a new situation.',example:'We adapt our study plan when our schedule changes.',family:'adapt (v.) → adaptation (n.) → adaptable (adj.)',collocations:'adapt to a new environment\nadapt something for someone',synonyms:'adapt：为新情况调整。adopt：采用或收养，并非 adapt 的同义词，注意拼写区别。',tags:'易混, 动词'}
  ].map(x=>C.normalizeWord({...x,...window.VocabPracticeBank[x.word],source:'项目自编示例'}));}
  try{if(sessionStorage.getItem('cijian-return-settings')){sessionStorage.removeItem('cijian-return-settings');view='settings';}}catch{}
  render();
  appInitialized=true;
  window.addEventListener('cijian-cloud-status',()=>{const section=document.querySelector('.cloud-settings'),signed=Boolean(cloudSync?.status?.().signedIn);if(section&&section.dataset.signedIn!==String(signed)&&view==='settings')renderSettings();else window.CijianCloudStatusUpdate?.();});
  window.addEventListener('cijian-cloud-status',()=>window.CijianVocabularyStatusUpdate?.());
  // 已配置且登录过的设备在每次程序启动时自动做一次轻量认证请求和同步检查。
  // 请求在后台执行，失败只更新同步状态，不阻塞本地词库和复习。
  if(storageHealthy)cloudSync?.start(()=>state);
  // 离线学习后网络恢复，自动补传进度和生成记录，不需要再次打开应用。
  window.addEventListener('online',async()=>{
    if(!cloudSync?.status().signedIn)return;
    await cloudSync.sync(state);
    await cloudSync.flushGenerated();
  });
  // 只有完成初始化与首次渲染才允许原生壳把本资源版标记为启动成功。
  window.VocabAppReady=true;
  window.VocabGuide?.init({navigate,addWord:()=>editWord(),loadDemo:()=>{navigate('today');$('#load-demo').click();},hasWords:()=>state.words.length>0});
  // 页面重新聚焦时刷新到期数量；不打断正在回答的学习卡。
  window.addEventListener('focus',()=>{if(view==='today'&&!session)renderToday();});
})();
