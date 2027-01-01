/* 项目自编的示例题。题干和答案显式存储，避免规则猜词性和近义词导致错误。
 * 此库是可替换的内容提供者；将来可导入已审核的更大题库。
 */
const demoPractice = {
  retain:{morphologyPrompt:'填入 retain 的名词形式：Regular review improves long-term ______.',morphologyAnswer:'retention',synonymPrompt:'选择 retain / remind：Please ______ me to review these words tomorrow.',synonymAnswer:'remind',transferPrompt:'填入表示“保留”的目标动词：The museum will ______ ownership of the painting.',transferAnswer:'retain'},
  significant:{morphologyPrompt:'填入 significant 的副词形式：Her listening skills improved ______.',morphologyAnswer:'significantly',synonymPrompt:'选择 significant / decisive：The final vote was ______; it settled the result once and for all.',synonymAnswer:'decisive',transferPrompt:'填入表示“显著的”的目标形容词：The experiment revealed a ______ difference between the two groups.',transferAnswer:'significant'},
  decision:{morphologyPrompt:'填入 decision 的动词形式：We need to ______ which train to take.',morphologyAnswer:'decide',synonymPrompt:'选择 make / do，完成固定搭配：You need to ______ a decision.',synonymAnswer:'make',transferPrompt:'填入表示“决定”的目标名词：The committee postponed its final ______ until Friday.',transferAnswer:'decision'},
  adapt:{morphologyPrompt:'填入 adapt 的形容词形式，意为“适应力强的”：We need an ______ approach that works in changing conditions.',morphologyAnswer:'adaptable',synonymPrompt:'选择 adapt / adopt：The team will ______ a new policy next week.',synonymAnswer:'adopt',transferPrompt:'填入表示“适应”的目标动词：It took me a month to ______ to the colder weather.',transferAnswer:'adapt'}
};

/* 同义词专项只读个人词库。只有在给定句子里可以直接互换的词才组成一对。
 * 旧的“近义词辨析”另走 contrast 路径，不从自由笔记猜测任何同义关系。
 */
