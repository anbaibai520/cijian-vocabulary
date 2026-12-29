/*
 * 数据提供者适配层。界面只依赖 lookup(word) -> Promise<候选词条数组>。
 * 后续 ECDICT 可从本地索引查询；DeepSeek 必须经后端代理，禁止把密钥写在这里。
 * 接口结果只作为候选，不能直接改动词库或学习记录。
 */
window.VocabProviders = {
  datamuse: {
    async lookup(word) {
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
      try {
        const response=await fetch('https://api.datamuse.com/words?rel_syn='+encodeURIComponent(word.trim())+'&max=8',{signal:controller.signal});
        if(!response.ok)throw new Error('近义词服务暂不可用，可手动填写。');
        const data=await response.json();
        if(!Array.isArray(data))throw new Error('近义词返回格式异常。');
        return data.filter(x=>typeof x.word==='string').map(x=>x.word);
      }finally{clearTimeout(timer);}
    }
  },
  freeDictionary: {
    async lookup(word) {
      const controller = new AbortController();
      const timer = setTimeout(()=>controller.abort(),12000);
      try {
        const response = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/'+encodeURIComponent(word.trim()),{signal:controller.signal});
        if(!response.ok)throw new Error(response.status===404?'词典暂未收录此词，可手动完善。':'词典服务暂时不可用，请稍后重试。');
        const data = await response.json();
        if(!Array.isArray(data))throw new Error('词典返回格式不符合预期。');
        const candidates=[];
        for(const entry of data)for(const meaning of entry.meanings||[])for(const d of meaning.definitions||[]) {
          candidates.push({word:entry.word,phonetic:entry.phonetic||entry.phonetics?.find(p=>p.text)?.text||'',pos:meaning.partOfSpeech||'',definition:d.definition||'',example:d.example||'',synonyms:[...(d.synonyms||[]),...(meaning.synonyms||[])].slice(0,6).join(', '),references:[{label:'Free Dictionary API / 原始词条',url:entry.sourceUrls?.[0]||'https://dictionaryapi.dev/',license:entry.license?.name||'请查看原始词条许可'}]});
        }
        return candidates.slice(0,12);
      } finally {clearTimeout(timer);}
    }
  }
};
