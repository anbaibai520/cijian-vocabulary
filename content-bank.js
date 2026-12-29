/* 项目自编补充题库：16个常用/易混词，每词3道明确指定答案范围的题。
 * 这些是练习材料，不声称为专业词典；保留数据结构便于后续人工审校、扩库和替换。
 */
(function(root){
  const rows=[
    ['affect','影响','verb','affect (v.) → effect (n.，常见结果义)','affect performance','affect 常作动词“影响”；effect 常作名词“结果”，另有动词“实现”，需看词性。',['用 effect 的复数形式：The medicine can have side ______.','effects'],['选择 affect / effect：Lack of sleep can ______ your memory.','affect'],['填入目标动词 affect 的原形：The new rules may ______ small businesses.','affect']],
    ['effect','结果；影响','noun','effect (n.) → effective (adj.) → effectively (adv.)','have an effect on','effect 作名词强调结果；affect 常作动词表示影响。',['填入 effect 的形容词，意为有效的：This is an ______ treatment.','effective'],['选择 affect / effect：The change had a positive ______ on sales.','effect'],['填入目标名词 effect：The full ______ of the policy is still unknown.','effect']],
    ['efficient','高效的；少浪费的','adjective','efficiency (n.) → efficient (adj.) → efficiently (adv.)','an efficient method','efficient 强调省时省力；effective 强调达到预期效果。',['填入 efficient 的名词形式：The software improves work ______.','efficiency'],['选择 efficient / effective，强调少耗能：The new engine uses less fuel and is more energy-______.','efficient'],['填入目标形容词 efficient：We need a more ______ way to sort these files.','efficient']],
    ['effective','有效的；生效的','adjective','effectiveness (n.) → effective (adj.) → effectively (adv.)','be effective against','effective 强调有效果；efficient 强调投入少、效率高。',['填入 effective 的副词形式：The teams must communicate ______.','effectively'],['选择 effective / efficient，强调生效日期：The new law becomes ______ on Monday.','effective'],['填入目标形容词 effective：The vaccine is ______ against this disease.','effective']],
    ['economic','经济的；经济学的','adjective','economy (n.) → economic (adj.) → economically (adv.)','economic growth','economic 涉及经济；economical 强调节省钱、燃料或资源。',['填入 economic 的副词形式：The region is developing ______.','economically'],['选择 economic / economical：The report examines national ______ growth.','economic'],['填入目标形容词 economic：Tourism supports the island’s ______ development.','economic']],
    ['economical','节约的；经济实惠的','adjective','economical (adj.) → economically (adv.)','economical to run','economical 强调少花费；economic 强调经济领域。',['填入 economical 的副词形式：We need to use our limited resources ______.','economically'],['选择 economic / economical：This small car is ______ to run because it uses little fuel.','economical'],['填入目标形容词 economical：Buying a monthly ticket is more ______ for daily commuters.','economical']],
    ['imply','暗示；意味着','verb','imply (v.) → implication (n.)','imply that','说话者 imply 暗示；听者 infer 推断。',['填入 imply 的名词形式：One ______ of this result is that more tests are needed.','implication'],['选择 imply / infer：Did you mean to ______ that I was wrong?','imply'],['填入目标动词 imply 的原形：A high price does not necessarily ______ high quality.','imply']],
    ['infer','推断','verb','infer (v.) → inference (n.)','infer something from evidence','infer 是根据线索得出结论；imply 是表达暗含的意思。',['填入 infer 的名词形式：That is a reasonable ______ from the evidence.','inference'],['选择 imply / infer：What can we ______ from these figures?','infer'],['填入目标动词 infer 的原形：Readers can ______ her feelings from the letter.','infer']],
    ['rise','上升；升起','verb / noun','rise → rose → risen；rising','rise sharply','rise 通常不直接带宾语；raise 是使某物升高。',['填入 rise 的过去式：Prices ______ sharply last year.','rose'],['选择 rise / raise：The sun will ______ at six.','rise'],['填入目标动词 rise 的原形：Temperatures are expected to ______ tomorrow.','rise']],
    ['raise','举起；提高；养育','verb','raise → raised → raising','raise a question','raise 常带宾语；rise 表示主体自己上升。',['填入 raise 的过去式：She ______ her hand to ask a question.','raised'],['选择 rise / raise：We need to ______ enough money for the project.','raise'],['填入目标动词 raise 的原形：The company plans to ______ wages next month.','raise']],
    ['accept','接受','verb','accept (v.) → acceptance (n.) → acceptable (adj.)','accept an invitation','accept 接受；except 除了，不能作为其一般同义替换。',['填入 accept 的形容词形式：This level of quality is not ______.','acceptable'],['选择 accept / except：I am happy to ______ your invitation.','accept'],['填入目标动词 accept 的原形：The shop does not ______ cash.','accept']],
    ['except','除……之外','preposition / conjunction','except (prep.)；exception (n.，例外)','everyone except me','except 排除在外；besides 作介词常指除……之外还包括。',['填入 exception 的复数形式：There are two ______ to this rule.','exceptions'],['选择 accept / except：Everyone came ______ Jack.','except'],['填入目标介词 except：The office is open every day ______ Sunday.','except']],
    ['assure','向某人保证；使确信','verb','assure (v.) → assurance (n.)','assure someone that','assure 后常接人；ensure 后常接结果或that从句。',['填入 assure 的名词形式：We need an ______ that the work will be finished.','assurance'],['选择 assure / ensure：I can ______ you that the files are safe.','assure'],['填入目标动词 assure 的原形：Let me ______ you of our full support.','assure']],
    ['ensure','确保','verb','ensure → ensured → ensuring','ensure that','ensure 确保某结果；assure 常为向某人保证；insure 多涉及保险。',['填入 ensure 的过去式：The backup system ______ that no data was lost.','ensured'],['选择 assure / ensure：Check the address to ______ that the parcel reaches her.','ensure'],['填入目标动词 ensure 的原形：Regular checks help ______ the machine’s safety.','ensure']],
    ['sensible','明智的；合理的','adjective','sense (n.) → sensible (adj.) → sensibly (adv.)','a sensible decision','sensible 是明智的；sensitive 是敏感或体贴的。',['填入 sensible 的副词形式：She spent the money ______.','sensibly'],['选择 sensible / sensitive：Wearing a coat in this weather is a ______ choice.','sensible'],['填入目标形容词 sensible：It seems ______ to book the tickets early.','sensible']],
    ['sensitive','敏感的；体贴的','adjective','sensitivity (n.) → sensitive (adj.)','be sensitive to','sensitive 常指容易受影响、察觉细微变化；sensible 指判断合理。',['填入 sensitive 的名词形式：This test measures the skin’s ______ to light.','sensitivity'],['选择 sensible / sensitive：This equipment is very ______ to temperature changes.','sensitive'],['填入目标形容词 sensitive：Please be ______ to other people’s feelings.','sensitive']]
  ];
  const bank={};for(const [word,meaning,pos,family,collocations,synonyms,m,s,t] of rows)bank[word]={word,meaning,pos,family,collocations,synonyms,example:t[0].split('：').slice(1).join('：').replace('______',t[1]),morphologyPrompt:m[0],morphologyAnswer:m[1],synonymPrompt:s[0],synonymAnswer:s[1],transferPrompt:t[0],transferAnswer:t[1],references:[{label:'词间自编学习材料',url:'',license:'自编示例；按具体语境核对'}]};
  if(typeof module==='object'&&module.exports)module.exports=bank;else root.VocabContentBank=bank;
})(globalThis);

