/* 移动平台适配：桌面仍可打开同一份网页。原生能力只通过受控 AndroidHost 接口暴露。 */
(() => {
  // 仅输入控件获得焦点时根据可视区域判断键盘，不把普通滚动/工具栏收缩当成键盘。
  let fullHeight=window.visualViewport?.height||innerHeight;
  const updateKeyboard=()=>{const height=window.visualViewport?.height||innerHeight;fullHeight=Math.max(fullHeight,height);const editing=/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName||'');document.body.classList.toggle('keyboard-open',editing&&fullHeight-height>120);};
  window.visualViewport?.addEventListener('resize',updateKeyboard);
  document.addEventListener('focusin',updateKeyboard);document.addEventListener('focusout',()=>requestAnimationFrame(updateKeyboard));
  const native=window.AndroidHost;
  if(native){
    document.documentElement.classList.add('android-app');
    const button=document.createElement('button');button.type='button';button.className='button';button.textContent='手机设置与更新';button.onclick=()=>native.settings();
    document.querySelector('.top-actions').prepend(button);
    // app.js 已完成首次 render 才发送 ready，更新失败检测据此决定是否回滚。
    if(window.VocabAppReady===true)native.ready();
  }
})();
/* 统一交互层：选择器保留原select作为表单数据源，菜单只改变其值并发送change。 */
(() => {
  const H=window.AndroidHost, el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  function modal(title){const d=el('dialog','app-modal'),head=el('div','dialog-head'),h=el('h2','',title),close=el('button','icon-button','×'),pageX=scrollX,pageY=scrollY;close.type='button';close.setAttribute('aria-label','关闭');close.onclick=()=>d.close();head.append(h,close);d.append(head);document.body.append(d);const previous=document.activeElement;d.addEventListener('close',()=>{d.remove();if(previous?.isConnected)previous.focus({preventScroll:true});requestAnimationFrame(()=>scrollTo({left:pageX,top:pageY,behavior:'auto'}));});d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();}});return d;}
  const button=(text,fn,primary=false)=>{const b=el('button','button'+(primary?' primary':''),text);b.type='button';b.onclick=fn;return b;};
  function message(data){const d=modal(data.title||'词间'),p=el('p','modal-message',data.message||''),actions=el('div','dialog-footer');d.dataset.nativeId=data.id;let result=0;d.append(p);for(const [id,label] of Object.entries(data.buttons||{}))actions.append(button(label,()=>{result=Number(id);d.close();},id==='-1'));d.append(actions);d.addEventListener('close',()=>H?.dialogResult?.(data.id,result));d.showModal();return d;}
  function settings(){
    let s={version:'浏览器版',webVersion:'本地',autoCheck:false,reminder:false,reminderHour:20,reminderMinute:0,url:''};try{if(H?.settingsState)s=JSON.parse(H.settingsState());}catch{}
    const d=modal('设置与更新'),tabs=el('div','settings-tabs'),body=el('div','settings-body');d.classList.add('settings-modal');d.append(tabs,body);let active='更新';
    const run=(action,value='')=>{if(!H?.settingsAction){message({title:'手机专属功能',message:'请在Android版中使用此功能。',buttons:{'-1':'知道了'}});return;}H.settingsAction(action,value);};
    function render(){try{if(H?.settingsState)s=JSON.parse(H.settingsState());}catch{}body.replaceChildren();tabs.dataset.activeIndex=String(['更新','提醒','隐私与恢复'].indexOf(active));for(const b of tabs.children){b.setAttribute('aria-selected',String(b.textContent===active));}
      if(active==='更新'){
        body.append(el('p','settings-version','词间 '+s.version),el('p','hint','资源版本 '+s.webVersion));
        body.append(button('检查更新',()=>run('check'),true),button('继续安装已下载版本',()=>run('install')),button('导入更新包',()=>run('import')));
        const auto=button(s.autoCheck?'启动时检查更新 · 已开启':'启动时检查更新 · 已关闭',()=>{s.autoCheck=!s.autoCheck;run('auto',String(s.autoCheck));render();});body.append(auto);
        const details=el('details'),summary=el('summary','','更新来源'),label=el('label','','HTTPS 更新地址'),input=el('input');input.value=s.url;input.type='url';input.setAttribute('aria-label','HTTPS 更新地址');label.append(input);details.append(summary,label,button('保存地址',()=>{try{const u=input.value.trim();if(u){const parsed=new URL(u);if(parsed.protocol!=='https:'||parsed.username||parsed.password)throw Error();}run('url',u);s.url=u;}catch{message({title:'地址格式不正确',message:'请输入不含用户名密码的HTTPS地址，或留空关闭联网更新。',buttons:{'-1':'知道了'}});}}));body.append(details);
      }else if(active==='提醒'){
        const time=String(s.reminderHour??20).padStart(2,'0')+':'+String(s.reminderMinute??0).padStart(2,'0'),help=el('p','modal-message','到设定时间仍有未完成练习时，词间会发送通知栏提醒；完成当天计划后不再打扰。系统省电设置可能让通知延后。'),label=el('label','','每日提醒时间'),input=el('input');input.type='time';input.value=time;input.setAttribute('aria-label','每日提醒时间');label.append(input);
        const save=button('保存提醒时间',()=>{if(!/^([01]\\d|2[0-3]):[0-5]\\d$/.test(input.value)){message({title:'时间格式不正确',message:'请选择有效的每日提醒时间。',buttons:{'-1':'知道了'}});return;}s.reminderHour=Number(input.value.slice(0,2));s.reminderMinute=Number(input.value.slice(3));run('reminder-time',input.value);});
        const tonight=button('一键设为今晚 20:00',()=>{input.value='20:00';s.reminderHour=20;s.reminderMinute=0;run('reminder-time','20:00');});
        const toggle=button(s.reminder?'关闭通知栏提醒':'开启通知栏提醒',()=>{const turningOn=!s.reminder;s.reminder=turningOn;run('reminder',turningOn?'on':'off');render();},!s.reminder);body.append(help,label,save,tonight,toggle);
      }
      else {body.append(el('p','modal-message','词库和学习记录保存在本机。文件导入导出只访问你选择的文件，不申请全盘存储权限。\n网络用于词典与更新；通知仅用于你开启的提醒。\n更新包会校验签名，安装前会保留学习数据快照。'),button('恢复内置界面资源',()=>run('restore')));}
    }
    tabs.setAttribute('role','tablist');for(const name of ['更新','提醒','隐私与恢复']){const b=button(name,()=>{if(active===name)return;active=name;render();body.scrollTop=0;});b.setAttribute('role','tab');tabs.append(b);}render();d.showModal();const refresh=()=>{if(d.open)render();};window.addEventListener('focus',refresh);window.addEventListener('cijian-settings',refresh);d.addEventListener('close',()=>{window.removeEventListener('focus',refresh);window.removeEventListener('cijian-settings',refresh);});
  }
  // 原生所有回调都进入纯文本弹窗；从不将下载清单的文字当作HTML。
  // 取消后忽略已排队的进度，避免刚关闭的弹窗被迟到的回调重新打开。
  const closedProgress=new Set();
  window.CijianUI={settings,message,notice(text){document.querySelector('.native-notice')?.remove();const n=el('div','native-notice',text);n.setAttribute('role','status');window.dispatchEvent(new Event('cijian-settings'));([ ...document.querySelectorAll('dialog[open]')].at(-1)||document.body).append(n);setTimeout(()=>n.remove(),4000);},progress(data){let d=document.querySelector(`[data-progress-id="${data.id}"]`);if(data.done){closedProgress.add(data.id);if(d){d.dataset.finished='true';d.close();}return;}if(closedProgress.has(data.id))return;if(!d){d=modal('下载应用更新');d.dataset.progressId=data.id;const p=el('progress');p.max=100;p.setAttribute('aria-label','下载进度');d.append(p,el('p','hint','正在下载并校验…'));d.addEventListener('close',()=>{closedProgress.add(data.id);if(!d.dataset.finished)H?.cancelDownload?.();});d.showModal();}d.querySelector('progress').value=data.value;}};
  const settingsButton=document.querySelector('.top-actions button');if(H&&settingsButton?.textContent==='手机设置与更新')settingsButton.onclick=settings;else if(!H)document.querySelector('.top-actions').prepend(button('应用设置',settings));
  function enhance(select){if(select.dataset.customSelect)return;const title=select.getAttribute('aria-label')||select.closest('label')?.firstChild?.textContent?.trim()||'选择选项';select.dataset.customSelect='true';select.classList.add('native-select-source');select.tabIndex=-1;select.setAttribute('aria-hidden','true');const trigger=button('',()=>{
      const d=modal(title),list=el('div','choice-list');list.setAttribute('role','listbox');
      for(const opt of select.options){const b=button(opt.textContent,()=>{const pageX=scrollX,pageY=scrollY;select.value=opt.value;sync();d.close();select.dispatchEvent(new Event('change',{bubbles:true}));requestAnimationFrame(()=>scrollTo({left:pageX,top:pageY,behavior:'auto'}));});b.disabled=opt.disabled;b.setAttribute('role','option');b.setAttribute('aria-selected',String(opt.selected));list.append(b);}d.append(list);d.showModal();list.querySelector('[aria-selected="true"]')?.focus({preventScroll:true});
    });trigger.classList.add('select-trigger');trigger.setAttribute('aria-haspopup','dialog');const sync=()=>{trigger.textContent=(select.selectedOptions[0]?.textContent||'请选择')+' ⌄';trigger.disabled=select.disabled;trigger.setAttribute('aria-label',title+'：'+(select.selectedOptions[0]?.textContent||''));};select.after(trigger);sync();select.addEventListener('change',sync);}
  const observer=new MutationObserver(()=>{document.querySelectorAll('select:not([data-custom-select])').forEach(enhance);if(!document.querySelector('.spelling-keyboard'))document.body.classList.remove('has-app-keyboard');});observer.observe(document.body,{childList:true,subtree:true});document.querySelectorAll('select').forEach(enhance);
})();

// 触屏操作不残留焦点框，Tab导航恢复可见焦点。
document.addEventListener('pointerdown',()=>document.documentElement.dataset.inputMode='pointer',{passive:true});
document.addEventListener('keydown',e=>{if(e.key==='Tab')document.documentElement.dataset.inputMode='keyboard';});
