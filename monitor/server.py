"""词间本机只读监控。Python 3.10+，无第三方依赖。"""
import concurrent.futures, csv, io, json, re, sqlite3, ssl, threading, time
import urllib.request as http
from urllib.error import HTTPError, URLError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from contextlib import contextmanager, closing

ROOT=Path(__file__).resolve().parent
DB=ROOT/'history.sqlite3'
HOST='127.0.0.1'
PORT=18761
BASE=f'http://{HOST}:{PORT}'
PUBLIC='https://anbaibai520.github.io/cijian-vocabulary/'
SERVICES=[
 ('web','学习网页版','GitHub Pages',PUBLIC),
 ('auth','账号服务','Supabase Auth','/auth/v1/health'),
 ('sync','学习进度同步','Supabase REST','/rest/v1/learning_states?select=user_id,revision,state,tombstones,updated_at&limit=0'),
 ('shared','共享词库','Supabase REST','/rest/v1/cijian_vocab_health?select=service,ready&service=eq.shared_vocabulary'),
 ('personal','个人生成词库','Supabase REST','/rest/v1/cijian_vocab_health?select=service,ready&service=eq.generated_vocab_private'),
 ('replica','共享库访问控制','Cloudflare Workers','/library'),
 ('worker','AI 服务与 D1','Cloudflare Workers','/health')]
class NoRedirect(http.HTTPRedirectHandler):
    def redirect_request(self,*args):return None

def config():
    # 只读取应用自带的公开项目配置，不运行其中的 JS，也不读取账号或本地词库。
    s=(ROOT.parent/'supabase-config.js').read_text(encoding='utf-8')
    def find(pattern):
        m=re.search(pattern,s)
        return m[1] if m else ''
    return (find(r"\burl:\s*'(https://[a-z0-9]+\.supabase\.co)'"),
            find(r"\banonKey:\s*'([^']+)'"),
            find(r"CijianWorkerUrl\s*=\s*'(https://[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev)'"))

def check_table(rows,expected):
    if not isinstance(rows,list) or len(rows)!=1 or not isinstance(rows[0],dict) or rows[0].get('service')!=expected:
        return False,'未找到目标词库表或监控响应异常'
    if rows[0].get('ready') is not True:
        return False,'读写授权或行级访问策略异常'
    return True,'词库表及权限检查通过'

def probe(item,settings):
    key,_,_,path=item
    url,anon,worker=settings
    headers={'User-Agent':'Cijian-Local-Monitor/1.0','Cache-Control':'no-cache'}
    if key in ('worker','replica'):
        if not worker:return ('pending',None,None,'尚未配置 Worker 地址')
        target=worker+path
    elif key=='web':target=path
    else:
        if not url or not anon:return ('pending',None,None,'缺少公开项目配置')
        target=url+path
        headers.update({'apikey':anon,'Authorization':'Bearer '+anon})
    t=time.monotonic()
    status=None
    try:
        req=http.Request(target,headers=headers)
        with http.build_opener(NoRedirect).open(req,timeout=12) as res:
            status=res.status
            data=res.read(131072)
            if key=='web':
                ok='词间' in data.decode('utf-8','ignore') and b'app.js' in data
                detail='首页内容校验通过' if ok else '返回的内容不是词间首页'
            elif key=='replica':
                ok=False
                detail='共享库未按预期拒绝匿名请求'
            elif key=='worker':
                obj=json.loads(data)
                ok=obj.get('ready') is True
                detail=('平台 AI 已启用' if obj.get('aiEnabled') else '数据库就绪，平台 AI 已关闭') if ok else 'D1 尚未就绪'
            elif key in ('shared','personal'):
                expected='shared_vocabulary' if key=='shared' else 'generated_vocab_private'
                ok,detail=check_table(json.loads(data),expected)
            elif key=='auth':
                obj=json.loads(data)
                ok=isinstance(obj,dict) and bool(obj.get('version') or obj.get('name'))
                detail='认证服务有响应' if ok else '服务响应格式异常'
            else:
                ok=json.loads(data)==[]
                detail='同步字段检查通过，未读取用户记录' if ok else '接口响应格式异常'
    except HTTPError as exc:
        status=exc.code
        try:
            err=json.loads(exc.read(4096))
            if key=='replica' and status==401 and err.get('error')=='需要共享库只读凭证':
                return ('ok',status,round((time.monotonic()-t)*1000),'无凭证访问已拦截，未读取词条')
            code=err.get('code')
        except Exception:code=''
        ok=False
        detail={'PGRST205':'接口缓存找不到表','42703':'数据表缺少所需字段','42501':'当前访问身份没有权限'}.get(code,{401:'认证未通过',403:'拒绝访问',404:'地址未找到',429:'请求过于频繁',503:'服务暂不可用'}.get(status,'服务返回异常'))
        if code in ('PGRST205','42703','42501'):detail=code+' · '+detail
        if key=='sync' and status in (401,403) and code=='42501':
            return ('locked',status,round((time.monotonic()-t)*1000),'仅登录后可查，未验证读写')
    except (URLError,TimeoutError,OSError) as exc:
        reason=getattr(exc,'reason',exc)
        ok=False
        detail='连接超时' if isinstance(reason,TimeoutError) else '证书校验失败' if isinstance(reason,ssl.SSLError) else '本机网络或目标服务不可达'
    except Exception:
        ok,detail=False,'无法解析服务响应'
    return ('ok' if ok else 'error',status,round((time.monotonic()-t)*1000),detail)

