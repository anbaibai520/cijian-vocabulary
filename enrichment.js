/* 自动补全的纯数据部分；与输入防抖、网络和表单相互分离，便于测试与扩展。 */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.VocabEnrichment=api;})(globalThis,function(){
  const posNames={n:'名词',v:'动词',vt:'及物动词',vi:'不及物动词',a:'形容词',adj:'形容词',ad:'副词',adv:'副词',prep:'介词',pron:'代词',conj:'连词',interj:'感叹词',num:'数词',art:'冠词',aux:'助动词'};
  const exchanges={p:'过去式',d:'过去分词',i:'现在分词','3':'第三人称单数',r:'比较级',t:'最高级',s:'复数','0':'原形'};
  const lemmaIndexes=new WeakMap();
  const irregular={am:'be',is:'be',are:'be',was:'be',were:'be',been:'be',being:'be',went:'go',gone:'go',did:'do',done:'do',does:'do',had:'have',has:'have',men:'man',women:'woman',children:'child',feet:'foot',teeth:'tooth',mice:'mouse',geese:'goose'};
  function lemma(word,data={}){
    let name=String(word).trim().toLowerCase().replace(/’/g,"'");
    const seen=new Set();
    while(!seen.has(name)){
      seen.add(name);
      const raw=Object.hasOwn(data,name)?data[name]:null;
      const base=String(raw?.[4]||'').split('/').find(part=>part.startsWith('0:'))?.slice(2).split(',')[0]?.trim()||irregular[name];
      if(base&&base!==name){name=base;continue;}
      if(raw)return name;
      if(!lemmaIndexes.has(data)){
        const index=new Map();
        for(const [head,row] of Object.entries(data)){
          for(const item of String(row?.[4]||'').split('/')){
            const [kind,forms]=item.split(':');
            if(!['p','d','i','3','r','t','s'].includes(kind)||!forms)continue;
            for(const form of forms.split(',')){
              const key=form.trim().toLowerCase();if(!key||key===head)continue;
              if(!index.has(key))index.set(key,head);else if(index.get(key)!==head)index.set(key,null);
            }
          }
        }
        lemmaIndexes.set(data,index);
      }
      const inferred=lemmaIndexes.get(data).get(name);
      if(!inferred||inferred===name)return name;
      name=inferred;
    }
    return name;
  }
  function localLookup(word,data){
    const input=String(word).trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g,' ');
    // 输入前几个字母时不遍历整本词典，只为可能的屈折形式查原词。
    const name=Object.hasOwn(data,input)?input:irregular[input]||(/(?:s|ed|ing|er|est|en)$/.test(input)?lemma(input,data):input);
    if(!Object.hasOwn(data,name))return null;
    const row=data[name];if(!Array.isArray(row))return null;
    const [meaning,phonetic,definition,pos,exchange]=row;
    const detected=[...String(meaning).matchAll(/(?:^|\n)([a-z]+)\./g)].map(x=>x[1]);
    const types=pos?pos.split('/').map(x=>x.split(':')[0]):detected;
    return {meaning:String(meaning).replace(/\n/g,'；').slice(0,500),phonetic,definition,pos:[...new Set(types)].map(t=>posNames[t]||t).join(' / '),family:String(exchange).split('/').map(item=>{const [type,form]=item.split(':');return exchanges[type]&&form?exchanges[type]+'：'+form:'';}).filter(Boolean).join('\n'),references:row[5]==='cijian'?[{label:'词间日常词汇',url:'',license:'自编'}]:[{label:'ECDICT 本地词库',url:'https://github.com/skywind3000/ECDICT',license:'MIT'}]};
  }
  // 只填空字段：既不覆盖用户笔记，也不以联网返回的第一义项替换本地已有义项。
  function fillEmpty(values,candidate){const changes={};for(const [field,value] of Object.entries(candidate)){if(field==='references')continue;if(typeof value==='string'&&value&&!values[field])changes[field]=value;}return changes;}
  return {localLookup,fillEmpty,lemma};
});
