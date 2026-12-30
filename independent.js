// 网页与本机管理面板共用。固定后端，避免将会话发送到用户输入的地址。
(function(root){
  const base='https://cijian-api.cijian-vocabulary.workers.dev/v2';
  const legacy='https://asobgamffdqworpfhuja.supabase.co';
  const encode=new TextEncoder();
  const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
  const error=(message,status)=>new Response(JSON.stringify({message}),{status});
  async function derive(password,salt){
    const input=await crypto.subtle.importKey('raw',encode.encode(password),'PBKDF2',false,['deriveBits']);
    return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:encode.encode(salt),hash:'SHA-256',iterations:600000},input,256));
  }
  function client(fetcher,config){
    const call=(path,init={})=>fetcher(base+path,{...init,credentials:'omit',cache:'no-store',redirect:'error'});
    return async function send(path,init={},token=''){
      const signal=init.signal;
      const post=(route,obj)=>call(route,{method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(obj)});
      const signup=path==='/auth/v1/signup';
      if(signup||path==='/auth/v1/token?grant_type=password'){
        const {email,password}=JSON.parse(init.body),name=email.split('@')[0];
        const response=await post('/resolve',{name});
        if(!response.ok)return response;
        const {kind,salt}=await response.json();
        if(!/^[a-f0-9]{64}$/.test(salt)||!['new','active','legacy'].includes(kind))return error('账号服务暂不可用。',503);
        if(signup&&kind!=='new')return error('账号已存在，请使用原密码登录。',409);
        if(!signup&&kind==='new')return error('账号或密码不正确。',401);
        const key=await derive(password,salt);
        if(kind!=='legacy')return post(signup?'/register':'/login',{name,salt,key});
        // 仅旧用户首次迁移需要向原认证服务验证。原会话只在内存中使用，不发送给新服务。
        if(config.url!==legacy)return error('无法核对原账号服务地址。',503);
        const old=(route,body,access=config.anonKey)=>fetcher(legacy+route,{method:'POST',signal,redirect:'error',credentials:'omit',cache:'no-store',
          headers:{'Content-Type':'application/json',apikey:config.anonKey,Authorization:'Bearer '+access},body:JSON.stringify(body)});
        const login=await old('/auth/v1/token?grant_type=password',{email,password});
        if(!login.ok)return login;
        const {access_token}=await login.json();
        if(!access_token)return error('原账号验证失败。',401);
        try{
          const pass=await old('/rest/v1/rpc/cijian_move_start',{},access_token);
          if(!pass.ok)return error('原账号迁移未就绪，未修改原数据。',503);
          return await post('/move',{name,salt,key,ticket:await pass.json()});
        }finally{void old('/auth/v1/logout?scope=local',{},access_token).catch(()=>{})}
      }
      if(path==='/status')return call(path,{signal});
      if(!/^cj2_[a-f0-9]{64}$/.test(token))return error('同步服务已升级，请使用原账号重新登录。',401);
      const headers={Authorization:'Bearer '+token};
      let body=init.body;
      if(body)headers['Content-Type']='application/json';
      if(path==='/auth/v1/user'&&init.method==='PUT'){
        const salt=hex(crypto.getRandomValues(new Uint8Array(32)));
        body=JSON.stringify({salt,key:await derive(JSON.parse(body).password,salt)});
      }
      return call(path,{method:init.method||'GET',signal,headers,body});
    };
  }
  if(typeof module==='object'&&module.exports)module.exports=client;
  else root.CijianD1=client;
})(globalThis);
