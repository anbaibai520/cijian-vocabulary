/* 候选与保存分离。token隔离过期响应；采用时取消自动补全，保护已有字段。 */
window.VocabContentEditor=class {
  constructor(form,quick,addReferences){
    this.form=form;this.quick=quick;this.addReferences=addReferences;this.token=0;this.pending=new Map();this.box=document.getElementById('content-result');this.cacheKey='wordspace-deepseek-cache-v1';
    for(const [id,task] of [['lookup-examples',()=>this.examples()],['lookup-ai',()=>this.ai()],['lookup-offline',()=>this.offline()],['configure-ai',()=>this.configure()]])document.getElementById(id).onclick=task;
    const sensesButton=document.createElement('button');sensesButton.type='button';sensesButton.className='button';sensesButton.textContent='挑选词典义项';sensesButton.onclick=()=>this.run(word=>window.VocabProviders.freeDictionary.lookup(word));document.getElementById('lookup-offline').after(sensesButton);
    form.elements.word.addEventListener('input',()=>this.reset());form.closest('dialog').addEventListener('close',()=>this.reset());
    window.VocabContentNativeResult=(id,data)=>{const job=this.pending.get(id);if(!job)return;this.pending.delete(id);clearTimeout(job.timer);data.error?job.reject(new Error(data.error)):job.resolve(data);};
  }
  reset(){this.token++;this.box.replaceChildren();for(const [id,job] of this.pending){if(job.background)continue;clearTimeout(job.timer);job.reject(new Error('已取消旧请求。'));this.pending.delete(id);}}
  word(){return this.form.elements.word.value.trim();}
  current(token,word){return this.token===token&&this.form.closest('dialog').open&&this.word()===word;}
  async run(task,previewOptions={}){const word=this.word();if(!word){this.box.textContent='先填写英文单词。';return;}const token=++this.token;this.box.textContent='正在获取候选…';try{const result=await task(word),rows=Array.isArray(result)?result:result.rows,options=Array.isArray(result)?previewOptions:{...previewOptions,...result.previewOptions};if(this.current(token,word))this.preview(rows,options);}catch(e){if(this.current(token,word))this.box.textContent=/Abort|Timeout/.test(e.name)?'请求超时，可重试或离线填写。':e.message;}}
  async examples(){return this.run(async word=>{const query=new URLSearchParams({lang:'eng',q:word,sort:'relevance',limit:'15',is_unapproved:'no',is_orphan:'no',license:'CC BY 2.0 FR,CC0 1.0'});const response=await fetch('https://api.tatoeba.org/v1/sentences?'+query,{signal:AbortSignal.timeout(15000)});if(!response.ok)throw new Error('Tatoeba 例句服务暂不可用。');return window.VocabContentKit.parseTatoeba(await response.json(),word);});}
  offline(){const row=window.VocabContentBank[this.word().toLowerCase()];this.preview(row?[row]:[]);}
  cacheId(input){return JSON.stringify([input.word.trim().toLowerCase(),input.meaning.trim(),input.context.trim()]);}
  cached(input){try{const data=JSON.parse((globalThis.VocabProfile||localStorage).getItem(this.cacheKey)||'{}'),entry=data[this.cacheId(input)];if(!entry||!Array.isArray(entry.rows))return null;const K=window.VocabContentKit,rows=entry.rows.map(row=>{const fields=K.fields(row);if(!fields.meaning||!fields.pos||!fields.definition)throw new Error('缓存候选不完整');return {...fields,references:[{label:'DeepSeek 生成候选 · 本机缓存 · 用户审核后采用',url:'https://api-docs.deepseek.com/',license:'AI生成内容，非词典原文；请核对准确性'}]};});return {rows,time:Number(entry.time)||0};}catch{return null;}}
  saveCache(input,rows){
    try{
      const data=JSON.parse((globalThis.VocabProfile||localStorage).getItem(this.cacheKey)||'{}'),id=this.cacheId(input);
      data[id]={time:Date.now(),rows:rows.map(row=>window.VocabContentKit.fields(row))};
      const ordered=Object.entries(data).sort((a,b)=>Number(b[1]?.time||0)-Number(a[1]?.time||0));
      (globalThis.VocabProfile||localStorage).setItem(this.cacheKey,JSON.stringify(Object.fromEntries(ordered)));
    }catch{return false;}
    try{window.CijianGeneratedVocabulary?.queue(input,rows);}catch{/* 本机缓存已保存，云端归集可稍后补传。 */}
    return true;
  }
  backfillGenerated(){
    const cache=JSON.parse((globalThis.VocabProfile||localStorage).getItem(this.cacheKey)||'{}');let count=0;
    for(const [key,entry] of Object.entries(cache)){
      try{const [word,meaning,context]=JSON.parse(key),input=window.VocabContentKit.request(word,meaning,context);if(window.CijianGeneratedVocabulary?.queue(input,entry.rows))count++;}catch{}
    }
    return count;
  }
  async generateInput(input,{force=false}={}){
    const K=window.VocabContentKit,cached=this.cached(input);if(cached&&!force)return {rows:cached.rows,cacheHit:true,cacheTime:cached.time,saved:true};
    const response=await this.requestAI(input,false,false);
    const rows=K.validateAI(response.result,input.word),saved=this.saveCache(input,rows);return {rows,cacheHit:false,saved};
  }
  async requestAI(input,verify,background,retryBusy=true){
    const K=window.VocabContentKit;
    if(this.isHosted())return this.platformAI('/generate',{...input,verify:!!verify});
    let response;
    if(window.AndroidHost?.generate){
      response=await new Promise((resolve,reject)=>{
        // 已发布的安卓端只接受 r 后跟数字和下划线。序号区分同一毫秒的请求。
        this.nativeSequence=(this.nativeSequence||0)+1;
        const id='r'+Date.now()+'_'+this.nativeSequence;
        const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('请求超时，请稍后重试。'));},75000);
        this.pending.set(id,{resolve,reject,timer,background});
        window.AndroidHost.generate(id,JSON.stringify(input),verify?K.responseSystem(input):K.system);
      }).catch(async error=>{
        // 旧版 APK 可能先通知网页，再释放原生请求占用。
        if(!background||!retryBusy||error.message!=='正在生成上一条，请等待')throw error;
        await new Promise(resolve=>setTimeout(resolve,250));
        return this.requestAI(input,verify,background,false);
      });
    }
    else {if(!/^https?:$/.test(location.protocol))throw new Error('电脑版AI请用“启动AI学习器.cmd”，在本机服务页面配置。');const res=await fetch('/api/enrich',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(70000),body:JSON.stringify({...input,verify}),});response=await res.json();if(!res.ok)throw new Error(response.error||'生成失败。');}
    return response;
  }
  async verifyBatch(word,rows,onProgress=()=>{}){
    const K=window.VocabContentKit;
    const local=window.VocabEnrichment.localLookup(word.word,window.VocabDictionaryData||{});
    const existingExample=word.example&&!word.exampleTranslation?word.example:'';
    const reasons=[];
    for(let index=0;index<rows.length;index++){
      onProgress('核验词义 '+(index+1)+' / '+rows.length);
      const row=rows[index];
      // 每次核验一个候选，保持例句完整，并给每一条独立缓存。
      const evidence={pos:word.pos,dict:local?.meaning?.slice(0,100),candidates:[{
        meaning:row.meaning,pos:row.pos,definition:row.definition,example:row.example||'',exampleTranslation:row.exampleTranslation||''
      }]};
      const withExample=JSON.stringify({...evidence,existingExample});
      const exactExampleIncluded=Boolean(existingExample&&withExample.length<=2000);
      const context=exactExampleIncluded?withExample:JSON.stringify(evidence);
      if(context.length>2000){reasons.push('候选 '+(index+1)+' 内容超长');continue;}
      const input=K.request(word.word,word.meaning||'',context),key='cijian-ai-review-v4:'+this.cacheId(input);
      let review;
      try{const stored=(globalThis.VocabProfile||localStorage).getItem(key);if(stored)review=K.validateReview(stored,word.word);}catch{}
      if(!review){
        const {result}=await this.requestAI(input,true,true);
        review=K.validateReview(result,word.word);
        if(review.index>0)throw new Error('核验返回了不存在的候选。');
        try{(globalThis.VocabProfile||localStorage).setItem(key,JSON.stringify({...review,word:word.word}));}catch{}
      }
      if(review.index===0)return {...review,index,exactExampleIncluded};
      reasons.push(review.reason||'候选 '+(index+1)+' 未通过核验');
    }
    return {index:-1,reason:reasons.join('；')};
  }
  async enrichWord(word,latest=()=>word,onProgress=()=>{}){
    const K=window.VocabContentKit,input=K.request(word.word,word.meaning||'','');
    onProgress('读取本机缓存');
    let result=this.cached(input);
    if(result)result={rows:result.rows,cacheHit:true};
    else{onProgress('生成学习资料');const response=await this.requestAI(input,false,true),rows=K.validateAI(response.result,input.word);this.saveCache(input,rows);result={rows,cacheHit:false};}
    const current=latest();
    if(!current||current.word!==word.word||current.meaning!==word.meaning)return {filled:[],cacheHit:result.cacheHit};
    let candidate=null;
    let verifiedTranslation='',reason='';
    {
      const review=await this.verifyBatch(current,result.rows,onProgress);
      if(latest()!==current)return {filled:[],reason:'词条在核验期间已修改。'};
      if(review.index>=0){
        candidate=result.rows[review.index];
        if(current.example?review.exactExampleIncluded:true)verifiedTranslation=review.translation;
      }else reason=review.reason||'候选词义未能可靠核验。';
    }
    if(current.example&&!current.exampleTranslation&&!verifiedTranslation){
      onProgress('补充原例句汉译');
      try{verifiedTranslation=await this.translateExample(current);}catch(error){reason='其他资料可保存，原例句汉译待重试：'+error.message;}
      if(latest()!==current)return {filled:[],reason:'词条在翻译期间已修改。'};
    }
    const fields=candidate?K.fields(candidate):{},pairs=new Set(K.pairs.flat()),filled=[];let next={...current};
    // 生成结果已在核验前缓存。过长的英文例句和题目留在候选中，不影响短题与释义入库。
    const skipped=K.oversizedPracticeFields(fields);
    if(current.example){skipped.delete('example');skipped.delete('exampleTranslation');}
    for(const [p,a] of K.pairs)if(current[p]||current[a]){skipped.delete(p);skipped.delete(a);}
    for(const field of skipped)delete fields[field];
    if(current.example)fields.exampleTranslation=verifiedTranslation||((current.example===fields.example)?fields.exampleTranslation:'');
    else if(!fields.exampleTranslation)fields.exampleTranslation=verifiedTranslation;
    if(!current.example&&!fields.example)delete fields.exampleTranslation;
    if(!current.example&&current.exampleTranslation)delete fields.example;
    for(const [name,value] of Object.entries(fields)){if(!value||pairs.has(name)||String(next[name]||'').trim())continue;next[name]=value;filled.push(name);}
    for(const [prompt,answer] of K.pairs)if(!String(next[prompt]||'').trim()&&!String(next[answer]||'').trim()&&fields[prompt]&&fields[answer]){next[prompt]=fields[prompt];next[answer]=fields[answer];filled.push(prompt,answer);}
    if(!current.example&&next.example&&!next.exampleTranslation){
      onProgress('补充新例句汉译');
      try{next.exampleTranslation=await this.translateExample(next);filled.push('exampleTranslation');}
      catch(error){reason='其他资料可保存，新例句汉译待重试：'+error.message;}
      if(latest()!==current)return {filled:[],reason:'词条在翻译期间已修改。'};
    }
    if(next.synonymPrompt&&next.synonymAnswer&&(!next.synonymExplanation||next.synonymExplanationKey!==K.explanationKey(next))){
      onProgress('生成辨析题解析');
      try{next.synonymExplanation=await this.explainQuestion(next);next.synonymExplanationKey=K.explanationKey(next);filled.push('synonymExplanation','synonymExplanationKey');}
      catch(error){reason=[reason,'辨析解析待重试：'+error.message].filter(Boolean).join('；');}
      if(latest()!==current)return {filled:[],reason:'词条在生成解析期间已修改。'};
    }
    const references=[...(next.references||[])];for(const ref of candidate?.references||[])if(!references.some(row=>row.label===ref.label&&row.url===ref.url))references.push(ref);
    if(filled.length){next=window.VocabCore.normalizeWord({...next,references,updatedAt:Date.now()});if(next.meaning!==input.meaning)this.saveCache({...input,meaning:next.meaning},result.rows);}
    if(skipped.size)reason=[reason,'过长例句或练习已跳过，可在词条的内容补全中查看完整候选。'].filter(Boolean).join(' ');
    return {word:next,filled,reason,needsRetry:!candidate,cacheHit:result.cacheHit};
  }
  async translateExample(word){
    const K=window.VocabContentKit,context=JSON.stringify({translationOnly:true,existingExample:word.example});
    if(context.length>2000)throw new Error('原句过长，请缩短后重试。');
    const input=K.request(word.word,word.meaning||'',context),key='cijian-ai-translation-v1:'+this.cacheId(input);
    try{const translation=(globalThis.VocabProfile||localStorage).getItem(key);if(translation)return translation;}catch{}
    const {result}=await this.requestAI(input,true,true);
    const review=K.validateReview(result,word.word);
    if(review.index!==0||!review.translation)throw new Error(review.reason||'未返回完整译文。');
    try{(globalThis.VocabProfile||localStorage).setItem(key,review.translation);}catch{}
    return review.translation;
  }
  async explainQuestion(word){
    const K=window.VocabContentKit,key='cijian-ai-explanation-v2:'+K.explanationKey(word);
    if(!word.synonymPrompt||!word.synonymAnswer)throw new Error('请先补充辨析题干和参考答案。');
    try{const saved=(globalThis.VocabProfile||localStorage).getItem(key);if(saved&&saved.length<=4000)return saved;}catch{}
    this.explanationJobs??=new Map();
    if(this.explanationJobs.has(key))return this.explanationJobs.get(key);
    const task=(async()=>{
      const context=JSON.stringify({explanationOnly:true,prompt:word.synonymPrompt,answer:word.synonymAnswer});
      if(context.length>2000)throw new Error('辨析题干和答案过长，请缩短后重试。');
      const input=K.request(word.word,word.meaning||'',context),{result}=await this.requestAI(input,true,true);
      const parsed=K.validateExplanation(result,word.word);
      const heading={ambiguous:'本题可能存在歧义：',incorrect:'本题参考答案可能有误：',unverified:'AI 未返回答案核对结论。'}[parsed.verdict]||'';
      const explanation=heading?heading+parsed.reason+'\n\n'+parsed.explanation:parsed.explanation;
      if(explanation.length>4000)throw new Error('解析过长，请重试。');
      try{(globalThis.VocabProfile||localStorage).setItem(key,explanation);}catch{}
      return explanation;
    })();
    this.explanationJobs.set(key,task);
    try{return await task;}finally{this.explanationJobs.delete(key);}
  }
  async auditQuestion(word,type,question,issue=''){
    const K=window.VocabContentKit,context=JSON.stringify({questionAudit:true,type,...question,issue:issue.trim()});
    if(context.length>2000)throw new Error('题干和问题说明合计过长，请缩短问题说明后重试。');
    const input=K.request(word.word,word.meaning||'',context),key='cijian-question-audit-v1:'+this.cacheId(input);
    try{const saved=(globalThis.VocabProfile||localStorage).getItem(key);if(saved)return K.validateExplanation(saved,word.word);}catch{}
    this.auditJobs??=new Map();
    if(this.auditJobs.has(key))return this.auditJobs.get(key);
    const task=(async()=>{
      const {result}=await this.requestAI(input,true,true),audit=K.validateExplanation(result,word.word);
      try{(globalThis.VocabProfile||localStorage).setItem(key,JSON.stringify({...audit,word:word.word}));}catch{}
      return audit;
    })();
    this.auditJobs.set(key,task);
    try{return await task;}finally{this.auditJobs.delete(key);}
  }
  async ai(force=false){
    const K=window.VocabContentKit,word=this.word();if(!word){this.box.textContent='先填写英文单词。';return;}
    const include=document.getElementById('ai-include-context').checked;
    const input=K.request(word,this.form.elements.meaning.value,include?this.form.elements.example.value:'');
    const cached=this.cached(input);if(cached&&!force){this.preview(cached.rows,{cacheHit:true,cacheTime:cached.time});return;}
    if(!confirm('将向 DeepSeek 发送当前英文词、中文义'+(include?'和此处原文例句':'')+'，生成学习资料，可能产生 API 费用。不会发送完整词库或个人例句。继续？'))return;
    return this.run(async()=>{const result=await this.generateInput(input,{force});return {rows:result.rows,previewOptions:result.cacheHit?{cacheHit:true,cacheTime:result.cacheTime}:{aiSaved:result.saved}};});
  }
  preview(rows,options={}){
    this.box.replaceChildren();if(!rows.length){this.box.textContent='暂无可用候选。离线补充包覆盖16个易混词；其他单词可用词典或可选AI补充。';return;}
    const K=window.VocabContentKit;
    if(options.cacheHit||options.aiSaved!==undefined){const note=document.createElement('div');note.className='ai-cache-note';const text=document.createElement('p');text.className='hint';text.textContent=options.cacheHit?'已读取本机保存的 DeepSeek 结果，本次没有调用 API、不会重复计费。':'DeepSeek 已生成；'+(options.aiSaved?'结果已自动保存在本机，关闭窗口后仍可恢复。':'浏览器未能写入缓存，请在关闭前审核采用。');note.append(text);const regenerate=document.createElement('button');regenerate.type='button';regenerate.className='button quiet';regenerate.textContent='忽略缓存并重新生成';regenerate.onclick=()=>this.ai(true);note.append(regenerate);this.box.append(note);}
    rows.forEach((row,index)=>{
      const article=document.createElement('article');article.className='content-candidate';const heading=document.createElement('h3'),meaning=window.VocabCore?.conciseMeaning?.(row.meaning)||row.meaning||'汉译待补充';heading.textContent=row.meaning?'义项 '+(index+1)+' · '+(row.pos||'词性未标注')+' · '+meaning:'例句候选 '+(index+1);article.append(heading);
      const fields=K.fields(row),inputs={},skipped=K.oversizedPracticeFields(fields);
      if(skipped.size){
        const note=document.createElement('p');note.className='hint';
        note.textContent='较长的例句或练习默认不选，仍可手动勾选。';article.append(note);
      }
      for(const [name,value] of Object.entries(fields)){const field=this.form.elements.namedItem(name);if(!value||!field)continue;const label=document.createElement('label'),check=document.createElement('input'),title=document.createElement('b'),text=document.createElement('span');check.type='checkbox';check.checked=!skipped.has(name)&&!field.value&&(name!=='exampleTranslation'||row.example===this.form.elements.example.value||!this.form.elements.example.value);inputs[name]=check;title.textContent=K.labels[name];text.textContent=value;label.className='candidate-field';label.append(check,title,text);article.append(label);}
      for(const [p,a] of K.pairs)if(inputs[p]&&inputs[a]){inputs[p].checked=inputs[a].checked=!skipped.has(p)&&!this.form.elements[p].value&&!this.form.elements[a].value;inputs[p].onchange=()=>{inputs[a].checked=inputs[p].checked;};inputs[a].onchange=()=>{inputs[p].checked=inputs[a].checked;};}
      for(const ref of row.references||[]){const p=document.createElement('p');p.className='hint';p.textContent=ref.label+' · '+ref.license+' ';if(/^https:\/\//.test(ref.url)){const link=document.createElement('a');link.href=ref.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='查看来源';p.append(link);}article.append(p);}
      const button=document.createElement('button');button.type='button';button.className='button';button.textContent='采用本候选勾选的字段';
      const feedback=document.createElement('p');feedback.className='hint';feedback.setAttribute('role','status');
      button.onclick=()=>{
        const selected=Object.keys(inputs).filter(n=>inputs[n].checked);
        if(!selected.length){feedback.textContent='请先勾选想采用的字段。';return;}
        const example=this.form.elements.example,translation=this.form.elements.exampleTranslation;
        const changingExample=selected.includes('example')&&example.value!==fields.example;
        if(selected.includes('exampleTranslation')&&!changingExample&&(!fields.example||example.value.trim()!==fields.example)){
          feedback.textContent='这条汉译对应候选里的英文例句，请同时勾选该例句。';return;
        }
        const overwrites=selected.filter(n=>this.form.elements[n].value&&this.form.elements[n].value!==fields[n]);
        const clearTranslation=changingExample&&translation.value&&!selected.includes('exampleTranslation');
        if(clearTranslation)overwrites.push('exampleTranslation');
        if(overwrites.length&&!confirm('将更新以下已有字段：'+overwrites.map(n=>K.labels[n]).join('、')+'。继续？'))return;
        this.quick.cancel();
        if(clearTranslation){translation.value='';translation.dispatchEvent(new Event('input',{bubbles:true}));}
        for(const name of selected){this.form.elements[name].value=fields[name];this.form.elements[name].dispatchEvent(new Event('input',{bubbles:true}));}
        this.addReferences(row.references||[]);
        feedback.textContent='已填入表单，点击「保存词条」后生效。';
      };article.append(button,feedback);this.box.append(article);
    });
  }
  isHosted(){
    return !window.AndroidHost&&typeof location!=='undefined'&&!!location.hostname?.endsWith('.github.io');
  }
  platformSettings(){
    try{
      const value=JSON.parse((globalThis.VocabProfile||localStorage).getItem('cijian-ai-trial-v1'));
      if(value&&['off','ask','manual'].includes(value.mode)&&/^cj_[a-f0-9]{64}$/.test(value.code))return value;
    }catch{}
    return {mode:'off',code:''};
  }
  async platformAI(path,input){
    const url=window.CijianWorkerUrl;
    if(!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(url||''))throw new Error('平台 AI 尚未上线，可以继续使用本地词典。');
    const {code,mode}=this.platformSettings();
    if(!code)throw new Error('请在数据与设置中配置 AI 试用码。');
    if(input){
      if(mode==='off')throw new Error('平台 AI 已关闭，可在数据与设置中开启。');
      if(mode==='ask'&&!confirm('发送本次单词、相关释义及语境给平台 AI？生成和核验分别计次，服务端缓存命中不计次。'))throw new Error('已取消平台 AI 请求。');
    }
    let response;
    try{
      const attributed=input&&path==='/generate'&&window.CijianGenerateForAccount?.(code,input,AbortSignal.timeout(75000));
      response=await (attributed||fetch(url+path,{method:input?'POST':'GET',redirect:'error',credentials:'omit',
        headers:{Authorization:'Bearer '+code,'Content-Type':'application/json'},
        body:input?JSON.stringify(input):undefined,signal:AbortSignal.timeout(75000)}));
    }catch{throw new Error('平台 AI 暂时无法连接，请稍后再试。');}
    const result=await response.json();
    if(!response.ok)throw new Error('平台 AI · '+(result.error||'请求失败'));
    return result;
  }
  configureTrial(){
    const config=this.platformSettings(),dialog=document.createElement('dialog');
    dialog.className='ai-trial';dialog.setAttribute('aria-label','平台 AI');
    dialog.innerHTML=`<form><div class="dialog-head"><h2>平台 AI</h2><button class="icon-button" type="button" aria-label="关闭">×</button></div>
      <label>个人试用码<input type="password" name="code" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="填写试用码，勿填 API 密钥"></label>
      <fieldset><legend>使用方式</legend>
      <label><input type="radio" name="mode" value="off">关闭平台 AI</label>
      <label><input type="radio" name="mode" value="ask">每次请求前询问</label>
      <label><input type="radio" name="mode" value="manual">手动发起，批量任务中免逐次确认</label></fieldset>
      <p>试用码仅保存在当前浏览器。生成和核验分别计次，失败也计入上限。北京时间零点重置。</p>
      <p role="status"></p>
      <button class="button" data-usage type="button">查看今日额度</button>
      <div class="dialog-footer"><button type="button" class="button" data-forget>移除此码</button><button class="button primary">保存</button></div></form>`;
    const form=dialog.querySelector('form'),status=form.querySelector('[role="status"]');
    form.elements.code.value=config.code;form.elements.mode.value=config.mode;
    if(!window.CijianWorkerUrl)status.textContent='平台服务待开通。本地学习可正常使用。';
    form.querySelector('.icon-button').onclick=()=>dialog.close();
    form.querySelector('[data-forget]').onclick=()=>{(globalThis.VocabProfile||localStorage).removeItem('cijian-ai-trial-v1');dialog.close();};
    form.querySelector('[data-usage]').onclick=async()=>{
      if(form.elements.code.value.trim()!==this.platformSettings().code){status.textContent='请先保存新的试用码。';return;}
      status.textContent='正在查询…';
      try{
        const data=await this.platformAI('/usage');
        status.textContent=(data.enabled?'':'平台暂未开启 · ')+'今日已用 '+data.used+' / '+data.limit+' 次';
      }catch(e){status.textContent=e.message;}
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const mode=form.elements.mode.value,code=form.elements.code.value.trim();
      if((code||mode!=='off')&&!/^cj_[a-f0-9]{64}$/.test(code)){status.textContent='请输入有效的个人试用码。';return;}
      try{(globalThis.VocabProfile||localStorage).setItem('cijian-ai-trial-v1',JSON.stringify({mode,code}));dialog.close();}
      catch{status.textContent='浏览器未能保存设置。';}
    };
    dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
  }
  configure(){
    if(window.AndroidHost){window.AndroidHost.configureAI();return;}
    if(this.isHosted())return this.configureTrial();
    if(!/^https?:$/.test(location.protocol)){alert('请双击“启动AI学习器.cmd”，在本机服务页面配置。密钥不会保存在浏览器中。');return;}
    let dialog=document.getElementById('ai-key-dialog');if(!dialog){dialog=document.createElement('dialog');dialog.id='ai-key-dialog';dialog.setAttribute('aria-label','配置 DeepSeek');dialog.innerHTML='<form><h2>配置 DeepSeek</h2><p class="hint">密钥只保留在本机服务内存，重启需重新输入；不进入网页存储、词库备份或公开源码。生成可能产生API费用。</p><label>API Key<input name="apiKey" type="password" autocomplete="off" maxlength="500" required></label><label>模型<input name="model" value="deepseek-flash" maxlength="100" required></label><p role="status"></p><div class="dialog-footer"><button type="button" class="button" data-close>取消</button><button class="button primary">保存到本机服务</button></div></form>';document.body.append(dialog);dialog.querySelector('[data-close]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{dialog.querySelector('input[name="apiKey"]').value='';});dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();const form=e.target;try{const res=await fetch('/api/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiKey:form.elements.apiKey.value,model:form.elements.model.value})});const result=await res.json();if(!res.ok)throw new Error(result.error||'配置失败。');form.reset();dialog.close();alert('已配置到本机服务内存，现在可以点击生成。');}catch(err){form.querySelector('[role="status"]').textContent=err.message;}};}dialog.showModal();
  }
};
