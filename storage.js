/* Android以独立文件为保存依据；浏览器沿用localStorage。两端使用相同的校验和备份格式。
 * 所有方法同步返回：界面只有在可靠存储确认成功后才进入下一题或关闭编辑窗口。
 */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory;else root.VocabStorage=factory(root.VocabCore,{getItem:k=>root.localStorage.getItem(k),setItem:(k,v)=>root.localStorage.setItem(k,v)},root.AndroidHost);})(typeof globalThis!=='undefined'?globalThis:this,function(C,local,host){
  'use strict';
  const KEY='wordspace-v1',native=typeof host?.readLearningState==='function'&&typeof host?.saveLearningState==='function';
  let checkpoint=null,lastState=null;
  const validate=raw=>C.validateBackup(JSON.parse(raw));
  function decode(raw){const parsed=JSON.parse(raw),state=C.validateBackup(parsed);checkpoint=parsed._reviewSession||null;lastState=state;return state;}
  function response(method,...args){const result=JSON.parse(host[method](...args));if(result.error)throw new Error(result.error);return result;}
  function acknowledged(method,raw){if(response(method,raw).ok!==true)throw new Error('应用未确认保存成功，已暂停本次操作。');}
  function mirror(raw){try{local.setItem(KEY,raw);}catch{/* Android的原生保存已完成，网页副本失效不会使已保存记录丢失。 */}}
  function load(){
    if(native){
      const saved=response('readLearningState');
      if(saved.raw){const state=decode(saved.raw);mirror(saved.raw);return {state,recovered:false};}
      // 首次升级迁移时，网页原始数据必须完整校验后再原样落入原生文件。
      const raw=local.getItem(KEY);
      if(raw){const state=decode(raw);acknowledged('saveLearningState',raw);return {state,recovered:false};}
      lastState={version:C.VERSION,words:[],logs:[]};return {state:lastState,recovered:false};
    }
    const raw=local.getItem(KEY);lastState=raw?decode(raw):{version:C.VERSION,words:[],logs:[]};return {state:lastState,recovered:false};
  }
  function save(state){const raw=JSON.stringify(checkpoint?{...state,_reviewSession:checkpoint}:state);if(native){acknowledged('saveLearningState',raw);mirror(raw);}else local.setItem(KEY,raw);lastState=state;}
  function saveSession(next){
    if(!lastState)load();
    const previous=checkpoint;checkpoint=next;
    try{save(lastState);}catch(error){checkpoint=previous;throw error;}
  }
  function loadSession(){return checkpoint;}
  function raw(){if(native){const saved=response(typeof host.readOriginalLearningState==='function'?'readOriginalLearningState':'readLearningState');if(saved.raw)return saved.raw;}return local.getItem(KEY)||'';}
  function snapshots(){
    const rows=native&&typeof host.learningSnapshots==='function'?response('learningSnapshots').snapshots||[]:[];
    for(const [key,label] of [[KEY+'-before-restore','网页恢复前快照']]){try{const data=local.getItem(key);if(data){const state=validate(data);rows.push({id:key,label,raw:data,words:state.words.length,logs:state.logs.length});}}catch{/* 无效快照保留原文件，但不能当作可恢复的有效词库。 */}}
    return rows;
  }
  function restore(rawText){const state=validate(rawText),data=JSON.stringify(state);if(native){acknowledged('restoreLearningState',data);mirror(data);}else{const previous=local.getItem(KEY);if(previous)local.setItem(KEY+'-before-restore',previous);local.setItem(KEY,data);}checkpoint=null;lastState=state;return state;}
  return {load,save,saveSession,loadSession,raw,snapshots,restore,native};
});
