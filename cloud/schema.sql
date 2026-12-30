-- 仅在新建的 D1 数据库执行。与原 Supabase 互不写入。
CREATE TABLE IF NOT EXISTS policy (
  id INTEGER PRIMARY KEY CHECK(id=1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  daily_calls INTEGER NOT NULL DEFAULT 50 CHECK(daily_calls BETWEEN 0 AND 10000),
  daily_tokens INTEGER NOT NULL DEFAULT 100000 CHECK(daily_tokens BETWEEN 0 AND 100000000),
  features TEXT NOT NULL DEFAULT 'generate,verify,explain,audit,synonyms'
);
INSERT OR IGNORE INTO policy(id) VALUES(1);

-- 一个邀请码对应一个试用席位。只存摘要，不存用户的同步密码或邀请码原文。
CREATE TABLE IF NOT EXISTS seats (
  id TEXT PRIMARY KEY,
  label TEXT UNIQUE NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  daily_calls INTEGER NOT NULL DEFAULT 10 CHECK(daily_calls BETWEEN 0 AND 500)
);
-- 一条记录对应一次上游尝试，失败也计入防超支上限。中国标准时间按天统计。
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, seat TEXT NOT NULL, feature TEXT NOT NULL,
  started INTEGER NOT NULL, state TEXT NOT NULL, reserved INTEGER NOT NULL, input_tokens INTEGER, output_tokens INTEGER
);
CREATE INDEX IF NOT EXISTS calls_day ON calls(day,seat);
CREATE TABLE IF NOT EXISTS results (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, value TEXT, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS results_expiry ON results(expires);
CREATE VIEW IF NOT EXISTS daily_usage AS
  SELECT day,label,feature,count(*) AS attempts,sum(state='ok') AS completed,
         sum(input_tokens) AS input_tokens,sum(output_tokens) AS output_tokens
  FROM calls JOIN seats ON seats.id=calls.seat GROUP BY day,label,feature;

CREATE TABLE IF NOT EXISTS shared_entries (
  entry_id TEXT PRIMARY KEY, word TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS personal_snapshots(owner TEXT PRIMARY KEY,revision TEXT NOT NULL,payload TEXT NOT NULL,stored_at INTEGER NOT NULL);