/* 独立同义词练习。仅挂载到网页，保留上述离线词库的 CommonJS 导出格式。
 * 本模块不接触个人词条的复习状态、日志和同步队列。每个目标词独立缓存，
 * 新增单词时只付费分析新增项，并用已有词作候选，避免重跑整本词库。 */
(function(root){
  if(!root)return;
  const PREFIX='cijian-synonym-ai-v1:', SIZE=8;
  // 已知的易混辨析题不能被模型当作同义词题重新收录。
  const contrastOnly=new Set(['adapt|adopt','accept|except','affect|effect','economic|economical',
    'effective|efficient','imply|infer','raise|rise','sensible|sensitive','remind|retain']);
  const posNames=new Map(Object.entries({
    名词:'noun',动词:'verb',形容词:'adjective',副词:'adverb',介词:'preposition',
    代词:'pronoun',连词:'conjunction',限定词:'determiner',感叹词:'interjection',数词:'numeral'
  }));
  function english(value){
    if(typeof value!=='string')return '';
    const word=value.toLowerCase().trim().replace(/’/g,"'").replace(/\s+/g,' ');
    return word.length<=48&&/^[a-z]+(?:['-][a-z]+)*(?: [a-z]+(?:['-][a-z]+)*){0,3}$/.test(word)&&!/^sk-[a-z]{12,}$/.test(word)?word:'';
  }
  function create(C,storage){
    const jobs=new Map(),unsaved=new Map();
    const pos=value=>[...new Set(C.posLabels(value).map(label=>posNames.get(label)).filter(Boolean))].slice(0,5).join('/');
    // 无论从个人词库、同步还是导入而来，仅收集三个学习字段，绝不序列化整条记录。
    function targetsOf(words){
      const seen=new Set(),rows=[];
      for(const row of words){
        const word=english(row?.word);
        if(!word||seen.has(word))continue;
        const meaning=C.conciseMeaning(row.meaning,3,28).split('；').filter(part=>/^[\u3400-\u9fff（）·]{1,24}$/u.test(part)).join('；');
        seen.add(word);rows.push({word,meaning,pos:pos(row.pos)});
      }
      return rows;
    }
    const cacheKey=row=>PREFIX+JSON.stringify([row.word,row.meaning,row.pos]);
    function validate(item,target){
      if(english(item?.word)!==target.word)return;
      // 只有模型明确标记无法配对，才缓存为无题。缺行、空数组和坏题仍可重试。
      if(item.skip===true)return !item.answer&&!item.sentence&&!item.wrong?.length?null:undefined;
      const word=target.word,answer=english(item.answer),wrong=Array.isArray(item.wrong)?item.wrong.map(english):[];
      if(!answer||contrastOnly.has([word,answer].sort().join('|'))||wrong.length!==3||wrong.includes('')||new Set([word,answer,...wrong]).size!==5)return;
      const part=pos(item.pos),meaning=typeof item.meaning==='string'?item.meaning.trim():'',note=typeof item.note==='string'?item.note.trim():'';
      if(!part||part.includes('/')||target.pos&&!target.pos.split('/').includes(part))return;
      if(!meaning||meaning.length>24||!note||note.length>80||![meaning,note].every(value=>/[\u3400-\u9fff]/.test(value)&&!/[<>\n\r]|https?:/i.test(value)))return;
      const sentence=typeof item.sentence==='string'?item.sentence.trim().replace(/\s+/g,' ').replace(/_{3,}/g,'___'):'';
      const count=sentence.split(' ').length;
      if(count<3||count>12||sentence.length>100||!/^[a-zA-Z ,.?!'’"_-]+$/.test(sentence)||!/[A-Za-z]/.test(sentence)||!/(?:^| )___[.?!,]?(?: |$)/.test(sentence)||sentence.replace('___','').includes('_'))return;
      const visible=' '+sentence.toLowerCase().replace(/’/g,"'").replace(/[.,?!" ]+/g,' ')+' ';
      if([word,answer].some(text=>visible.includes(' '+text+' ')))return;
      return {word,answer,meaning,pos:part,sentence,wrong,note};
    }
    function cached(row){
      try{
        const raw=storage.getItem(cacheKey(row));
        return raw?validate(JSON.parse(raw),row):undefined;
      }catch{return undefined;}
    }
    function read(words){
      const rows=targetsOf(words),members=new Set(rows.map(row=>row.word)),seen=new Set(),inside=[],outside=[];
      for(const target of rows){
        const item=cached(target);
        if(!item)continue;
        const pair=[item.word,item.answer].sort().join('|');
        if(seen.has(pair))continue;
        seen.add(pair);(members.has(item.answer)?inside:outside).push(item);
      }
      return inside.concat(outside);
    }
    // 用汉译及其双字片段查找跨批候选，优先同义项和相同词性。
    // 建索引时限制常用片段的候选数，避免大词库逐词两两比对。
    function clues(row){
      const parts=row.meaning.split('；').filter(Boolean),keys=new Set(parts);
      for(const part of parts)for(let i=1;i<part.length;i++)keys.add(part.slice(i-1,i+1));
      return keys;
    }
    function plan(words){
      const rows=targetsOf(words),pending=[],index=new Map(),reverse=new Map(),batches=[];
      let skipped=0;
      for(const row of rows){
        const item=cached(row);
        if(item===undefined)pending.push(row);else if(item===null)skipped++;
        if(item)reverse.set(item.answer,row);
        for(const key of clues(row)){
          if(!index.has(key))index.set(key,[]);
          const matches=index.get(key);if(matches.length<32)matches.push(row);
        }
      }
      for(let start=0;start<pending.length;start+=SIZE){
        const targets=pending.slice(start,start+SIZE),seen=new Set(targets.map(row=>row.word)),candidates=[],scores=new Map();
        for(const row of targets){
          if(reverse.has(row.word))scores.set(reverse.get(row.word),1000);
          for(const key of clues(row))for(const match of index.get(key)){
            if(seen.has(match.word))continue;
            const overlap=match.pos&&match.pos.split('/').some(p=>row.pos.split('/').includes(p));
            scores.set(match,(scores.get(match)||0)+(match.meaning===row.meaning?16:1)+(overlap?2:0));
          }
        }
        // 原生版本允许的 context 上限是 2,000 字符。先选高相关词，再补同库其他词。
        let free=2000-JSON.stringify({synonymMatch:true,targets,candidates:[]}).length;
        function add(row){
          if(seen.has(row.word))return;
          seen.add(row.word);
          const entry=[row.word,row.meaning,row.pos],size=JSON.stringify(entry).length+1;
          if(size<=free){candidates.push(entry);free-=size;}
        }
        for(const row of [...scores.keys()].sort((a,b)=>scores.get(b)-scores.get(a)))add(row);
        // 共享汉译很少时，用少量相邻词补充不同译法，控制长词库每批重复发送的字数。
        for(let i=0;i<Math.min(40,rows.length)&&free>=12&&candidates.length<24;i++)add(rows[(start+i)%rows.length]);
        batches.push({targets,candidates,length:targets.length});
      }
      return {batches,cached:rows.length-pending.length,total:rows.length,skipped};
    }
    // 写入失败时保留本进程已付费的有效响应。清出空间后点重试，仅重新落盘。
    function flush(){
      for(const [key,value] of unsaved){
        try{storage.setItem(key,value);unsaved.delete(key);}
        catch{throw new Error('同义词结果未保存，请清理存储空间后在本页重试。');}
      }
    }
    async function analyze(batch,editor){
      flush();
      const targets=targetsOf(batch.targets).filter(row=>cached(row)===undefined);
      if(!targets.length)return {processed:0,generated:0,skipped:0};
      if(targets.length>SIZE)throw new Error('同义词识别批次过大。');
      // 预先检查存储权限，避免明知无法保存仍产生 API 费用。
      try{storage.setItem(PREFIX+'probe','1');storage.removeItem?.(PREFIX+'probe');}
      catch{throw new Error('本机无法保存同义词识别结果，未发起请求。');}
      const candidates=targetsOf(batch.candidates.map(([word,meaning,pos])=>({word,meaning,pos}))).map(row=>[row.word,row.meaning,row.pos]);
      const context=JSON.stringify({synonymMatch:true,targets,candidates});
      const request=root.VocabContentKit.request(targets[0].word,'',context);
      const {result}=await editor.requestAI(request,true,true);
      const payload=typeof result==='string'?JSON.parse(result):result;
      const items=Array.isArray(payload)?payload:payload?.items;
      if(!Array.isArray(items)||items.length>SIZE)throw new Error('同义词识别结果格式异常，请重试。');
      let generated=0,skipped=0;
      for(const row of targets){
        const matches=items.filter(item=>english(item?.word)===row.word);
        if(matches.length!==1)continue;
        // 兼容空格占位符和全角下划线，不放宽对答案泄露或多空的检查。
        const raw=matches[0],item=validate({...raw,sentence:typeof raw.sentence==='string'?raw.sentence.replace(/＿{2,}|\[\s*_{2,}\s*\]|\[blank\]/gi,'___'):raw.sentence},row);
        if(item===undefined)continue;
        unsaved.set(cacheKey(row),JSON.stringify(item||{word:row.word,skip:true}));
        if(item)generated++;else skipped++;
      }
      flush();
      const invalid=targets.length-generated-skipped;
      if(invalid){
        const error=new Error('本批有 '+invalid+' 个词缺少有效结果，其他结果已保存。重试时仅处理缺失项。');
        // 部分格式错误不耽误后续批次。整批失败则停止，避免连续无效计费。
        if(generated+skipped)error.partial={processed:generated+skipped,generated,skipped,invalid};
        throw error;
      }
      return {processed:targets.length,generated,skipped};
    }
    function run(batch,editor){
      const key=JSON.stringify(batch.targets.map(cacheKey).sort());
      if(!jobs.has(key))jobs.set(key,analyze(batch,editor).finally(()=>jobs.delete(key)));
      return jobs.get(key);
    }
    return {plan,read,run};
  }
  root.VocabSynonymAI={create};
})(typeof window==='object'?window:null);
