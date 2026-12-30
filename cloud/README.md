# 当前正式服务

Cloudflare 的 /v2 已提供独立登录、同步、词库和管理 API。迁移旧用户的前置条件和回退流程见 [独立同步说明](sync.md)。下文的 Supabase 写入及副本方式仅适用于旧版客户端，AI 服务沿用已有配置。

# 词间网页 AI 试用服务

这一版让网页端通过 Cloudflare Workers 使用 DeepSeek，D1 独立管理试用权限、缓存和用量。Supabase 继续管理账号、个人学习同步和共享词库的写入。D1 还按需保存共享词条和个人学习进度的只读副本。平台故障不影响本地学习，试用码不能登录同步账号。安卓和桌面本地服务沿用原设置。

## 在独立环境部署

1. 使用 Node 24，从项目根目录执行 `npx wrangler@4 login`，在浏览器授权。执行 `npx wrangler@4 d1 create cijian-pilot`。只在自己的账号创建一次。
2. 将 `cloud/wrangler.jsonc` 复制为 `cloud/wrangler.local.jsonc`，填写该数据库的 ID，核对允许的网页来源和 Worker 名称。
3. 执行 `npx wrangler@4 d1 execute cijian-pilot --config cloud/wrangler.local.jsonc --remote --file cloud/schema.sql`。仅用于新建的试用库。
4. 执行 `npx wrangler@4 deploy --config cloud/wrangler.local.jsonc`。访问部署地址下的 `/health`，预期 ready 为 true，aiEnabled 为 false。
5. 在 Worker 设置中新增名为 `DEEPSEEK_KEY` 的 Secret，或运行 `npx wrangler@4 secret put DEEPSEEK_KEY --config cloud/wrangler.local.jsonc` 后按提示输入。不要把密钥写进网页、命令参数、仓库或聊天。
6. 在管理员私有终端执行 `node cloud/seat.mjs pilot01 10`。在 D1 控制台执行输出的 INSERT 语句。仅将试用码交给该使用者，按持有码授权。设备共用时应在离开前点击“移除此码”。
7. 在确认愿意承担模型调用费用后，用下方 SQL 开启试用。将公开地址（形如 https://cijian-api.example.workers.dev，不带尾斜线）写入网页 supabase-config.js 的 CijianWorkerUrl。只发布原网页静态文件，勿将 cloud 目录部署到 Pages。用测试席位核对用量、查询和缓存，再发给其他用户。

## 日常控制

在 D1 控制台逐条执行需要的语句。默认全站关闭，北京时间零点重计。失败也占请求次数，缺少模型用量时按预留估算。Token 额度用输入字节估算并预留输出，不能保证固定人民币金额。命中服务端缓存不增加调用次数。

```sql
-- 开启小范围试用
UPDATE policy SET enabled=1, daily_calls=50, daily_tokens=100000 WHERE id=1;
-- 只允许生成与核验。其他可选值为 explain、audit、synonyms
UPDATE policy SET features='generate,verify' WHERE id=1;
-- 暂停单个席位
UPDATE seats SET enabled=0 WHERE label='pilot01';
-- 查看最近的用量
SELECT * FROM daily_usage ORDER BY day DESC LIMIT 100;
-- 紧急关闭，已发送给模型的请求仍可能产生费用
UPDATE policy SET enabled=0 WHERE id=1;
```

单词及所需释义、语境会发给 Worker 和 DeepSeek。无附加语境的纯英文单词候选可跨席位缓存 30 天，带上下文的结果按席位隔离，最长复用 1 天。同义词分组留给客户端逐条检查，不复用服务端结果。到期记录由每日任务清理，用量记录保留约 31 天。网页端试用码仅存当前浏览器，不进入同步数据。不要在练习语境内填写隐私资料。

本地验证可运行 `node --test tests/cloud-worker.test.cjs`，不需要真实密钥。若服务异常，关闭 policy 并将网页地址清空即可，原词库无需回迁。

## 共享词库副本

首次安装前先部署 Supabase 原词库和监控权限表。仅在空的新环境按顺序执行 monitor/account-security.sql 和 cloud/library.sql。已安装的函数无需重复创建。Worker 的 LIBRARY_URL 和 LIBRARY_PUBLISHABLE 分别使用同一项目的 Supabase 公开地址和可发布密钥。不能配置管理员密钥。更换项目时要同步核对网页的目标地址白名单，并为不同项目使用各自的 D1。

- 浏览共享库时，已登录网页向原库申请最长十分钟的专用只读凭证。凭证仅保存在当前页面内存中，Worker 不接收登录会话、密码或试用码作为共享库凭证。数据库只留摘要，每个账号循环使用 32 个普通槽。退出清空本机凭证，已签发的凭证由服务端按有效期失效。
- Worker 先从原库核对每页可见的义项编号与顺序，完整命中时从 D1 返回。未命中则读取共享内容，筛选允许的字段再补入 D1。写入仍只走 Supabase。共享词条表不接收创建者编号、私人笔记和个人练习记录。
- 共享词条按内容生成不可变编号。更改释义应产生新编号。原库不再返回的旧编号不会出现在列表中，当前未自动物理清理孤立副本。后续需增加对账与清理策略。
- 该方案仍依赖 Supabase 验证通行证和可见范围。Worker 异常时网页回退原库并暂停一分钟再试。如果 Supabase 暂停，不能仅凭 D1 继续浏览。
- 线上首次迁移核对了 55 个去重词、133 条共享义项。第二遍读回的义项编号校验值与来源相同，没有新增写入。此数字仅表示该次迁移。

## 个人学习数据与管理员统计

在已开通共享库副本和监控管理员表的项目，首次部署时按顺序执行 cloud/bridge.sql 中的事务。使用同一项目的可发布密钥，部署新版 Worker 后确认 /health 返回 bridge 为 1。后台清理依赖 Worker 的定时任务，部署后需核对触发器。

- 主库仍由 Supabase 管理登录和版本条件写入。用户下次在新版网页同步时，Worker 按需复制该账号的词条、笔记、计划、练习记录和删除标记。账号标识用于定位副本。没有批量导入现有账号。浏览器不会向 Worker 传登录令牌。副本数据只接受规定字段。
- 登录后向主库申请 60 秒有效的单用途凭证，主库只保存摘要。Worker 每次验证账号、会话和版本。版本不一致时从主库更新，读取异常时网页回退主库。后台刷新不阻塞主库保存。大于 1,750,000 字节的副本不写入 D1。每日任务按写入时间清理超过 30 天的个人副本。需要立即清理时须同时处理主库和相应 D1 副本。
- 管理员使用独立的 usage 凭证。浏览器来源仅允许本机监控地址。返回统计、席位标签和个人副本总数，不返回密钥、试用码、账号编号或个人学习内容。登录和授权仍依赖 Supabase，暂停期间无法保证跨设备同步。关闭平台 AI 不会关闭个人同步。
