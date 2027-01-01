/* 练习呈现与评分计算分离：每种题型只呈现相关字段，提交后不保留输入框。
 * 纯HTML生成器可用Node验证信息隐藏、答案揭示和评分顺序，不访问存储或网络。
 */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.VocabReviewView=api;})(globalThis,function(){
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function interval(ms){const minutes=Math.round(ms/60000);return minutes<60?minutes+'分钟后':minutes<1440?Number((minutes/60).toFixed(1))+'小时后':Number((minutes/1440).toFixed(1))+'天后';}
  // ECDICT 的旧式 WordNet 数据按词性分组，不一定把日常最常用词性放在最前面。
  // 单词性词条优先匹配对应词性的英文义项；少量高频歧义词补一条简明日常主释义，
  // 原词典义项仍全部保留在“其他释义”中，不丢失资料。
  const commonDefinition={
    cool:'pleasantly low in temperature; neither warm nor hot',
    fast:'moving or able to move quickly'
  };
  function sensePos(text){const token=(String(text).match(/^\s*(n|v|a|s|r|adj|adv|prep|pron|conj|num)\.?(?:\s|$)/i)||[])[1]?.toLowerCase();return ({n:'noun',v:'verb',a:'adjective',s:'adjective',adj:'adjective',r:'adverb',adv:'adverb',prep:'preposition',pron:'pronoun',conj:'conjunction',num:'numeral'})[token]||'';}
  function wordPoses(value){const raw=String(value||'').toLowerCase(),rows=[];for(const [name,pattern] of [['adjective',/形容词|\badj(?:ective)?\b/],['adverb',/副词|\badv(?:erb)?\b/],['verb',/动词|\b(?:verb|vt|vi|v)\b/],['noun',/名词|\b(?:noun|n)\b/],['preposition',/介词|\bprep(?:osition)?\b/],['pronoun',/代词|\bpron(?:oun)?\b/],['numeral',/数词|\bnum(?:eral)?\b/]])if(pattern.test(raw))rows.push(name);return rows;}
  function englishSenses(w){
    // 原词典的缩进续行仍属同一条释义。
    const rows=String(w.definition||'').replace(/\\(?:r\\)?n/g,'\n').replace(/\r?\n[ \t]{2,}/g,' ').split(/\n+|\s*;\s*(?=(?:n|v|a|s|r|adj|adv|prep|pron|conj|num)\.?\s)/i).map(s=>s.trim()).filter(Boolean);
    const preferred=wordPoses(w.pos);if(preferred.length===1){const matched=rows.filter(row=>sensePos(row)===preferred[0]),rest=rows.filter(row=>sensePos(row)!==preferred[0]);if(matched.length)rows.splice(0,rows.length,...matched,...rest);}
    const override=commonDefinition[String(w.word||'').trim().toLowerCase()];
    if(override)rows.unshift(override);
    return [...new Set(rows.length?rows:['英文释义待补充'])];
  }
  // 题面只做视觉精简。判分、AI 核对和断点都继续使用原题及完整答案。
  function fullText(label,text){
    return `<details class="review-full"><summary>${esc(label)}</summary><p>${esc(text)}</p></details>`;
  }
  function shortSense(text,limit=76){
    const line=String(text).trim().replace(/\s+/g,' ');
    if(line.length<=limit)return line;
    // 英文释义优先取完整首句或分号前的核心义，不在单词中间截断。
    const clause=line.match(/^.{16,}?(?=[;；。]|[.!?](?:\s|$))/)?.[0];
    if(clause&&clause.length<=limit)return clause;
    const words=line.split(' '),kept=[];
    let length=0;
    for(const word of words){
      if(length+word.length>limit)break;
      kept.push(word);length+=word.length+1;
    }
    return kept.length?kept.join(' ')+'…':[...line].slice(0,limit).join('')+'…';
  }
  function definitionText(C,w,mode){
    const zh=C.conciseMeaning(w.meaning,2,24)||'中文义待补充',en=shortSense(englishSenses(w)[0]);
    return mode==='en'?en:mode==='zh'?zh:[...new Set([zh,en])].join('\n');
  }
  function definitionHTML(C,w,mode,heading=false){
    const text=definitionText(C,w,mode),senses=mode==='zh'?[]:englishSenses(w);
    const extra=[];
    if(mode!=='en'&&w.meaning&&C.conciseMeaning(w.meaning,30,500)!==C.conciseMeaning(w.meaning,2,24))extra.push(w.meaning);
    if(senses.length&&shortSense(senses[0])!==senses[0])extra.push(senses[0]);
    extra.push(...senses.slice(1));
    const body=heading?`<h1 class="compact-heading">${esc(text)}</h1>`:`<p class="review-meaning">${esc(text)}</p>`;
    return body+(extra.length?fullText('查看完整释义',extra.join('\n')):'');
  }
  // 超长单句把阅读窗口移到空格附近。中文说明没有空格，按字符处理。
  function nearGap(text,left){
    if(text.length<=76)return text;
    const words=text.trim().split(/\s+/);
    const part=(left?words.slice(-7):words.slice(0,7)).join(' ');
    if(part.length<=76)return left?'… '+part+(/\s$/.test(text)?' ':''):(/^\s/.test(text)?' ':'')+part+' …';
    const chars=[...text];
    return left?'…'+chars.slice(-64).join(''):chars.slice(0,64).join('')+'…';
  }
  function promptHTML(value){
    const raw=String(value||'').trim(),line=raw.replace(/\s+/g,' ');
    let focus=line;
    if(line.length>105){
      // 旧题优先显示填空所在句，保留变形要求及二选一的候选。多个空格不能漏掉任意一个。
      const gaps=[...line.matchAll(/[_＿]{2,}/g)];
      if(gaps.length){
        const first=gaps[0].index,last=gaps[gaps.length-1],end=last.index+last[0].length;
        const prefix=line.slice(0,first).match(/^[^：:。！？]{1,48}[：:]\s*/)?.[0]||'';
        const before=line.slice(prefix.length,first).split(/(?:[。！？]|[.?!]\s+)\s*/).pop();
        const after=line.slice(end).split(/(?<=[。！？])|(?<=[.?!])\s+/)[0];
        // 多空之间夹着整段背景时同样缩短，保留所有空格及紧邻的线索。
        let middle=gaps[0][0];
        for(let i=1;i<gaps.length;i++){
          const previous=gaps[i-1],gap=gaps[i],between=line.slice(previous.index+previous[0].length,gap.index);
          middle+=(between.length>110?nearGap(between,false)+nearGap(between,true):between)+gap[0];
        }
        focus=prefix+nearGap(before,true)+middle+nearGap(after,false);
        const pair=line.match(/[A-Za-z]['’A-Za-z-]*\s*[/／]\s*[A-Za-z]['’A-Za-z-]*/)?.[0];
        if(pair&&!focus.includes(pair))focus=pair+'：'+focus;
      }else focus=shortSense(line,105);
    }
    return `<h1 class="compact-heading">${esc(focus)}</h1>`+(focus===line?'':fullText('查看完整题干',raw));
  }
  // 使用Unicode字符索引，支持句中编辑，避免删除半个代理字符。
  function editAnswer(state,action,value='') {
    const chars=[...(state.answer||'')], pos=Math.max(0,Math.min(chars.length,state.cursor??chars.length));
    state.cursor=pos;
    if(action==='left')state.cursor=Math.max(0,pos-1);
    else if(action==='right')state.cursor=Math.min(chars.length,pos+1);
    else if(action==='home')state.cursor=0;
    else if(action==='end')state.cursor=chars.length;
    else if(action==='clear'){chars.length=0;state.cursor=0;}
    else if(action==='backspace'&&pos){chars.splice(pos-1,1);state.cursor--;}
    else if(action==='delete')chars.splice(pos,1);
    else if(action==='insert'&&chars.length+[...value].length<=4000){chars.splice(pos,0,...value);state.cursor+=([...value].length);}
    state.answer=chars.join('');return state;
  }
  function keyboardKeys(w,session,t){
    const key=c=>`<button type="button" class="spell-key" data-key="${esc(c)}" aria-label="${c===' '?'输入空格':'输入 '+esc(c)}">${c===' '?'空格':esc(session.spellUpper?c.toUpperCase():c)}</button>`;
    const action=(name,text)=>`<button type="button" class="spell-key key-control" data-spell="${name}" aria-label="${text}" ${name==='shift'?`aria-pressed="${Boolean(session.spellUpper)}"`:''}>${text}</button>`;
    const rows=session.symbols?['1234567890',"@#%&*()!?",'.,:;"/+-=']:['qwertyuiop','asdfghjkl','zxcvbnm'];
    return `<div class="key-toolbar"><span>英文作答</span>${action('left','光标左移')}${action('right','光标右移')}${action('clear','清空')}</div>${rows.map((r,i)=>`<div class="spell-row">${i===2?action('shift','⇧'):''}${[...r].map(key).join('')}${i===2?action('backspace','⌫'):''}</div>`).join('')}<div class="spell-row">${action('symbols',session.symbols?'ABC':'123')}${key("'")}${key(' ')}${t==='usage'?action('newline','换行'):key('-')}<button type="submit" form="answer-entry" class="spell-key key-submit" aria-label="提交答案">检查</button></div>`;
  }
  function keyboard(w,session,t){
    const sentence=t==='usage',label=sentence?'你的新句子':t==='spelling'?'你的拼写答案':'你的英文答案';
    return `<form id="answer-entry" class="answer-entry spelling-entry"><p class="hint">${sentence?'写一句自己的话；点击文字可定位光标。':'点击字母作答；点击文字可修改中间内容。'}</p><div id="spelling-answer" class="spelling-answer" role="textbox" aria-label="${label}" aria-multiline="${sentence}" aria-readonly="true" tabindex="0"><span id="spelling-text">${esc(session.answer||'')}</span></div><button type="submit" class="button primary" id="reveal" ${session.answer?.trim()?'':'disabled'}>提交并查看答案</button><button type="button" class="button quiet" id="skip-input" aria-label="跳过此题并查看答案，只能选择忘记"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5l11 7-11 7zM19 5v14"/></svg><span>跳过此题</span></button><div class="spelling-keyboard" role="group" aria-label="应用内英文键盘">${keyboardKeys(w,session,t)}</div></form>`;
  }
  // 每个词块用独立ID，重复词也能分别选择；已用词块保留占位，不使词库不断跳动。
  function tiles(C,w,session){
    const puzzle=session.puzzle||C.sentenceTiles(w.example),selected=new Set(puzzle.selected),byId=new Map(puzzle.bank.map(t=>[t.id,t]));
    const hasTranslation=Boolean(w.exampleTranslation);
    const hintText=hasTranslation?w.exampleTranslation:'例句汉译待补充';
    return `<section class="sentence-puzzle" aria-label="例句词块排序"><p class="hint">目标词：${esc(w.word)} · ${esc(definitionText(C,w,session.definitionMode||'both').replace(/\n/g,' / '))}</p><p class="sentence-translation" aria-label="例句汉译">${esc(hintText)}</p><div class="sentence-answer" role="group" aria-label="已选择的词块">${puzzle.selected.map(id=>`<button type="button" draggable="true" class="word-tile chosen" data-remove-tile="${id}" data-tile-id="${id}" aria-label="拖动或撤回 ${esc(byId.get(id).text)}">${esc(byId.get(id).text)}</button>`).join('')||'<span class="hint">点击下面的词块，或长按拖动词块到这里</span>'}</div><div class="sentence-bank" role="group" aria-label="可选择的词块">${puzzle.bank.map(t=>selected.has(t.id)?`<span class="word-tile tile-placeholder" aria-hidden="true">${esc(t.text)}</span>`:`<button type="button" draggable="true" class="word-tile" data-tile="${t.id}" data-tile-id="${t.id}">${esc(t.text)}</button>`).join('')}</div><p class="hint">点击词块可选取；长按拖动可调整顺序。</p><div class="sentence-actions"><button type="button" class="button quiet" id="undo-tile" ${puzzle.selected.length?'':'disabled'}>撤回上一个</button><button type="button" class="button quiet" id="clear-tiles" ${puzzle.selected.length?'':'disabled'}>清空</button><button type="button" class="button primary" id="check-sentence" ${puzzle.selected.length===puzzle.bank.length?'':'disabled'}>检查答案</button><button type="button" class="button quiet" id="skip-input" aria-label="跳过此题并查看原句，只能选择忘记">跳过并看原句</button></div></section>`;
  }
  // 词义与单词性均为四选一；多词性题要全部选出后再核对。
  function choices(C,w,t,session,q){
    const fallback=t==='pos'?['名词','动词','形容词','副词']:['增加','决定','保持','适应'];
    const correct=t==='pos'&&Array.isArray(q.answers)?q.answers:[q.answer];
    const multi=t==='pos'&&q.multiple,selected=new Set(session.choiceSelected||[]);
    const options=[...new Set([...(session.choiceOptions||[]),...correct,...fallback].filter(Boolean))].slice(0,multi?Math.max(4,correct.length+1):4);
    // 仅压缩完整义项，点击仍提交原值。两个选项精简后重名时始终展开原文。
    const labels=options.map(option=>{
      if(t!=='meaning'||option.length<=16)return option;
      const short=C.conciseMeaning(option,2,16);
      return short.endsWith('…')?option:short;
    });
    const label=(option,index)=>labels.indexOf(labels[index])===labels.lastIndexOf(labels[index])?labels[index]:option;
    const multiHint=multi?`请选择 <strong>${correct.length}</strong> 项符合的词性（已选 ${selected.size} / ${correct.length}），再点击确认核对。`:!session.drill&&C.needsPosStep(w,t)?'选好词义后继续选择词性。':'请选择最符合的答案，选择后立即核对。';
    return `<section class="choice-question" role="${multi?'group':'radiogroup'}" aria-label="${t==='meaning'?'选择正确汉译':'选择正确词性'}"><p class="hint">${multiHint}</p><div class="choice-grid">${options.map((option,index)=>`<button type="button" class="button choice-option ${multi&&selected.has(option)?'selected':''}" data-choice="${esc(option)}" role="${multi?'checkbox':'radio'}" aria-checked="${multi?selected.has(option):false}" aria-pressed="${multi?selected.has(option):false}">${esc(label(option,index))}</button>`).join('')}</div>${multi?`<button type="button" class="button primary choice-confirm" id="check-choices" ${selected.size===correct.length?'':'disabled'}>确认选择并检查</button>`:''}</section>`;
  }
  function html(C,w,t,session){
    const paired=t==='pos'&&session.firstChoice?.index===session.index&&Boolean(session.firstChoice);
    const first=!session.drill&&t==='meaning'&&C.needsPosStep(w,t);
    const outcome=paired&&session.revealed?C.recallResult(w,session.firstChoice.answer,session.answer,session):null;
    const steps=first?' · 1/2':paired?' · 2/2':'';
    const summary=outcome?`<section class="recall-summary"><p>词义 ${outcome.meaning?'✓':'✗'}　${esc(C.questionFor(w,'meaning').answer)}</p><p>词性 ${outcome.pos?'✓':'✗'}　${esc(C.posLabels(w.pos).join(' / '))}</p>${!C.baseAnswer(w,'meaning',session.firstChoice.answer)?`<p>你选的词义 · ${esc(session.firstChoice.answer)}</p>`:''}${!C.baseAnswer(w,'pos',session.answer)?`<p>你选的词性 · ${esc(session.answer.split('|').join(' / '))}</p>`:''}</section>`:'';
    const q=C.questionFor(w,t),revealed=session.revealed,result=outcome?outcome.passed:revealed?C.grade(w,t,session.answer,session):null,now=Date.now(),mode=['zh','en','both'].includes(session.definitionMode)?session.definitionMode:'both';
    const manual=!!(session.accepted||session.overrides?.[t]||paired&&session.overrides?.meaning);
    const personal=revealed&&!session.skipped&&(C.acceptedByUser(w,t,session.answer)||paired&&C.acceptedByUser(w,'meaning',session.firstChoice.answer));
    // 允许纠正首次提交的排序误判。看过答案后重试，仍按第一次作答安排复习。
    const failed=t==='context'&&!!session.sentenceFailed&&(session.firstSentenceAnswer===undefined||!C.grade(w,t,session.firstSentenceAnswer,session));
    const identity=['meaning','pos'].includes(t);
    // 词义题的汉译、词性题的词性已在参考答案中，不在上面重复。
    const meaning=paired?summary:t==='usage'||(revealed&&t==='pos')?definitionHTML(C,w,mode):
      revealed&&t==='meaning'&&mode!=='zh'?definitionHTML(C,w,'en'):'';
    const title=identity?`<h1 class="english-word">${esc(w.word)}</h1>`:t==='spelling'?definitionHTML(C,w,mode,true):promptHTML(q.prompt);
    const pos=t==='meaning'&&revealed?`<p class="review-reference"><span class="badge">${esc(w.pos||'词性待补充')}</span></p>`:'';
    const reference=!paired&&revealed&&q.answer!==null?`<div class="review-reference"><span class="hint">参考答案</span><strong>${esc(t==='context'?q.answer:q.answer.split('|').join(' / '))}</strong>${t==='spelling'?`<button type="button" class="button quiet review-speak" data-speak-review="answer">▷ 朗读答案</button><p class="hint">${esc([w.pos||'词性未标注',C.formatPhonetic(w.phonetic)||'音标待补充'].join(' · '))}</p>`:identity?'':`<p class="hint">${esc(w.word)} · ${esc(definitionText(C,w,mode).replace(/\n/g,' / '))}</p>`}</div>`:'';
    let input='';
    if(!revealed){
      input=['meaning','pos'].includes(t)?choices(C,w,t,session,q):['spelling','usage','morphology','synonym','transfer'].includes(t)?keyboard(w,session,t):t==='context'?tiles(C,w,session):`<form id="answer-entry" class="answer-entry"><label class="answer-label">${t==='usage'?'你的新句子':'你的回答'}<textarea id="answer" rows="${t==='usage'?3:2}" maxlength="4000" placeholder="${t==='usage'?'试着用这个词表达一件自己的事':'尝试填写答案'}" enterkeyhint="${t==='usage'?'enter':'done'}" autocapitalize="none" autocomplete="off" spellcheck="false">${esc(session.answer)}</textarea></label><button type="submit" class="button primary" id="reveal">提交并查看答案</button></form>`;
    }
    const feedback=revealed?`<section class="rating-area" aria-label="选择记忆程度">${result===false?`<p class="danger">${session.skipped?'已跳过，请选择“忘记”安排复习。':t==='context'?'与原句顺序不同，本轮按“忘记”记录。':outcome&&outcome.meaning!==outcome.pos?'答对的一项按正确记录，忘记只计入错项。':'答案未匹配，有疑问可点“核对答案”。'}</p>`:result===true?`<p class="success">${failed?'本次已排对，本轮看过答案，请按“忘记”记录。':manual?'本题已改判正确':personal?'已匹配个人答案':'答案匹配'}</p>`:''}${t==='context'&&result===false?'<button type="button" class="button" id="retry-sentence">再排一次</button>':''}${t==='usage'?'<p class="hint">词性、搭配、表达意思都正确吗？会认但不会用时选模糊。</p>':''}<div class="ratings">${[['again','忘记'],['hard','模糊'],['good','正确'],['easy','轻松']].map(([rating,name])=>`<button type="button" class="button ${((result===false||failed)?rating==='again':result===true?rating==='good':false)?'primary recommended-rating':''}" data-rating="${rating}" ${(result===false||t==='context'&&failed)&&rating!=='again'?'disabled':''}><span>${name}${((result===false||failed)&&rating==='again'||result===true&&!failed&&rating==='good')?' · 推荐':''}</span><small>${interval(C.scheduleFor(w,paired&&outcome?.meaning&&!outcome?.pos?'pos':paired?'meaning':t,rating,now).due-now)}</small></button>`).join('')}</div></section>`:'';
    const relevant=t==='pos'?[]:t==='morphology'?[['词族与词形',w.family]]:t==='synonym'?[['近义词辨析',w.synonyms]]:t==='usage'?[['搭配',w.collocations],['参考原句',w.example]]:t==='context'||t==='transfer'?[['例句',w.example],['搭配',w.collocations]]:[['完整汉译',C.conciseMeaning(w.meaning)!==w.meaning?w.meaning:''],['英文释义',w.definition],['原文例句',w.example]];
    const notes=revealed&&relevant.some(([,text])=>text)?`<details class="review-notes"><summary>展开本题笔记</summary>${relevant.filter(([,text])=>text).map(([title,text])=>`<section><h3>${title}</h3><p>${esc(text)}</p></section>`).join('')}</details>`:'';
    const response=revealed&&session.answer?`<details class="review-response"><summary>查看我的回答</summary><p>${esc(session.answer)}</p></details>`:'';
    const modes=[['zh','汉译'],['en','英文释义'],['both','二者都要']],modeIndex=Math.max(0,modes.findIndex(([value])=>value===mode));
    // 用独立滑块承载选中态：按钮本身不再改变宽度或阴影，连续切换也不会相互粘连。
    const displaySwitch=`<div class="review-definition-tabs" role="group" aria-label="切换释义显示" data-active-index="${modeIndex}">${modes.map(([value,name])=>`<button type="button" class="${value===mode?'active':''}" data-definition-mode="${value}" aria-pressed="${value===mode}">${name}</button>`).join('')}</div>`;
    const resultClass=revealed&&result!==null?` review-result-${result?'correct':'wrong'}`:'';
    const hasExplanation=w.synonymExplanation&&w.synonymExplanationKey===JSON.stringify([w.word,w.meaning,w.synonymPrompt,w.synonymAnswer]);
    const explanation=revealed&&t==='synonym'?`<section class="question-explanation" aria-label="辨析题解析"><h3>本题解析</h3>${hasExplanation?conciseExplanation(w.synonymExplanation):w.synonyms?`<details><summary>词库辨析笔记</summary><p>${esc(w.synonyms)}</p></details>`:''}${!hasExplanation||w.synonymExplanation.length>260?`<button type="button" class="button" id="explain-question">${hasExplanation?'生成精简解析':'用 DeepSeek 生成本题解析'}</button><p id="explanation-status" role="status" aria-live="polite"></p>`:''}</section>`:'';
    const spellingAudio=t==='spelling'&&!revealed?'<button type="button" class="button quiet review-speak review-speak-prompt" data-speak-review="prompt">▷ 听单词读音</button>':'';
    return `<div class="review-heading"><button type="button" class="button quiet" id="exit-review">← 退出本轮</button><span>${session.index+1} / ${session.queue.length}</span></div><progress max="${session.queue.length}" value="${session.index}" aria-label="本轮进度"></progress>${displaySwitch}<article class="review-card${resultClass}${revealed?' answer-shown':''}" data-review-type="${t}"><div class="question-tools"><span class="badge">${C.TYPES[t]}${steps}${first||paired?' · 第 '+(C.meaningPasses(w)+1)+' 轮':''}</span><button type="button" class="button quiet" id="report-question">提交问题</button></div><div class="review-primary">${title}${spellingAudio}${meaning}${pos}${reference}</div>${input}${explanation}${feedback}${response}${notes}</article>`;
  }
  function conciseExplanation(value){
    const raw=String(value||'').trim(),short=raw.length>260?raw.slice(0,180)+'…':raw;
    const [first,...rest]=short.split(/\n+/);
    return `<p class="explanation-summary"><strong>${esc(first)}</strong>${rest.length?'<br>'+rest.map(esc).join('<br>'):''}</p>${raw.length>260?`<details><summary>展开完整解析</summary><p>${esc(raw)}</p></details>`:''}`;
  }
  // 空隙本身没有词块元素，用行的几何位置确定插入点。
  function sentenceDropPosition(area,items,x,y){
    if(x<area.left||x>area.right||y<area.top||y>area.bottom)return null;
    if(!items.length)return {targetId:null,after:false,left:area.left+4,top:area.top+8,height:36};
    const rows=[];
    for(const item of items){
      let row=rows.find(row=>Math.min(row.bottom,item.bottom)>Math.max(row.top,item.top));
      if(!row){row={top:item.top,bottom:item.bottom,items:[]};rows.push(row);}
      row.top=Math.min(row.top,item.top);row.bottom=Math.max(row.bottom,item.bottom);row.items.push(item);
    }
    rows.sort((a,b)=>a.top-b.top);
    const distance=row=>y<row.top?row.top-y:y>row.bottom?y-row.bottom:0;
    const row=rows.reduce((best,current)=>distance(current)<distance(best)?current:best);
    row.items.sort((a,b)=>a.left-b.left);
    let target,after;
    if(y<rows[0].top){target=rows[0].items[0];after=false;}
    else if(y>rows[rows.length-1].bottom){const last=rows[rows.length-1].items;target=last[last.length-1];after=true;}
    else{target=row.items.find(item=>x<(item.left+item.right)/2);after=!target;if(!target)target=row.items[row.items.length-1];}
    return {targetId:target.id,after,left:after?target.right+3:target.left-3,top:target.top,height:target.bottom-target.top};
  }
  function bindPointerKeys(panel,activate){
    // 双手交替输入时第二个指头可能先抬起。按落指顺序交付，既不丢字也不颠倒字母。
    // 删除、提交和布局切换不参与组合触摸，避免两根手指跨键时提前交卷。
    const held=new Map(),queue=[];
    panel.onpointerdown=event=>{
      if(event.button!==0||held.has(event.pointerId))return;
      const key=event.target.closest('button');if(!key||key.disabled)return;
      event.preventDefault();
      if(held.size&&(key.dataset?.key===undefined||queue.some(p=>p.key.dataset?.key===undefined)))return;
      const press={key,bounds:key.getBoundingClientRect(),done:false};
      held.set(event.pointerId,press);queue.push(press);
      panel.setPointerCapture(event.pointerId);key.classList.add('key-held');
    };
    const finish=(event,cancelled)=>{
      const press=held.get(event.pointerId);if(!press)return;
      const {key,bounds}=press;held.delete(event.pointerId);press.done=true;
      if(![...held.values()].some(other=>other.key===key))key.classList.remove('key-held');
      // 按键跟随视口移动时取消这次触摸，避免横竖屏切换后误交卷。
      const current=key.getBoundingClientRect();
      press.valid=!cancelled&&Math.abs(current.left-bounds.left)<6&&Math.abs(current.top-bounds.top)<6&&event.clientX>=bounds.left&&event.clientX<=bounds.right&&event.clientY>=bounds.top&&event.clientY<=bounds.bottom;
      while(queue[0]?.done){const action=queue.shift();if(action.valid)activate(action.key);}
    };
    panel.onpointerup=event=>{event.preventDefault();finish(event,false);};
    panel.onpointercancel=panel.onlostpointercapture=event=>{
      if(event)finish(event,true);
      else for(const pointerId of held.keys())finish({pointerId},true);
    };
    panel.onclick=event=>{event.preventDefault();if(event.detail===0){const key=event.target.closest('button');if(key&&!key.disabled)activate(key);}};
  }
  function practiceSession(C){
  function shuffle(rows,random){
    for(let i=rows.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[rows[i],rows[j]]=[rows[j],rows[i]];}
    return rows;
  }
  function choices(word,type,words,random=Math.random){
    const correct=type==='meaning'?[C.conciseMeaning(word.meaning)]:C.posLabels(word.pos);
    const fallback=type==='meaning'?['增加','决定','保持','适应','显著的','减少','发现','完成','提供','接受','避免','解释','改善','比较','允许','拒绝','支持','需要','选择','创造','观察','包含','保护','发展','建立','成功的','困难的','安静的','迅速地','机会','环境','结果']:['名词','动词','形容词','副词','介词','代词','连词','数词','感叹词'];
    const parts=value=>C.conciseMeaning(value,30,500).split(/[；;，,、/]/).map(C.key).filter(Boolean);
    const used=new Set(correct.map(C.key)),correctParts=new Set(type==='meaning'?parts(word.meaning):correct.flatMap(parts));
    const pool=words.flatMap(item=>type==='meaning'?[C.conciseMeaning(item.meaning)]:C.posLabels(item.pos));
    const picked=[];
    const count=Math.max(4,correct.length+(type==='pos'&&correct.length>1?1:0));
    const groups=C.posGroups(word);
    const related=new Set(type==='meaning'&&word.pos?words.filter(w=>w.pos&&C.posGroups(w).some(p=>groups.includes(p))).map(w=>C.conciseMeaning(w.meaning)):[]);
    const mixed=shuffle([...pool,...fallback],random),old=new Set(type==='meaning'?word.review?.meaning?.options:[]);
    for(const value of mixed.sort((a,b)=>Number(old.has(a))-Number(old.has(b))||Number(related.has(b))-Number(related.has(a)))){
      const key=C.key(value);
      if(!key||used.has(key)||type==='meaning'&&(value.length>18||parts(value).some(part=>correctParts.has(part))))continue;
      used.add(key);picked.push(value);
      if(picked.length===count-correct.length)break;
    }
    return shuffle([...correct,...picked],random);
  }
  function fingerprint(word,type){return JSON.stringify([word.word,word.meaning,word.pos,word.definition,type==='context'?word.example:'',C.questionFor(word,type)]);}
  function snapshot(session,words){
    if(!session||session.index>=session.queue.length)return null;
    const task=session.queue[session.index],word=words.find(item=>item.id===task.id);
    if(!word)return null;
    return {version:1,session:{...session,admittedIds:[...(session.admittedIds||[])]},attempts:word.review[task.type]?.attempts||0,fingerprint:fingerprint(word,task.type)};
  }
  function restore(saved,words){
    if(saved?.version!==1||!saved.session||!Array.isArray(saved.session.queue))return null;
    const session=saved.session;
    if(!Number.isInteger(session.index)||session.index<0||session.index>=session.queue.length||session.queue.length>160000)return null;
    if(session.queue.some(task=>!task||typeof task.id!=='string'||!C.TYPES[task.type]))return null;
    const byId=new Map(words.map(word=>[word.id,word]));
    let index=session.index;
    while(index<session.queue.length){
      const task=session.queue[index],word=byId.get(task.id);
      if(!word||!C.unlockedTypes(word).includes(task.type)){index++;continue;}
      if(index===session.index&&(word.review[task.type]?.attempts||0)>saved.attempts){index++;continue;}
      break;
    }
    if(index===session.queue.length)return null;
    const task=session.queue[index],word=byId.get(task.id),same=index===session.index&&saved.fingerprint===fingerprint(word,task.type);
    // 保留已完成的索引，清理尚未答的旧辨析题及已删除/失效词条，避免恢复后再次混入日程。
    const queue=session.queue.filter((item,i)=>{
      if(i<index)return true;
      const current=byId.get(item.id);
      return current&&C.unlockedTypes(current).includes(item.type);
    });
    const next={queue,index,admittedIds:new Set((Array.isArray(session.admittedIds)?session.admittedIds:[]).filter(id=>byId.has(id))),started:Date.now(),answer:'',revealed:false,definitionMode:session.definitionMode};
    if(session.shortScope==='all'||C.DAILY_TYPES.includes(session.shortScope))next.shortScope=session.shortScope;
    if(next.shortScope&&Number.isSafeInteger(session.batchSize)&&session.batchSize>0)next.batchSize=session.batchSize;
    if(Array.isArray(session.results))next.results=session.results.slice(0,index*2).map(r=>({correct:!!r?.correct,rating:r?.rating}));
    if(Array.isArray(session.unlockedIds))next.unlockedIds=session.unlockedIds.filter(id=>byId.has(id));
    if(same){
      for(const name of ['answer','skipped','revealed','choiceKey','choiceOptions','choiceSelected','puzzle','puzzleKey','sentenceFailed','sentenceHintOpen','sentenceHintUsed','firstSentenceAnswer','retried','spellUpper','symbols','cursor'])if(session[name]!==undefined)next[name]=session[name];
      if(C.needsPosStep(word,task.type)){
        if(session.firstChoice?.index===index&&typeof session.firstChoice.answer==='string'&&session.firstChoice.answer.length<=500)next.firstChoice=session.firstChoice;
        else if(next.revealed||next.choiceKey?.endsWith?.(':pos')){next.revealed=false;next.answer='';next.choiceKey=null;}
      }
      if(typeof next.answer!=='string'||next.answer.length>4000)return null;
      if(next.revealed&&!next.skipped&&next.answer.trim()&&session.overrides){
        for(const kind of next.firstChoice?['meaning','pos']:[task.type]){
          const answer=kind==='meaning'&&next.firstChoice?next.firstChoice.answer:next.answer;
          if(session.overrides[kind]===true&&C.key(answer)&&C.baseAnswer(word,kind,answer)===false)
            (next.overrides??={})[kind]=true;
        }
      }
      if(next.revealed&&!next.skipped&&next.answer.trim()&&session.accepted===true&&['spelling','transfer','synonym','morphology'].includes(task.type))next.accepted=true;
      if(next.choiceOptions&&(!Array.isArray(next.choiceOptions)||next.choiceOptions.some(value=>typeof value!=='string')))return null;
      if(next.choiceSelected&&(!Array.isArray(next.choiceSelected)||next.choiceSelected.some(value=>!next.choiceOptions?.includes(value))))return null;
      next.revealed=Boolean(next.revealed);
      if(next.puzzle){
        const canonical=C.sentenceTiles(word.example,Math.random,next.puzzle.layout!==2),ids=new Set(canonical.bank.map(tile=>tile.id));
        if(!Array.isArray(next.puzzle.selected)||new Set(next.puzzle.selected).size!==next.puzzle.selected.length||next.puzzle.selected.some(id=>!ids.has(id)))return null;
        const bank=next.puzzle.bank;
        if(!Array.isArray(bank)||bank.length!==ids.size||new Set(bank.map(tile=>tile.id)).size!==ids.size||bank.some(tile=>!ids.has(tile.id)))return null;
        const tiles=new Map(canonical.bank.map(tile=>[tile.id,tile]));
        next.puzzle={layout:next.puzzle.layout===2?2:1,bank:bank.map(tile=>tiles.get(tile.id)),selected:next.puzzle.selected};
      }
    }
    return next;
  }
  return {choices,snapshot,restore};
  }
  return {html,definitionText,promptHTML,keyboard,interval,editAnswer,keyboardKeys,practiceSession,sentenceDropPosition,conciseExplanation,bindPointerKeys};
});