(function(root){
  const pairs=[
    ['retain','keep','保留','Please ___ your receipt.','print lose sign','retain 更正式，keep 更口语。'],
    ['significant','important','重要的','Their discovery was ___.','recent minor sudden','这里指影响大，significant 也可表示程度显著。'],
    ['adapt','adjust','适应','We need time to ___ to change.','listen return refer','后接 to，表示适应新情况。'],
    ['decision','choice','选择','It was a difficult ___ to make.','mistake noise promise','decision 侧重作决定，choice 侧重在选项中取舍。'],
    ['begin','start','开始','The show will ___ at eight.','finish stop move','表示活动开始，两者都自然。'],
    ['purchase','buy','购买','Where can I ___ a ticket?','sell find print','purchase 常见于正式场合。'],
    ['assist','help','帮助','Can you ___ me with this task?','watch leave teach','assist 更正式，都可以接人再接 with。'],
    ['select','choose','选择','Please ___ one of these colors.','mix copy describe','select 常指从列出的选项中挑选。'],
    ['permit','allow','允许','They ___ visitors to take photos.','invite force remind','这里只是许可，没有要求访客去做。'],
    ['require','need','需要','These plants ___ plenty of water.','store lose collect','require 强调必要条件。'],
    ['obtain','get','获得','How can I ___ a copy?','translate sell lose','obtain 语气更正式。'],
    ['reduce','cut','减少','We must ___ costs.','predict increase compare','cut costs 是常见的降低成本的说法。'],
    ['increase','raise','提高','They plan to ___ prices.','lower announce compare','两者在这里都带宾语 prices。'],
    ['prevent','stop','阻止','How can we ___ this from happening?','protect save learn','两者都可用在 … something from happening 结构中。'],
    ['repair','fix','修理','Can you ___ my bike?','sell paint ride','fix 用于日常维修时更口语。'],
    ['reply','respond','回复','Please ___ to my email.','refer return listen','回复消息时都接 to。'],
    ['finish','complete','完成','I must ___ my homework tonight.','forget check start','complete 更强调任务全部完成。'],
    ['discover','find','发现','How did you ___ this place?','describe leave build','这里指第一次找到这个地方。'],
    ['decline','refuse','拒绝','She had to ___ the invitation.','accept send read','decline 通常比 refuse 委婉。'],
    ['delay','postpone','推迟','We had to ___ the meeting.','cancel hold attend','这里是晚点举行，取消则是 cancel。'],
    ['notice','spot','注意到','Did you ___ the mistake?','make repeat correct','spot 强调发现不容易看出的东西。'],
    ['protect','defend','保护','We must ___ our rights.','limit explain ignore','这里指维护权利。'],
    ['explain','clarify','解释清楚','Could you ___ this rule?','change forget follow','clarify 更强调消除疑惑。'],
    ['create','make','制作','We can ___ a short video.','watch delete upload','create 更强调创作过程。'],
    ['quick','fast','快的','She is a ___ runner.','tall patient slow','说跑步速度快时都适用。'],
    ['large','big','大的','They live in a ___ house.','quiet small modern','这里都是在描述房屋大小。'],
    ['tiny','small','小的','We saw a ___ bird.','loud wild blue','tiny 更强调特别小。'],
    ['difficult','hard','困难的','It was a ___ question.','short simple strange','hard 在这里指难回答。'],
    ['easy','simple','简单的','This is a very ___ task.','long new difficult','这里指不费力就能完成。'],
    ['silent','quiet','安静的','The room was completely ___.','empty bright crowded','silent 强调一点声音都没有。'],
    ['correct','right','正确的','Is this the ___ answer?','wrong first final','right 在这里表示正确。'],
    ['wrong','incorrect','错误的','That number is ___.','odd right high','incorrect 比 wrong 更正式。'],
    ['glad','happy','高兴的','I am ___ to see you.','afraid ready likely','表示见面时的喜悦。'],
    ['sad','unhappy','难过的','He felt ___ about the news.','curious excited certain','都能表达听到消息后的负面情绪。'],
    ['rapid','swift','迅速的','We saw a ___ recovery.','partial slow full','两者都形容恢复速度快。'],
    ['brief','short','简短的','We had a ___ conversation.','private long pleasant','这里指谈话持续时间短。'],
    ['ancient','old','古老的','They found an ___ temple.','empty unusual open','ancient 比 old 年代更久远。'],
    ['essential','necessary','必要的','Sleep is ___ for good health.','rare harmful optional','都表示不可缺少。'],
    ['common','frequent','常见的','Delays are ___ in winter.','rare expensive dangerous','这里指经常发生。'],
    ['beautiful','lovely','美丽的','What a ___ view!','narrow distant familiar','lovely 带有喜爱和赞赏的语气。'],
    ['calm','peaceful','平静的','The lake was ___ at dawn.','deep frozen crowded','都描述湖面的宁静。'],
    ['wealthy','rich','富有的','She came from a ___ family.','close poor large','这里指家庭经济富裕。'],
    ['smart','clever','聪明的','That was a ___ idea.','popular terrible strange','形容想法巧妙。'],
    ['safe','secure','安全的','I feel ___ here.','tired lonely lost','都能表达有安全感。'],
    ['nearly','almost','几乎','The work is ___ done.','never already always','还差一点就完成了。'],
    ['quickly','rapidly','迅速地','The city grew ___.','slowly steadily slightly','这里修饰增长的速度。'],
    ['usually','normally','通常','I ___ walk to work.','never rarely sometimes','都表示一般情况下的习惯。'],
    ['immediately','instantly','立即','She replied ___.','politely later briefly','这里强调没有耽搁。']
  ].map(([word,answer,meaning,sentence,wrong,note],i)=>({
    word,answer,meaning,sentence,wrong:wrong.split(' '),note,
    pos:i>=44?'adverb':i>=24||i===1?'adjective':i===3?'noun':'verb'
  }));
  function shuffle(values,random){
    const rows=[...values];
    for(let i=rows.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[rows[i],rows[j]]=[rows[j],rows[i]];}
    return rows;
  }
  function groups(C,words,generated=[]){
    const owned=new Set(words.map(w=>C.key(w.word))),seen=new Set();
    const sets={inside:[],extra:[],examples:[],contrast:[]};
    function classify(pair,source){
      let {word,answer}=pair;
      if(!owned.has(C.key(word))&&owned.has(C.key(answer)))[word,answer]=[answer,word];
      const id=[C.key(word),C.key(answer)].sort().join('|');
      if(seen.has(id))return;
      seen.add(id);
      const kind=!owned.has(C.key(word))?'examples':owned.has(C.key(answer))?'inside':'extra';
      sets[kind].push({...pair,id,source,word,answer,kind,options:[answer,...pair.wrong]});
    }
    for(const row of generated)if(owned.has(C.key(row.word)))classify(row,'DeepSeek');
    for(const row of pairs)classify(row,'自编');
    for(const w of words){
      if(!w.synonymPrompt||!w.synonymAnswer)continue;
      // 只有题干明确给出两个不同的词且只有一个能匹配答案，才转成点选。
      const match=w.synonymPrompt.match(/^\s*(?:选择|请选择|选出|choose)?\s*([a-z'-]+)\s*[/／]\s*([a-z'-]+)(?=[\s，,：:])/i);
      const options=match?[match[1],match[2]]:[];
      const usable=options.filter(item=>C.matchesAnswer(item,w.synonymAnswer)).length===1;
      sets.contrast.push({id:w.id,kind:'contrast',word:w.word,answer:w.synonymAnswer,
        sentence:w.synonymPrompt,options:usable?options:[],meaning:w.meaning,pos:w.pos,source:'个人词库'});
    }
    return sets;
  }
  // 断点只记本轮题目的标识和选项顺序。恢复时按当前词库重建，不能用旧答案判新题。
  function makeRound(rows,random=Math.random){
    const queue=shuffle(rows,random).slice(0,10).map(row=>({...row,options:shuffle(row.options,random)}));
    if(!queue.length)return null;
    return {special:queue[0].kind,queue,index:0,wrongIds:[],answer:'',revealed:false};
  }
  function snapshot(round){
    if(round.index>=round.queue.length)return null;
    const {index,wrongIds,answer,revealed}=round;
    const tasks=round.queue.map(({id,sentence,word,answer,options})=>({id,sentence,word,answer,options}));
    return {index,wrongIds:[...wrongIds],answer,revealed,tasks,skipped:!!round.skipped,accepted:round.overrides?.synonym===true};
  }
  function restore(saved,rows){
    if(!saved||!Array.isArray(saved.tasks)||!saved.tasks.length||saved.tasks.length>10)return null;
    const {index,wrongIds,answer,revealed}=saved;
    if(!Number.isInteger(index)||index<0||index>=saved.tasks.length||typeof answer!=='string'||answer.length>4000||typeof revealed!=='boolean'||!Array.isArray(wrongIds))return null;
    const byId=new Map(rows.map(row=>[row.id,row])),queue=[],seen=new Set();
    for(const task of saved.tasks){
      const row=byId.get(task?.id);
      if(!row||seen.has(row.id)||row.word!==task.word||row.sentence!==task.sentence||row.answer!==task.answer||!Array.isArray(task.options)||task.options.length!==row.options.length||!row.options.every(value=>task.options.includes(value)))return null;
      seen.add(row.id);queue.push({...row,options:task.options});
    }
    if(new Set(wrongIds).size!==wrongIds.length||wrongIds.some(id=>!queue.slice(0,index).some(q=>q.id===id)))return null;
    return {special:queue[0].kind,queue,index,wrongIds,answer,revealed,skipped:!!saved.skipped,
      overrides:{synonym:!!(revealed&&!saved.skipped&&answer.trim()&&saved.accepted===true)}};
  }
  function advance(C,round){
    const item=round.queue[round.index];
    if(!item||!round.revealed)return;
    if(round.skipped||(!round.overrides?.synonym&&!C.matchesAnswer(round.answer,item.answer)))round.wrongIds.push(item.id);
    delete round.skipped;delete round.overrides;
    round.index++;round.answer='';round.revealed=false;round.cursor=0;round.spellUpper=false;round.symbols=false;
  }
  function readyGroups(C,words,sets){
    const passed=new Set(words.filter(w=>!w.draft&&C.meaningPasses(w)===2).map(w=>C.key(w.word)));
    const known=row=>passed.has(C.key(row.word));
    return {inside:sets.inside.filter(row=>known(row)&&passed.has(C.key(row.answer))),
      extra:sets.extra.filter(known),contrast:sets.contrast.filter(known)};
  }
  const api={groups,readyGroups,makeRound,snapshot,restore,advance};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else {root.VocabPracticeBank=demoPractice;root.VocabSynonymPractice=api;}
})(globalThis);