@contextmanager
def db():
    # sqlite3 的事务上下文只负责提交或回滚，连接也须及时释放。
    with closing(sqlite3.connect(DB,timeout=10)) as conn:
        conn.row_factory=sqlite3.Row
        with conn:
            yield conn
def init():
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS samples(ts INTEGER,id TEXT,state TEXT,code INTEGER,ms INTEGER,detail TEXT,PRIMARY KEY(ts,id));
        CREATE TABLE IF NOT EXISTS settings(period INTEGER);
        INSERT INTO settings SELECT 300 WHERE NOT EXISTS(SELECT 1 FROM settings);
        """)
lock=threading.Lock()
wake=threading.Event()
running=False
last=0
interval=300
def collect():
    global running,last
    committed=None
    try:
        settings=config()
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            results=list(pool.map(lambda s:probe(s,settings),SERVICES))
        now=int(time.time())
        with db() as c:
            c.executemany('INSERT OR REPLACE INTO samples VALUES (?,?,?,?,?,?)',[(now,s[0],*row) for s,row in zip(SERVICES,results)])
            c.execute('DELETE FROM samples WHERE ts<?',(now-7*86400,))
        committed=now
    finally:
        with lock:
            if committed is not None:last=committed
            running=False
        wake.set()

def check():
    global running
    with lock:
        if running or time.time()-last<8:return False
        running=True
    threading.Thread(target=collect,daemon=True).start()
    return True

def timer():
    while True:
        wake.wait(2)
        wake.clear()
        if interval and not running and time.time()-last>=interval:check()

def rows(after=0,until=None):
    # 只发送提交成功的批次，利用 (ts,id) 主键跳过浏览器已经收到的历史。
    start=max(int(time.time())-7*86400,after+1)
    with db() as c:
        return [dict(r) for r in c.execute('SELECT * FROM samples WHERE ts BETWEEN ? AND ? ORDER BY ts,id',
                (start,until if until is not None else 2**63-1))]
def snapshot(since=None,incremental=False):
    with lock:
        data=dict(busy=running,last=last,period=interval,now=int(time.time()),services=SERVICES)
    if incremental and since is not None and 0<since<=data['last']:
        if since<data['last']:data['append']=rows(since,data['last'])
    elif since!=data['last'] or incremental:
        data['rows']=rows(until=data['last'])
    return data

class LocalServer(ThreadingHTTPServer):
    allow_reuse_address=False

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def send(self,data,kind='application/json',code=200):
        if isinstance(data,dict):data=json.dumps(data,ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type',kind+'; charset=utf-8')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',f"default-src 'self'; connect-src 'self' {config()[0]} https://cijian-api.cijian-vocabulary.workers.dev; form-action 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'")
        if kind=='text/csv':self.send_header('Content-Disposition','attachment; filename=cijian-status.csv')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        try:self.wfile.write(data)
        except OSError:pass
    def valid(self):
        return self.headers.get('Host')==f'{HOST}:{PORT}' and self.headers.get('Origin',BASE)==BASE
    def do_GET(self):
        if not self.valid():return self.send({},code=403)
        req=re.fullmatch(r'/api/status(?:\?(since|after)=(\d{1,12}))?',self.path)
        if req:return self.send(snapshot(int(req[2]) if req[2] else None,req[1]=='after'))
        if self.path=='/api/public-project':
            url,anon,_=config()
            return self.send({'url':url,'anon':anon})
        if self.path=='/api/id':return self.send({'monitor':'cijian-v1'})
        if self.path=='/api/export':
            out=io.StringIO()
            writer=csv.writer(out)
            writer.writerow(['本机时间','服务','状态','HTTP','耗时毫秒','说明'])
            names={s[0]:s[1] for s in SERVICES}
            for r in rows():writer.writerow([time.strftime('%Y-%m-%d %H:%M:%S',time.localtime(r['ts'])),names[r['id']],r['state'],r['code'],r['ms'],r['detail']])
            return self.send(out.getvalue().encode('utf-8-sig'),'text/csv')
        assets={'/vocabulary.js':('vocabulary.js','text/javascript'),'/vocabulary.css':('vocabulary.css','text/css'),'/':('index.html','text/html'),'/monitor.css':('monitor.css','text/css'),'/monitor.js':('monitor.js','text/javascript'),'/mark.svg':('mark.svg','image/svg+xml')}
        if self.path not in assets:return self.send({},code=404)
        name,kind=assets[self.path]
        return self.send((ROOT/name).read_bytes(),kind)
    def do_POST(self):
        global interval
        if not self.valid() or self.headers.get('Origin')!=BASE or self.headers.get('X-Monitor')!='1':
            return self.send({},code=403)
        if self.path=='/api/check':return self.send({'started':check()})
        if self.path=='/api/stop':
            self.send({'stopped':True})
            threading.Thread(target=self.server.shutdown,daemon=True).start()
            return
        if self.path in ['/api/period/'+str(n) for n in (0,60,300,900)]:
            interval=int(self.path.rsplit('/',1)[1])
            with db() as c:c.execute('UPDATE settings SET period=?',(interval,))
            wake.set()
            return self.send({'period':interval})
        self.send({},code=404)
def run():
    global last,interval
    init()
    with db() as c:
        interval=c.execute('SELECT period FROM settings').fetchone()[0]
        last=c.execute('SELECT coalesce(max(ts),0) FROM samples').fetchone()[0]
    server=LocalServer((HOST,PORT),Handler)
    if interval:check()
    threading.Thread(target=timer,daemon=True).start()
    server.serve_forever()
    server.server_close()

if __name__=='__main__':run()
