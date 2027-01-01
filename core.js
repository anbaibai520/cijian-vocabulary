/*
 * 领域逻辑层：不访问 DOM、网络和 localStorage，便于替换界面与编写测试。
 * 浏览器通过 VocabCore 使用；Node 通过 module.exports 使用同一份逻辑。
 * 扩展点：替换 schedule() 可接 FSRS；normalizeWord() 是数据迁移的统一入口。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VocabCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = 1;
  const DAY = 86400000;
  const TYPES = { meaning: '词义回忆', spelling: '拼写产出', pos: '词性回忆', context: '例句词块排序', usage: '个人造句', morphology: '词性与变形', synonym: '近义词辨析', transfer: '新语境练习' };
  // exampleTranslation 是可选的例句汉译。旧词条没有它时仍可正常学习，并回退为词义提示。
  const FIELDS = ['word','meaning','phonetic','pos','definition','example','exampleTranslation','personal','family','collocations','synonyms','source','tags','morphologyPrompt','morphologyAnswer','synonymPrompt','synonymAnswer','transferPrompt','transferAnswer'];
  const QUESTION_FIELDS = {morphology:['morphologyPrompt','morphologyAnswer'],synonym:['synonymPrompt','synonymAnswer'],transfer:['transferPrompt','transferAnswer']};
  // 旧词条里的题目、日志和评分会保留。日程、掌握进度和提醒只看日常题型。
  const DAILY_TYPES=Object.freeze(['meaning','spelling','pos','context','morphology','transfer']);
  FIELDS.push('synonymExplanation','synonymExplanationKey');
  FIELDS.push('collection');
  // 每日计划只限制新词数量。到期复习不能因为当天已经做过若干题而被顺延。
  const DEFAULT_PLAN = Object.freeze({newPerDay:8});
  const LIMITS = { word:120, meaning:500, phonetic:200, pos:120, definition:2000, example:2000, exampleTranslation:2000, personal:2000, family:3000, collocations:3000, synonyms:4000, source:300, tags:300 };
  const key = text => String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  LIMITS.synonymExplanation=4000;LIMITS.synonymExplanationKey=8500;
  LIMITS.collection=100;
  /**
   * 学习界面使用短汉译，完整词典原文仍保存在 meaning 中供详情和编辑查看。
   * 优先保留前三个通用核心义，跳过“计/医/化”等专业附注；若只有专业义则回退使用。
   */
  function conciseMeaning(value,maxItems=3,maxChars=42){
    const raw=String(value||'').trim();if(!raw)return '';
    const cleanPart=part=>String(part).replace(/^\s*(?:n|v|vt|vi|adj|adjective|adv|adverb|prep|pron|conj|num|art|aux|a|r|s)\.?(?:\s+|(?=[\u4e00-\u9fff]))/i,'').replace(/^\s*(?:名词|动词|及物动词|不及物动词|形容词|副词|介词|代词|连词|数词|冠词|助动词)\s*[：:]?\s*/,'').replace(/^[,，、;；:\s]+|[,，、;；:\s]+$/g,'').replace(/\s+/g,' ').trim();
    const sections=raw.replace(/\\r?\\n/g,'；').replace(/\r?\n/g,'；').split(/[；;]/).map(section=>section.trim()).filter(Boolean);
    const general=[],special=[];
    for(const section of sections){const target=/^\s*\[[^\]]+\]/.test(section)?special:general;const withoutLabel=section.replace(/^\s*\[[^\]]+\]\s*/,'');for(const item of withoutLabel.split(/[,，、]/)){const cleaned=cleanPart(item);if(cleaned&&!target.some(value=>key(value)===key(cleaned)))target.push(cleaned);}}
    const candidates=general.length?general:special.length?special:[cleanPart(raw)];let result=candidates.slice(0,Math.max(1,maxItems)).join('；');
    if(result.length>maxChars){const fitting=[];for(const item of candidates){const next=[...fitting,item].join('；');if(next.length>maxChars)break;fitting.push(item);if(fitting.length>=maxItems)break;}result=fitting.length?fitting.join('；'):result.slice(0,Math.max(1,maxChars-1)).replace(/[；，、\s]+$/,'')+'…';}
    return result||raw;
  }
  // 各词典的音标有的带 /…/，有的只给 IPA 字符。界面统一显示为词典常用的
  // /…/ 形式；不改写原始数据，以免破坏带英美音标签或用户自行输入的内容。
  function formatPhonetic(value) {
    const phonetic=String(value||'').trim();
    if(!phonetic)return '';
    if(/^[/［\[]/.test(phonetic)||/[/］\]]$/.test(phonetic))return phonetic;
    return `/${phonetic}/`;
  }
  const uid = () => globalThis.crypto?.randomUUID?.() || `w-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  function safeTime(value, fallback) { return Number.isFinite(value) && value >= 0 ? value : fallback; }
  function normalizeWord(input, now = Date.now()) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('词条格式不正确。');
    const out = {};
    for (const field of FIELDS) {
      if (input[field] != null && typeof input[field] !== 'string') throw new Error(`${field} 必须是文本。`);
      out[field] = String(input[field] || '').trim();
      if (out[field].length > (LIMITS[field] || 2000)) throw new Error(`${field} 内容过长。`);
    }
    if (!out.word) throw new Error('缺少英文单词。');
    out.id = typeof input.id === 'string' && input.id.length < 150 ? input.id : uid();
    out.createdAt = safeTime(input.createdAt, now);
    out.updatedAt = safeTime(input.updatedAt, now);
    const attempted=Object.entries(input.review||{}).some(([type,r])=>Number(r?.attempts)>0&&(input.introducedAt!==null||DAILY_TYPES.includes(type)));
    // introducedAt 为空表示尚未进入学习计划；旧版本已有答题记录的词自动视为已学习。
    out.introducedAt = Number.isFinite(input.introducedAt) && input.introducedAt>=0 ? input.introducedAt : attempted ? out.createdAt : null;
    // 草稿没有释义，不加入学习队列；导入后可在词库中补全。
    out.draft = !out.meaning;
    out.review = {};
    for (const type of Object.keys(TYPES)) {
      const r = input.review?.[type] || {};
      out.review[type] = { stage: Math.min(6, Math.max(0, Number.isInteger(r.stage) ? r.stage : 0)), due: safeTime(r.due, out.createdAt), attempts: Math.max(0, Number.isInteger(r.attempts) ? r.attempts : 0), successes: Math.max(0, Number.isInteger(r.successes) ? r.successes : 0) };
    }
    const saved=input.review?.meaning?.passes,options=input.review?.meaning?.options;
    if(Array.isArray(options))out.review.meaning.options=options.filter(v=>typeof v==='string'&&v.length<=120).slice(0,4);
    out.review.meaning.passes=[0,1,2].includes(saved)?saved:meaningPasses(out);
    if([0,1,2].includes(input.review?.pos?.passes))out.review.pos.passes=input.review.pos.passes;
    // 仅保留可序列化的来源说明；不渲染第三方 HTML。
    out.references = Array.isArray(input.references) ? input.references.slice(0, 20).filter(x => x && typeof x.label === 'string').map(x => ({label:x.label.slice(0,500), url:String(x.url || '').slice(0,2000), license:String(x.license || '').slice(0,500)})) : [];
    restoreRules(out,input.answerRules);
    return out;
  }
  /** 基础启发式调度，并非经过个体校准的记忆概率。每种能力独立安排时间。 */
  function schedule(previous, rating, now = Date.now()) {
    if (!['again','hard','good','easy'].includes(rating)) throw new Error('未知评分。');
    const r = previous || {stage:0,attempts:0,successes:0};
    const stage = rating === 'again' ? 0 : rating === 'hard' ? Math.max(0,r.stage-1) : Math.min(6,r.stage+1);
    const interval = rating === 'again' ? 30*60000 : rating === 'hard' ? DAY : [1,3,7,14,30,60][stage-1 < 0 ? 0 : stage-1]*DAY*(rating==='easy'?1.5:1);
    return {stage, due:now+interval, attempts:r.attempts+1, successes:r.successes+(rating==='again'?0:1)};
  }
  // 老词有进阶练习记录时沿用原进度。新词一旦过关，不因后续某一项答错而重新上锁。
  function rawMeaning(word){
    const r=word.review.meaning;
    if([0,1,2].includes(r.passes))return r.passes;
    if(r.stage>=2||DAILY_TYPES.some(t=>t!=='meaning'&&word.review[t]?.attempts>0))return 2;
    return r.stage>0&&r.successes>0?1:0;
  }
  // 旧版只保存共同进度。已有独立进度时，达标的能力不需要陪另一项重考。
  function posPasses(word){return posLabels(word.pos).length?(word.review.pos.passes??rawMeaning(word)):2;}
  function meaningPasses(word){return Math.min(rawMeaning(word),posPasses(word));}
  function unlockedTypes(word){
    return word.draft?[]:rawMeaning(word)<2?['meaning']:posPasses(word)<2?['pos']:availableTypes(word);
  }
  function scheduleFor(word,type,rating,now=Date.now()){
    const previous=word.review[type],next=schedule(previous,rating,now);
    if(type!=='meaning'&&type!=='pos')return next;
    const passes=type==='pos'?posPasses(word):rawMeaning(word);
    if(passes===2)return {...next,passes};
    // 忘记或模糊都不算独立通过。提前重复提交同一轮不能跳过等待。
    if(passes===1&&now<previous.due)return previous;
    next.passes=['good','easy'].includes(rating)?passes+1:0;
    if(next.passes<2){next.due=now+30*60000;next.stage=0;}
    return next;
  }
  // 新词阶段的两张题卡共用一次解锁判定，过关后仍按各自日程复习。
  function needsPosStep(word,type){
    return type==='meaning'&&rawMeaning(word)<2&&posPasses(word)<2;
  }
  // 个人纠错只对具体词条、题型、原题和原参考答案生效。保留原答案用于展示、复核和撤销。
  const ruleTypes=['spelling','transfer','morphology','synonym','meaning','pos','context'];
  function ruleScope(w,type){
    if(!ruleTypes.includes(type))return '';
    const q=questionFor(w,type);
    return q.answer?JSON.stringify([w.word,w.meaning,w.pos,q.prompt,q.answer,type==='spelling'?w.definition:'']):'';
  }
  function ruleKey(type,answer){
    const value=key(answer);
    return type==='pos'?value.split('|').map(key).sort().join('|'):value;
  }
  function baseAnswer(w,type,answer){
    const q=questionFor(w,type);
    if(q.answer==null)return null;
    if(type==='context')return matchesSentence(answer,q.answer);
    if(type==='pos')return matchesAllAnswers(answer,q.answers);
    return matchesAnswer(answer,q.answer);
  }
  function acceptedByUser(w,type,answer){
    const record=w.answerRules?.[type];
    return !!record&&record.scope===ruleScope(w,type)&&record.answers.some(a=>ruleKey(type,a)===ruleKey(type,answer));
  }
  function validAlternative(w,type,answer){
    if(!ruleScope(w,type)||typeof answer!=='string'||!key(answer)||answer.length>500||baseAnswer(w,type,answer))return false;
    if(type==='pos'){
      const parts=answer.split('|').map(key);
      if(parts.length!==questionFor(w,type).answers.length||parts.some(a=>!a)||new Set(parts).size!==parts.length)return false;
    }
    return true;
  }
  function restoreRules(w,saved){
    if(!saved||typeof saved!=='object')return;
    const rules={};
    for(const type of ruleTypes){
      const row=saved[type];
      if(!Array.isArray(row?.answers)||row.scope!==ruleScope(w,type))continue;
      const answers=[];
      for(const value of row.answers.slice(0,12)){
        if(validAlternative(w,type,value)&&!answers.some(a=>ruleKey(type,a)===ruleKey(type,value)))answers.push(value.trim());
      }
      if(answers.length)rules[type]={scope:row.scope,answers};
    }
    if(Object.keys(rules).length)w.answerRules=rules;
  }
  function withAlternative(w,type,answer,add,now=Date.now()){
    if(!validAlternative(w,type,answer))throw Error('题目已变化或答案无效，请重新核对。');
    const rules={...w.answerRules},scope=ruleScope(w,type);
    const answers=(rules[type]?.scope===scope?rules[type].answers:[]).filter(a=>ruleKey(type,a)!==ruleKey(type,answer));
    if(add){
      if(answers.length>=12)throw Error('这道题已有 12 个替代答案，请先移除不需要的答案。');
      answers.push(answer.trim());
    }
    if(answers.length)rules[type]={scope,answers};else delete rules[type];
    const next={...w,updatedAt:now};
    if(Object.keys(rules).length)next.answerRules=rules;else delete next.answerRules;
    return next;
  }
  // 展示、评分、日志和两步解锁使用同一判定。跳过永远不能算作有效作答。
  function grade(w,type,answer,session={}){
    if(session.skipped)return false;
    const original=baseAnswer(w,type,answer);
    if(original!==false||!key(answer))return original;
    return acceptedByUser(w,type,answer)||session.overrides?.[type]===true||
      (session.accepted===true&&['spelling','transfer','synonym','morphology'].includes(type));
  }
  function recallResult(word,meaningAnswer,posAnswer,session={}){
    const meaning=grade(word,'meaning',meaningAnswer,session);
    const pos=grade(word,'pos',posAnswer,session);
    return {meaning,pos,passed:meaning&&pos};
  }
  function maskExample(word) {
    if (!word.example || !word.word) return null;
    const escaped = word.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 英文词边界避免把 retain 匹配为 retained；变形题未来使用显式答案字段扩展。
    const rx = new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, 'gi');
    return rx.test(word.example) ? word.example.replace(rx, '______') : null;
  }
  function availableTypes(word) {
    if(word.draft)return [];
    return DAILY_TYPES.filter(type=>{
      if(type==='pos')return Boolean(word.pos);
      if(type==='context')return Boolean(word.example.trim());
      return !QUESTION_FIELDS[type]||QUESTION_FIELDS[type].every(field=>word[field]);
    });
  }
  /** 显式标准答案避免通过后缀或同义词列表猜答案。竖线分隔可接受的多个答案。 */
  // 词典来源常把词性保存为英文缩写（adjective / adj.）。词性选择题统一使用中文，
  // 避免“题目答案是 adjective、按钮却显示形容词”而造成误判。
  // 一个词可同时拥有多个词性（如 verb / noun）。保留词典中出现的顺序，
  // 让词性题能区分“选中其中一个”与“把所有词性都找全”。
  function posLabels(value){
    const raw=String(value||'').trim(),normalized=key(raw);
    if(!raw)return [];
    const patterns=[
      ['形容词',/(^|\W)(adj|adjective)\.?(?:$|\W)|形容词/g],
      ['副词',/(^|\W)(adv|adverb)\.?(?:$|\W)|副词/g],
      ['动词',/(^|\W)(v|verb|vt|vi)\.?(?:$|\W)|动词/g],
      ['名词',/(^|\W)(n|noun)\.?(?:$|\W)|名词/g],
      ['介词',/(^|\W)(prep|preposition)\.?(?:$|\W)|介词/g],
      ['代词',/(^|\W)(pron|pronoun)\.?(?:$|\W)|代词/g],
      ['数词',/(^|\W)(num|numeral|number)\.?(?:$|\W)|数词/g],
      ['冠词',/(^|\W)(art|article)\.?(?:$|\W)|冠词/g],
      ['助动词',/(^|\W)(aux|auxiliary)\.?(?:$|\W)|助动词/g],
      ['连词',/(^|\W)(conj|conjunction)\.?(?:$|\W)|连词/g],
      ['限定词',/(^|\W)(det|determiner)\.?(?:$|\W)|限定词/g],
      ['感叹词',/(^|\W)(int|interjection)\.?(?:$|\W)|感叹词/g]
    ];
    const found=patterns.map(([label,pattern],priority)=>{
      // 助动词不是“助动词”和“动词”两次命中。另有明示的及物动词等仍正常计入。
      const source=label==='动词'?normalized.replace(/助动词|\baux(?:iliary)?\.?\s+verbs?\b/g,m=>' '.repeat(m.length)):normalized;
      pattern.lastIndex=0;const match=pattern.exec(source);return match?{label,index:match.index,priority}:null;
    }).filter(Boolean).sort((a,b)=>a.index-b.index||a.priority-b.priority);
    return found.length?[...new Set(found.map(item=>item.label))]:[raw];
  }
  // 单词性调用继续返回文本，兼容旧数据、筛选与既有扩展。
  function posLabel(value){return posLabels(value)[0]||'';}
  function questionFor(w,type) {
    // 词义和词性由界面提供四个明确选项，因此可客观判定，不在题面泄露答案。
    if(type==='pos'){const answers=posLabels(w.pos);return {prompt:w.word,answer:answers.join('|'),answers,multiple:answers.length>1};}
    if(type==='context')return {prompt:'用词块还原例句',answer:w.example,mode:'tiles'};
    if(QUESTION_FIELDS[type]) {const [p,a]=QUESTION_FIELDS[type];return {prompt:w[p],answer:w[a]};}
    return {prompt:type==='meaning'?w.word:type==='spelling'?conciseMeaning(w.meaning):type==='context'?maskExample(w):`用「${w.word}」写一句与你有关的新句子`,answer:type==='meaning'?conciseMeaning(w.meaning):type==='usage'?null:w.word};
  }
  // 只收录明确等价的拼写。不能全局替换 s/z 或忽略词尾，否则会放过真实拼写错误。
  const spellingVariants=new Map();
  for(const pair of ['analyse analyze','analysed analyzed','analysing analyzing','analyser analyzer',
    'organise organize','organised organized','organisation organization','recognise recognize','realise realize',
    'optimise optimize','customise customize','apologise apologize','summarise summarize','emphasise emphasize',
    'colour color','favourite favorite','behaviour behavior','centre center','theatre theater',
    'neighbour neighbor','honour honor','labour labor','travelling traveling','travelled traveled','grey gray',
    'catalogue catalog','dialogue dialog','defence defense','offence offense','judgement judgment','cancelled canceled']){
    const [a,b]=pair.split(' ');spellingVariants.set(a,b);spellingVariants.set(b,a);
  }
  function matchesAnswer(answer,expected){
    const typed=key(answer);
    return !!typed&&expected.split('|').some(value=>key(value)===typed||spellingVariants.get(key(value))===typed);
  }
  // 多选词性必须完整且不多选：只选中其中一项不能算正确。
  function matchesAllAnswers(answer, expected) {
    const selected=Array.isArray(answer)?answer:String(answer||'').split('|');
    const required=Array.isArray(expected)?expected:String(expected||'').split('|');
    const normalize=items=>new Set(items.map(key).filter(Boolean));
    const got=normalize(selected),need=normalize(required);
    return got.size===need.size&&[...need].every(value=>got.has(value));
  }
  /** 词块使用独立ID：重复的a/the仍是两个可分别选择和撤回的词块。长句分组，避免数百个按钮。 */
  function sentenceTiles(sentence,random=Math.random,legacy=false){
    const words=String(sentence||'').trim().split(/\s+/).filter(Boolean);
    // 长句控制在 10 至 14 块。按相对位置切分，优先在标点后断开，不丢原句中的词。
    // 旧轮次仍按原规则重建 ID，防止升级后已排的词块变成别的内容。
    const tiles=[];
    const count=words.length<=14?words.length:Math.min(14,Math.max(10,Math.round(words.length/2)));
    const oldSize=Math.max(1,Math.ceil(words.length/18));
    for(let i=0;i<words.length;){
      const remaining=count-tiles.length;
      let end=legacy?Math.min(words.length,i+oldSize):i+Math.round((words.length-i)/remaining);
      if(!legacy&&remaining>1&&end-i>1){
        if(/[,;:.!?]$/.test(words[end-2]))end--;
        else if(words.length-end>=remaining&&/[,;:.!?]$/.test(words[end]))end++;
      }
      tiles.push({id:tiles.length,text:words.slice(i,end).join(' ')});i=end;
    }
    const bank=[...tiles];for(let i=bank.length-1;i>0;i--){const j=Math.floor(Math.min(.999999,Math.max(0,random()))*(i+1));[bank[i],bank[j]]=[bank[j],bank[i]];}
    // 随机数碰巧保持原顺序时，确保不是直接把答案按顺序展示。
    if(bank.map(x=>x.text).join(' ')===tiles.map(x=>x.text).join(' ')){const different=bank.findIndex(x=>x.text!==bank[0]?.text);if(different>0)[bank[0],bank[different]]=[bank[different],bank[0]];}
    return {layout:legacy?1:2,bank,selected:[]};
  }
  function selectedSentence(puzzle){const byId=new Map(puzzle.bank.map(x=>[x.id,x.text]));return puzzle.selected.map(id=>byId.get(id)||'').join(' ');}
  // 整句中的竖线是标点，不解释为多答案分隔符；只忽略大小写和连续空白。
  function matchesSentence(answer,expected){return key(answer)===key(expected);}
  function queue(words, now=Date.now(), limit=Infinity) {
    // 每个词每种能力最多一题。本轮只选到期项，答错三十分钟后进入下一轮。
    const list=[];
    for (const w of words) for (const type of unlockedTypes(w)) if(w.review[type].due<=now) list.push({id:w.id,type,due:w.review[type].due});
    // 先按单词分桶，再逐轮从每个桶取一道题。旧算法只避开“连续同词”，
    // 在 24 题上限内会反复消耗前几个词，导致一批 8 个新词只练到 6 个。
    // 轮转后会先覆盖本批每个词，再进入第二种能力，同时仍按最早到期排序。
    list.sort((a,b)=>a.due-b.due);
    // 首次出现顺序就是最早到期顺序，避免大词库逐题扫描前面所有词。
    const groups=new Map();
    for(const task of list){if(!groups.has(task.id))groups.set(task.id,{tasks:[]});groups.get(task.id).tasks.push(task);}
    const buckets=[...groups.values()];
    const result=[];
    while(result.length<limit&&buckets.some(bucket=>bucket.tasks.length)){
      for(const bucket of buckets){if(result.length>=limit)break;if(bucket.tasks.length)result.push(bucket.tasks.shift());}
    }
    return result;
  }
  // 短轮只挑选本次练习，不改到期日。每个词取最早到期的一项。
  // 当天尚未练的词优先，练过的词先选间隔最久的，避免连续几轮重复同一组。
  function shortReview(tasks,logs=[],now=Date.now(),resume=false,count=10){
    const last=new Map(),first=new Map();
    for(const log of logs)if(log&&sameDay(log.time,now)&&log.time<=now)
      last.set(log.wordId,Math.max(last.get(log.wordId)??0,log.time));
    for(const task of tasks)if(!first.has(task.id))first.set(task.id,task);
    const rows=[...first.values()];
    // 正在作答的题必须留在原位，选择、已输入内容和词性第二步都与它绑定。
    const head=resume&&rows.length?[rows.shift()]:[];
    rows.sort((a,b)=>(last.get(a.id)??-1)-(last.get(b.id)??-1)||a.due-b.due);
    const size=Number.isSafeInteger(count)&&count>0?count:10;
    return head.concat(rows.slice(0,size-head.length));
  }
  function normalizePlan(input={}){
    const number=(value,fallback,min,max)=>Number.isInteger(Number(value))?Math.min(max,Math.max(min,Number(value))):fallback;
    const plan={newPerDay:number(input.newPerDay,DEFAULT_PLAN.newPerDay,0,50)};
    if(Number.isFinite(input.reviewCompletedAt)&&input.reviewCompletedAt>0)plan.reviewCompletedAt=input.reviewCompletedAt;
    return plan;
  }
  const sameDay=(a,b)=>new Date(a).toDateString()===new Date(b).toDateString();
  function statusOf(word,now=Date.now()){
    if(word.draft)return {key:'draft',label:'草稿',tone:'muted'};
    const rows=availableTypes(word).map(type=>word.review[type]),attempts=rows.reduce((n,r)=>n+r.attempts,0);
    if(!Number.isFinite(word.introducedAt)&&attempts===0)return {key:'waiting',label:'待安排',tone:'waiting'};
    if(attempts&&meaningPasses(word)<2){
      const ability=unlockedTypes(word)[0],due=word.review[ability].due<=now;
      return {key:due?'due':'learning',label:(due?'待复习':ability==='pos'?'词性':'词义')+' '+meaningPasses(word)+'/2',tone:due?'due':'learning'};
    }
    if(attempts&&unlockedTypes(word).some(type=>word.review[type].due<=now))return {key:'due',label:'待复习',tone:'due'};
    if(attempts===0)return {key:'new',label:sameDay(word.introducedAt,now)?'今日新词':'未开始',tone:'new'};
    // “已掌握”还需要语境、迁移或变形能力。个人专项不参与日程判定。
    // 没有例句/专项题的词会停留在“巩固中”，提示用户先补充可用语境。
    const productiveTypes=availableTypes(word).filter(type=>['context','transfer','morphology'].includes(type));
    const productiveReady=productiveTypes.some(type=>word.review[type].attempts>0&&word.review[type].stage>=3);
    if(rows.length&&productiveReady&&rows.every(r=>r.attempts>0&&r.stage>=5))return {key:'mastered',label:'已掌握',tone:'mastered'};
    if(rows.every(r=>r.attempts>0&&r.stage>=3))return {key:'reviewing',label:'巩固中',tone:'reviewing'};
    return {key:'learning',label:'学习中',tone:'learning'};
  }
  function progressOf(word){
    const rows=availableTypes(word).map(type=>word.review[type]),attempted=rows.filter(r=>r.attempts>0).length;
    return {attempted,total:rows.length,percent:rows.length?Math.round(attempted/rows.length*100):0};
  }
  function posGroups(word){
    if(!key(word.pos))return ['unknown'];
    const groups=new Map([['动词','verb'],['名词','noun'],['形容词','adjective'],['副词','adverb']]);
    return [...new Set(posLabels(word.pos).map(label=>groups.get(label)||'other'))];
  }
  function posGroup(word){return posGroups(word)[0];}
  /** 到期复习全部返回；新词由界面在复习完成后按每日剩余额度主动开启。 */
  function studyPlan(words,logs=[],now=Date.now(),inputPlan={},type='all'){
    const plan=normalizePlan(inputPlan),ready=words.filter(w=>!w.draft),doneToday=logs.filter(log=>sameDay(log.time,now)).length;
    // 每个词只按首次真实练习计入新词额度。手动调整状态不会伪造日志，也不会
    // 把一个旧词重新算作今天的新词；旧备份没有日志时仍兼容 introducedAt。
    const firstPractice=new Map();
    for(const log of logs)if(log&&Number.isFinite(log.time)&&(!firstPractice.has(log.wordId)||log.time<firstPractice.get(log.wordId)))firstPractice.set(log.wordId,log.time);
    const introducedToday=ready.filter(w=>{
      const logged=firstPractice.get(w.id),introduced=Number.isFinite(w.introducedAt)?w.introducedAt:null;
      const first=Number.isFinite(logged)&&introduced!==null?Math.min(logged,introduced):Number.isFinite(logged)?logged:introduced;
      return Number.isFinite(first)&&sameDay(first,now);
    });
    const remainingNew=Math.max(0,plan.newPerDay-introducedToday.length);
    const eligible=ready.filter(w=>Number.isFinite(w.introducedAt));
    const allTasks=queue(eligible,now),tasks=type==='all'?allTasks:allTasks.filter(task=>task.type===type);
    const unintroduced=ready.filter(w=>!Number.isFinite(w.introducedAt)).length;
    const canStartNew=unintroduced>0&&remainingNew>0&&(!allTasks.length||sameDay(plan.reviewCompletedAt,now));
    return {plan,tasks,admittedIds:[],doneToday,dueTotal:tasks.length,backlog:0,waitingWords:unintroduced,newToday:introducedToday.length,remainingNew,canStartNew};
  }
  /** RFC 4180 风格解析：支持带引号的逗号、双引号和多行例句。 */
  function parseDelimited(text, delimiter=',') {
    const rows=[]; let row=[],cell='',quoted=false;
    text=String(text).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    for(let i=0;i<text.length;i++) {
      const c=text[i];
      if(c==='"') { if(quoted && text[i+1]==='"'){cell+='"';i++;} else if(!cell || quoted)quoted=!quoted; else cell+=c; }
      else if(c===delimiter && !quoted){row.push(cell);cell='';}
      else if(c==='\n' && !quoted){row.push(cell);rows.push(row);row=[];cell='';}
      else cell+=c;
    }
    if(quoted)throw new Error('CSV 引号未闭合。');
    if(cell || row.length){row.push(cell);rows.push(row);}
    return rows.filter(r=>r.some(c=>c.trim()));
  }
  function parseImport(text) {
    if(text.length>2000000)throw new Error('一次最多导入 2 MB 文本。');
    const delimiter=text.split(/\r?\n/)[0].includes('\t')?'\t':',';
    const rows=parseDelimited(text,delimiter);
    if(rows.length>5001)throw new Error('一次最多导入 5000 个词条。');
    const header=rows[0]?.map(key)||[];
    const hasHeader=header.includes('word');
    // 常见 ECDICT 表头 translation 兼容为中文义，不要求用户手动改列名。
    return (hasHeader?rows.slice(1):rows).map(row=>{const obj=hasHeader?Object.fromEntries(header.map((h,i)=>[h,row[i]||''])):{word:row[0],meaning:row[1]||''};if(!obj.meaning&&obj.translation)obj.meaning=obj.translation.replace(/\\n/g,'；');return normalizeWord(obj);});
  }
  function validateBackup(data) {
    if(!data || data.version!==VERSION || !Array.isArray(data.words) || !Array.isArray(data.logs))throw new Error('不支持的备份格式或版本。');
    if(data.words.length>20000 || data.logs.length>100000)throw new Error('备份数量超出本版限制。');
    const words=data.words.map(x=>normalizeWord(x));
    if(new Set(words.map(w=>w.id)).size!==words.length || new Set(words.map(w=>key(w.word))).size!==words.length)throw new Error('备份包含重复 ID 或重复单词。');
    const ids=new Set(words.map(w=>w.id));
    const logs=data.logs.filter(x=>x && ids.has(x.wordId) && TYPES[x.type] && ['again','hard','good','easy'].includes(x.rating) && Number.isFinite(x.time)).map(x=>({wordId:x.wordId,type:x.type,rating:x.rating,time:x.time,elapsed:Math.max(0,Number(x.elapsed)||0),answer:String(x.answer||'').slice(0,4000),usedHint:Boolean(x.usedHint),...(typeof x.correct==='boolean'?{correct:x.correct}:{})}));
    return {version:VERSION,words,logs,plan:normalizePlan(data.plan)};
  }
  // 稀疏快照仍使用 v1 字段，保留所有非默认值、完整日志和个人资料。
  function compactState(state){
    const words=state.words.map(w=>{
      const word={};
      for(const [key,value] of Object.entries(w)){
        if(key!=='review'&&value!==''&&!(Array.isArray(value)&&!value.length))word[key]=value;
      }
      const review={};
      for(const [type,row] of Object.entries(w.review||{})){
        const fields={};
        for(const [name,val] of Object.entries(row)){
          if(name==='due'&&val===w.createdAt)continue;
          if(['attempts','successes','stage'].includes(name)&&val===0)continue;
          fields[name]=val;
        }
        if(Object.keys(fields).length)review[type]=fields;
      }
      word.review=review;return word;
    });
    return {...state,words};
  }
  function mergeWords(existing,incoming) {
    const seen=new Set(existing.map(w=>key(w.word))); let skipped=0;
    const words=[...existing];
    for(const w of incoming){if(seen.has(key(w.word))){skipped++;continue;}seen.add(key(w.word));words.push({...w,id:uid()});}
    return {words,skipped,added:words.length-existing.length};
  }
  return {ruleScope,baseAnswer,acceptedByUser,validAlternative,withAlternative,grade,compactState,VERSION,DAY,TYPES,DAILY_TYPES,FIELDS,QUESTION_FIELDS,DEFAULT_PLAN,key,uid,formatPhonetic,conciseMeaning,normalizeWord,schedule,scheduleFor,rawMeaning,posPasses,meaningPasses,unlockedTypes,needsPosStep,recallResult,maskExample,questionFor,matchesAnswer,matchesAllAnswers,sentenceTiles,selectedSentence,matchesSentence,availableTypes,queue,shortReview,normalizePlan,statusOf,progressOf,posGroup,posGroups,posLabel,posLabels,studyPlan,parseDelimited,parseImport,validateBackup,mergeWords};
});
