/* DeepSeek 后端适配器。密钥仅存在 Node 进程/环境变量中，不返回浏览器、不写文件、不写日志。
 * 不接受任意上游地址，以免把密钥发送到错误主机；外部 HTTPS 部署需另外完成鉴权与限流。
 */
const Kit=require('./content-kit.js');
async function generate(input,{key='',model='deepseek-flash',fetcher=fetch,onUsage=null}={}){
  if(!key)throw new Error('尚未配置 DeepSeek API Key。');
  const request=Kit.request(input.word,input.meaning,input.context);
  const verify=input.verify===true;
  const explaining=verify&&(Kit.isExplanation(request)||Kit.isQuestionAudit(request));
  const response=await fetcher('https://api.deepseek.com/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},signal:AbortSignal.timeout(60000),body:JSON.stringify({model,messages:[{role:'system',content:verify?Kit.responseSystem(request):Kit.system},{role:'user',content:JSON.stringify(request)}],response_format:{type:'json_object'},thinking:{type:'disabled'},max_tokens:5000,stream:false})});
  if(!response.ok)throw new Error('DeepSeek 请求失败（HTTP '+response.status+'），请检查余额、密钥或稍后重试。');
  const raw=await response.text();if(raw.length>200000)throw new Error('生成响应过大。');const data=JSON.parse(raw),choice=data.choices?.[0];onUsage?.(data.usage);if(choice?.finish_reason!=='stop'||!choice?.message?.content?.trim())throw new Error('生成未完整结束或为空，请重试。');
  // 与安卓端一样把整批交给客户端逐个比对，单个词有误时不丢弃其他已生成的题目。
  if(verify&&Kit.isSynonymMatch(request)){
    const result=JSON.parse(choice.message.content);
    if(!Array.isArray(result?.items)||result.items.length>8)throw new Error('同义词识别结果格式异常。');
    return {result:{items:result.items},model};
  }
  const validated=(explaining?Kit.validateExplanation:verify?Kit.validateReview:Kit.validateAI)(choice.message.content,request.word);
  return {result:explaining?{word:request.word,...validated}:JSON.parse(choice.message.content),model};
}
module.exports={generate};
