/* Android以独立文件为保存依据；浏览器沿用localStorage。两端使用相同的校验和备份格式。
 * 所有方法同步返回：界面只有在可靠存储确认成功后才进入下一题或关闭编辑窗口。
 */
// 当前页面固定绑定启动时的账户，切换身份后重载，迟到的写入仍归原账户。
// 旧版数据原位保留，首次启动绑定原会话，避免复制大词库时触发存储配额。
(function(root){
  if(typeof window==='undefined'||root.AndroidHost?.readLearningState)return;
  let storage;
  try{storage=root.localStorage;storage.getItem('cijian-local-owner-v2');}catch{return;}
  const sessionKey='wordspace-supabase-session-v1',baseKey='cijian-local-owner-v2';
  const owner=()=>{try{const auth=JSON.parse(storage.getItem(sessionKey));return auth?.access_token&&auth?.user?.id?'u:'+auth.user.id:'guest';}catch{return 'guest';}};
  const current=owner();
  let legacy=storage.getItem(baseKey);
  if(!legacy){
    legacy=current;
    try{storage.setItem(baseKey,legacy);}catch{
      // 空间不足时禁止换号和上传，原始数据仍可导出。
      root.VocabProfileBlocked=true;return;
    }
  }
  const key=(name,id=current)=>id===legacy?name:'cijian-profile:'+encodeURIComponent(id)+':'+name;
  const profile={
    current,key,guest:()=>storage.getItem(key('wordspace-v1','guest')),
    getItem:name=>storage.getItem(key(name)),
    setItem:(name,value)=>storage.setItem(key(name),value),
    removeItem:name=>storage.removeItem(key(name)),
    changed:()=>owner()!==current,
    restart(){try{sessionStorage.setItem('cijian-return-settings','1');}catch{}root.location.reload();}
  };
  root.VocabProfile=profile;
  const refresh=()=>{if(profile.changed())profile.restart();};
  root.addEventListener('storage',e=>{if(e.key===sessionKey||!e.key)refresh();});
  root.addEventListener('pageshow',refresh);
})(globalThis);
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory;else root.VocabStorage=factory(root.VocabCore,root.VocabProfile||{getItem:k=>root.localStorage.getItem(k),setItem:(k,v)=>root.localStorage.setItem(k,v)},root.AndroidHost);})(typeof globalThis!=='undefined'?globalThis:this,function(C,local,host){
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
  function save(state){
    const data=!native&&state.words.length>=300?C.compactState(state):state;
    const raw=JSON.stringify(checkpoint?{...data,_reviewSession:checkpoint}:data);if(native){acknowledged('saveLearningState',raw);mirror(raw);}else local.setItem(KEY,raw);lastState=state;}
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
