// 仅在管理员自己的终端运行。不要将终端输出重定向至仓库或粘贴到公开日志。
import {randomBytes,createHash} from 'node:crypto';
const [, , label,raw='10']=process.argv;
if(!/^[a-zA-Z0-9_-]{1,32}$/.test(label||'')||!/^\d{1,3}$/.test(raw)||Number(raw)>500){
  console.error('用法：node cloud/seat.mjs pilot01 10 （匿名编号，每日上限 0–500）');
  process.exit(1);
}
const code='cj_'+randomBytes(32).toString('hex');
const id=createHash('sha256').update(code).digest('hex');
console.log('先在 D1 控制台执行以下语句，执行成功后才可分发。');
console.log("INSERT INTO seats(id,label,daily_calls) VALUES('"+id+"','"+label+"',"+Number(raw)+");");
console.log('以下试用码只显示一次，请私下交给该用户。');
console.log(code);
