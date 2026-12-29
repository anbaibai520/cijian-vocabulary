/* 英文优先录词界面控制器。
 * 本地匹配同步执行；网络在停止输入 700ms 后并行发起，不阻塞离线保存。
 * 每轮使用 token 隔离：换词、关闭弹窗后，旧请求不能写回新词条。
 * autoValues 记录自动填过的字段；换词只清除这些值，保留用户手写内容。
 */
window.QuickWordEditor = class {
  constructor(form) {
    this.form=form;this.token=0;this.timer=null;this.autoValues={};this.edited=new Set();this.references=[];
    this.preview=document.querySelector('#auto-preview');this.status=document.querySelector('#auto-status');this.online=document.querySelector('#auto-online');
    this.suggestions=document.querySelector('#word-suggestions');
    this.next=document.querySelector('#save-next');
    this.progress=document.querySelector('#entry-progress');
    // 连续录入时每个按键只搜前两个字母对应的候选，避免反复遍历整本词典。
    this.wordIndex=new Map();
    for(const word of Object.keys(window.VocabDictionaryData||{})){
      if(!/^[a-z][a-z '-]*$/i.test(word)||word.length<2)continue;
      const prefix=word.slice(0,2).toLowerCase();
      if(!this.wordIndex.has(prefix))this.wordIndex.set(prefix,[]);
      this.wordIndex.get(prefix).push(word);
    }
    this.suggestionIndex=-1;
    // 添加单词是高频自由输入场景，沿用手机系统键盘（联想、滑动输入和中英切换更可靠）。
    // 背诵题的受控拼写键盘不受此处影响。
    form.elements.word.readOnly=false;
    this.next.addEventListener('pointerdown',event=>{
      if(document.activeElement===form.elements.word)event.preventDefault();
    });
    try{this.online.checked=localStorage.getItem('wordspace-auto-online')!=='off';}catch{}
    form.elements.word.addEventListener('input',()=>this.changed());
    form.elements.word.setAttribute('aria-controls','word-suggestions');
    form.elements.word.setAttribute('aria-autocomplete','list');
    form.elements.word.addEventListener('keydown',event=>{
      // 输入法选字时的回车交给系统；方向键已选中联想项时先填词，再按一次才保存。
      if(event.isComposing||event.keyCode===229)return;
      if(event.key==='Enter'&&event.repeat){event.preventDefault();return;}
      const rows=[...this.suggestions.querySelectorAll('button')];if(!rows.length)return;
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){
        event.preventDefault();
        this.suggestionIndex=this.suggestionIndex<0?(event.key==='ArrowDown'?0:rows.length-1):(this.suggestionIndex+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length;
        rows.forEach((row,i)=>row.classList.toggle('selected',i===this.suggestionIndex));
        rows[this.suggestionIndex].scrollIntoView({block:'nearest'});
      }
      else if(event.key==='Enter'&&this.suggestionIndex>=0){event.preventDefault();this.choose(rows[this.suggestionIndex].dataset.word);}
      else if(event.key==='Escape')this.hideSuggestions();
    });
    for(const input of form.querySelectorAll('input[name],textarea[name]'))if(input.name!=='word')input.addEventListener('input',()=>{this.edited.add(input.name);delete this.autoValues[input.name];this.render();});
    this.online.addEventListener('change',()=>{try{localStorage.setItem('wordspace-auto-online',this.online.checked?'on':'off');}catch{}this.cancel();if(this.online.checked)this.changed();else this.status.textContent='已关闭联网补全。本地词库匹配仍然可用。';});
  }
  installWordKeyboard(){
    const input=this.form.elements.word;
    if(!input||input.dataset.keyboardReady)return;
    input.dataset.keyboardReady='true';
    input.readOnly=true;
    const host=document.createElement('div');host.className='word-input-keyboard';host.hidden=true;host.setAttribute('aria-label','英文输入键盘');this.keyboardHost=host;
    const rows=['qwertyuiop','asdfghjkl','zxcvbnm'];
    const press=(label,action)=>{const b=document.createElement('button');b.type='button';b.className='word-key';b.textContent=label;b.setAttribute('aria-label',action==='backspace'?'删除':action==='space'?'空格':label);b.addEventListener('pointerdown',e=>e.preventDefault());b.onclick=()=>{if(action==='backspace')input.value=input.value.slice(0,-1);else if(action==='space')input.value+=' ';else input.value+=label;input.dispatchEvent(new Event('input',{bubbles:true}));};return b;};
    rows.forEach(row=>{const line=document.createElement('div');line.className='word-key-row';[...row].forEach(ch=>line.append(press(ch,ch)));host.append(line);});
    const tools=document.createElement('div');tools.className='word-key-tools';tools.append(press('空格','space'),press('⌫','backspace'));const done=press('完成','done');done.onclick=()=>{this.hideKeyboard();input.blur();};tools.append(done);host.append(tools);
    // 键盘与复习键盘一样挂在页面底部，避免被长表单推到输入框下方。
    document.body.append(host);input.addEventListener('focus',()=>this.showKeyboard());
  }
  showKeyboard(){if(!this.keyboardHost)return;this.keyboardHost.hidden=false;document.body.classList.add('has-word-input-keyboard');}
  hideKeyboard(){if(this.keyboardHost)this.keyboardHost.hidden=true;document.body.classList.remove('has-word-input-keyboard');}
  cancel(hideKeyboard=true){this.token++;clearTimeout(this.timer);this.hideSuggestions();if(hideKeyboard)this.hideKeyboard();}
  hideSuggestions(){this.suggestions.replaceChildren();this.suggestions.hidden=true;this.suggestionIndex=-1;}
  choose(word){
    const input=this.form.elements.word;
    input.value=word;
    // 点选候选和手工输入共用同一条事件链，旧词的手动查询与 AI 候选也要同步失效。
    input.dispatchEvent(new Event('input',{bubbles:true}));
    this.hideSuggestions();
    input.focus({preventScroll:true});
  }
  suggest(value){
    this.hideSuggestions();const prefix=value.trim().toLowerCase();if(prefix.length<2||prefix.length>40)return;
    const matches=[];for(const word of this.wordIndex.get(prefix.slice(0,2))||[]){if(word.toLowerCase().startsWith(prefix))matches.push(word);}
    // 完全等于当前输入的标准词始终排在第一位，例如输入 cool 时先显示 cool，再显示 cooler / cooling。
    // 其余项目已整理的专项词优先，其次按词长，避免常见词被冷僻人名挤出首屏。
    const featured=window.VocabContentBank||{};
    matches.sort((a,b)=>Number(b.toLowerCase()===prefix)-Number(a.toLowerCase()===prefix)||Number(Boolean(featured[b]))-Number(Boolean(featured[a]))||a.length-b.length||a.localeCompare(b));
    for(const word of matches.slice(0,7)){
      const row=document.createElement('button');row.type='button';row.className='word-suggestion';row.dataset.word=word;row.setAttribute('role','option');
      const candidate=window.VocabEnrichment.localLookup(word,window.VocabDictionaryData||{})||{};
      const name=document.createElement('strong');name.textContent=word;
      const meaning=document.createElement('span');meaning.textContent=window.VocabCore.conciseMeaning(candidate.meaning)||'汉译待补充';
      const pos=document.createElement('small');pos.textContent=candidate.pos||'词性未标注';
      row.append(name,meaning,pos);row.addEventListener('pointerdown',e=>e.preventDefault());row.onclick=()=>this.choose(word);this.suggestions.append(row);
    }
    this.suggestions.hidden=!this.suggestions.childElementCount;
  }
  reset(online){
    this.cancel();this.autoValues={};this.edited.clear();this.references=[];
    if(typeof online==='boolean')this.online.checked=online;
    else try{this.online.checked=localStorage.getItem('wordspace-auto-online')!=='off';}catch{}
    const editing=Boolean(this.form.elements.namedItem('id').value);
    // 浏览器把表单中首个 submit 作为回车默认操作。编辑旧词时移除连续提交语义。
    this.next.hidden=editing;this.next.type=editing?'button':'submit';
    this.progress.textContent='';
    this.previous=this.form.elements.word.value.trim();
    for(const el of document.querySelectorAll('[data-editor-section]'))el.open=false;
    this.status.textContent=this.previous?'资料已载入，可直接保存或展开编辑。':'输入英文后自动匹配，支持保存未匹配词为草稿。';
    this.render();this.form.closest('dialog').scrollTop=0;
  }
  // 仅在落盘成功后进入下一词。保留同一个输入节点，避免 Android 收起并重新弹出键盘。
  continueAfter(saved,count){
    const online=this.online.checked,input=this.form.elements.word;
    this.form.reset();
    // hidden 字段的 value 会同步到默认值，reset 不能可靠清除上一词的解析标识。
    for(const field of this.form.querySelectorAll('input[type="hidden"]'))field.value='';
    this.form.elements.collection.value=saved.collection;
    this.reset(online);
    this.progress.textContent='已保存 '+count+' · '+(saved.draft?'草稿 ':'')+saved.word;
    input.focus({preventScroll:true});
  }
  values(){return Object.fromEntries(new FormData(this.form));}
  apply(candidate){
    const changes=window.VocabEnrichment.fillEmpty(this.values(),candidate);
    // 普通在线词典也可能返回整段文章。自动录入与 AI 补全沿用同一短题门槛。
    for(const field of window.VocabContentKit?.oversizedPracticeFields(changes)||[])delete changes[field];
    for(const [field,value] of Object.entries(changes)){if(this.edited.has(field))continue;const input=this.form.elements.namedItem(field);if(input){input.value=value;this.autoValues[field]=value;}}
    for(const ref of candidate.references||[])if(!this.references.some(row=>row.label===ref.label&&row.url===ref.url))this.references.push(ref);
    this.render();
  }
  changed(){
    this.cancel(false);const word=this.form.elements.word.value.trim(),token=this.token;this.suggest(word);
    if(word.toLowerCase()!==this.previous.toLowerCase()){
      for(const [field,value] of Object.entries(this.autoValues))if(this.form.elements[field]?.value===value)this.form.elements[field].value='';
      this.autoValues={};this.references=[];this.previous=word;
    }
    if(!word){this.status.textContent='输入英文后自动匹配。';this.render();return;}
    const local=window.VocabEnrichment.localLookup(word,window.VocabDictionaryData||{});
    if(local)this.apply(local);else this.render();
    // 自编资料优先离线填空字段，覆盖到的词可直接练习词性与辨析。
    const offline=window.VocabContentBank?.[word.toLowerCase()];if(offline)this.apply(offline);
    this.status.textContent=local?'已匹配本地词典。正在准备补充例句和近义词…':'本地暂无此词。可以联网查找，或直接保存为待完善草稿。';
    if(!this.online.checked){this.status.textContent=local?'已从本地词库匹配，未联网。':'本地未收录，可保存草稿，之后再完善。';return;}
    if(word.length<2)return;
    this.timer=setTimeout(()=>this.lookup(word,token),700);
  }
  async lookup(word,token){
    const current=()=>this.token===token&&this.form.closest('dialog').open&&this.form.elements.word.value.trim()===word;
    if(!current())return;
    this.status.textContent='正在联网补充例句和近义词，本地资料已可保存…';
    // 分别处理成功结果：一个接口超时不会让另一个已完成的结果一直等候。
    const tasks=[
      window.VocabProviders.freeDictionary.lookup(word).then(rows=>{
        if(current()&&rows[0]){
          // 沿用首个义项，避免为了句长换到另一个意思。
          this.apply(rows[0]);
        }
        return rows.length>0;
      }),
      window.VocabProviders.datamuse.lookup(word).then(words=>{if(current()&&words.length)this.apply({synonyms:'候选待辨析：'+words.join(', '),references:[{label:'Datamuse API',url:'https://www.datamuse.com/api/',license:'使用说明见来源链接'}]});return words.length>0;})
    ];
    const results=await Promise.allSettled(tasks);if(!current())return;
    const failed=results.filter(r=>r.status==='rejected').length;
    this.status.textContent=failed?'联网补全有部分未完成；已匹配内容可保存，空缺项之后再编辑。':'自动匹配完成。请核对义项；词族辨析和个人例句可在详细编辑中补充。';
    this.render();
  }
  render(){
    const v=this.values();this.preview.replaceChildren();if(!v.word)return;
    const add=(tag,text)=>{if(!text)return;const el=document.createElement(tag);el.textContent=text;this.preview.append(el);};
    add('small',(v.pos||'词性未标注')+(v.phonetic?' · '+window.VocabCore.formatPhonetic(v.phonetic):' · 音标待补充'));
    add('strong',window.VocabCore.conciseMeaning(v.meaning)||'汉译待补充');
    add('p',v.definition?v.definition.split('\n')[0].slice(0,180):'英文释义待补充');
    add('p',v.example?'例句：'+v.example:'例句待补充');
    const missing=[['meaning','中文义'],['phonetic','音标'],['pos','词性'],['example','例句'],['family','词形'],['synonyms','近义词笔记']].filter(([f])=>!v[f]).map(([,name])=>name);
    add('small',missing.length?'待补充：'+missing.join('、'):'基础资料已匹配，可展开编辑确认。');
  }
};
