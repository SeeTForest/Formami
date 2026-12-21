# 网站行为与小游戏聚合查询

使用各区域现有 API Key 对各自 Website 调用 `GET /api/websites/{websiteId}/telemetry`。仅 PostgreSQL；无新数据表或迁移。权限沿用网站 events 行数据权限，匿名 401、越权或仅分享 Token 403；采集专用 Key 不允许读取。

查询参数：`startAt`、`endAt` 为毫秒 UTC 时间戳，窗口为 `[startAt,endAt)`，最长 366 天。`synthetic` 默认 `false`，只有显式带 `synthetic:false` 的新契约数据才进入自然数据统计。验收使用 `synthetic=true&runId=<UUID>`。`accessType=manual|automated|unknown` 可选，未带访问分类的数据归为 unknown，不能推断真人。两个区域分别请求，区域是部署来源，不等于用户所在国家。

`limit` 默认 100、最多 500；`offset` 从 0 开始。第一页返回 `pagination.snapshotAt`，后续分页复用它并使用 `nextOffset`，直到 null。此值是事件时间水位，不是跨 HTTP 事务快照；迟到数据或并发写入仍可能改变结果。需要严谨归档时等采集稳定后重跑固定窗口并比较计数。

返回 `data` 为去重后的四类记录：`page_summary`、`game_round_summary`、`game_config_summary` 和 `blog_interaction`。属性经过类型和字段白名单过滤，非法记录计入 `diagnostics.invalidEvents`；不输出 Session、Visit 原始 ID。自然与验收数据隔离，缺少测试标记的旧数据不混入。

- 页面以短期 `page_id`、游戏以 `round_id`、配置段以 `round_id + config_seq`、交互以 `action_id` 去重。累计快照取最大 `snapshot_seq`，并以事件时间、事件 ID 稳定打破相同序号的平局。重试、隐藏和过时快照不累加。
- 每局只统计首命中后的记录，`cleared=0` 不算参与；进度由 `cleared/total` 推导。`completedViews` 是当前视图完成，`completedFullGraphs` 还要求 scope=full 且 total=full_total。配置段独立查询，不再加到局的清理量和时长中。
- `totals` 覆盖整个窗口全部去重结果，每页重复，汇总只能使用一次。页面曝光分母为明确 `game_available=true` 的页面；`participatingPages` 是有首命中局的页面。
- 服务端使用既有 visit_id 计算 exposedVisits、participatingVisits、replayingVisits，以及完整星图恰好完成 1 次、2 次、3 次及以上的访问数。replayingVisits 表示同一 Visit 有多局实际参与，包含切换模式后开始新局，不专指主动点击重玩。不同 synthetic runId 分别分组，即使复用了测试 page/visit 标识也不会混淆来源和多局统计。Visit 是既有会话分段口径，不等于自然人，也不是新增跨会话标识。不能把两区访问人数相加称为全局唯一用户。
- 每条记录附带同窗口 page_summary 的来源域名、受控渠道和 pageKey。没有匹配页面摘要时明确 unknown；`roundCounts` 是同页局数和全清次数，便于阅读/游戏路径分析，不应再次按每条事件求和。

窗口口径是“窗口内最新有效累计快照”，不是“本窗口新增清理量”，也不是完整生命周期。跨边界同一局可能在多个窗口出现；多个窗口结果不可直接相加，应按短期 ID 合并取最高序号，或明确采用不重叠的完成局口径。SDK 的来源、枚举与上报频率由其 `docs/blog-telemetry.md` 规定。

为避免无界数据库/内存工作，每次窗口最多读取 20,000 条原始遥测事件（四类事件合计，先限量再按 synthetic/accessType 筛选，因此其他访问分类也占容量）；SQL 先按网站、事件类型、时间及 reset_at 选择最多 20,001 条，再连接白名单属性。超限返回 413 `telemetry-window-capacity`，不会返回看似完整的部分汇总。可缩短窗口并跨窗口去重；较大数据量以后再引入数据库内聚合。数据库超时或不支持的后端返回 503，不暴露数据库诊断。

示例（凭据从本地私有配置读入，不能写入脚本或输出）：

```text
GET {endpoint}/api/websites/{websiteId}/telemetry?startAt={ms}&endAt={ms}&synthetic=false&limit=500
Authorization: Bearer {existingApiKey}
```

采集数据来自匿名公开入口，可伪造；这些结果用于产品趋势分析，不是业务账本或身份真实性证明。
