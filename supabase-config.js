/*
 * 词间公开的 Supabase 客户端配置。
 * anon / publishable key 本来就会下发到客户端，真正的数据隔离由 RLS 策略完成。
 * 创建项目后只填写这两个公开值；绝不要把 service_role 管理密钥放在这里。
 */
// 只填写公开的 Worker 地址。DeepSeek 密钥始终由 Worker 管理。
window.CijianWorkerUrl='https://cijian-api.cijian-vocabulary.workers.dev';
window.CijianSupabaseConfig=Object.freeze({
  url:'https://asobgamffdqworpfhuja.supabase.co',
  anonKey:'sb_publishable_xuLucLgKdIMzAfCZmResCw_b-s37j84'
});
