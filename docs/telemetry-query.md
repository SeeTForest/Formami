# 网站行为与小游戏聚合查询

使用各区域现有 API Key 对各自 Website 调用 `GET /api/websites/{websiteId}/telemetry`。仅 PostgreSQL；无新数据表或迁移。权限沿用网站 events 行数据权限，匿名 401、越权或仅分享 Token 403；采集专用 Key 不允许读取。

查询参数：`startAt`、`endAt` 为毫秒 UTC 时间戳，窗口为 `[startAt,endAt)`，最长 366 天。`synthetic` 默认 `false`，只有显式带 `synthetic:false` 的新契约数据才进入自然数据统计。验收使用 `synthetic=true&runId=<UUID>`。`accessType=manual|automated|unknown` 可选，未带访问分类的自定义事件归为 unknown，旧 PV 的兼容规则见下文。访问分类不能证明真人身份。两个区域分别请求，区域是部署来源，不等于用户所在国家。

`limit` 默认 100、最多 500；`offset` 从 0 开始。第一页返回 `pagination.snapshotAt`，后续分页复用它并使用 `nextOffset`，直到 null。此值是事件时间水位，不是跨 HTTP 事务快照；迟到数据或并发写入仍可能改变结果。需要严谨归档时等采集稳定后重跑固定窗口并比较计数。

返回 `data` 为去重后的五类记录：`page_summary`、`game_round_summary`、`game_config_summary`、`blog_interaction` 和 `blog_diagnostic`。属性经过类型和字段白名单过滤，非法记录计入 `diagnostics.invalidEvents`；不输出 Session、Visit 原始 ID。自然与验收数据隔离，缺少测试标记的旧数据不混入。

- 页面以短期 `page_id`、游戏以 `round_id`、配置段以 `round_id + config_seq`、交互以 `action_id` 去重。累计快照取最大 `snapshot_seq`，并以事件时间、事件 ID 稳定打破相同序号的平局。重试、隐藏和过时快照不累加。
- 每局只统计首命中后的记录，`cleared=0` 不算参与；进度由 `cleared/total` 推导。`completedViews` 是当前视图完成，`completedFullGraphs` 还要求 scope=full 且 total=full_total。配置段独立查询，不再加到局的清理量和时长中。
- `totals` 覆盖整个窗口全部去重结果，每页重复，汇总只能使用一次。页面曝光分母为明确 `game_available=true` 的页面；`participatingPages` 是有首命中局的页面。
- 服务端使用既有 visit_id 计算 exposedVisits、participatingVisits、replayingVisits，以及完整星图恰好完成 1 次、2 次、3 次及以上的访问数。replayingVisits 表示同一 Visit 有多局实际参与，包含切换模式后开始新局，不专指主动点击重玩。不同 synthetic runId 分别分组，即使复用了测试 page/visit 标识也不会混淆来源和多局统计。Visit 是既有会话分段口径，不等于自然人，也不是新增跨会话标识。不能把两区访问人数相加称为全局唯一用户。
- 每条记录附带同窗口 page_summary 的来源域名、受控渠道和 pageKey。没有匹配页面摘要时明确 unknown；`roundCounts` 是同页局数和全清次数，便于阅读/游戏路径分析，不应再次按每条事件求和。

窗口口径是“窗口内最新有效累计快照”，不是“本窗口新增清理量”，也不是完整生命周期。跨边界同一局可能在多个窗口出现；多个窗口结果不可直接相加，应按短期 ID 合并取最高序号，或明确采用不重叠的完成局口径。SDK 的来源、枚举与上报频率由其 `docs/blog-telemetry.md` 规定。

为避免无界数据库/内存工作，每次窗口最多读取 20,000 条原始遥测事件（五类事件及带 page_id 的 PV 合计，先限量再按 synthetic/accessType 筛选，因此其他访问分类也占容量）；SQL 先按网站、事件类型、时间及 reset_at 选择最多 20,001 条，再连接白名单属性。超限返回 413 `telemetry-window-capacity`，不会返回看似完整的部分汇总。可缩短窗口并跨窗口去重；较大数据量以后再引入数据库内聚合。数据库超时或不支持的后端返回 503，不暴露数据库诊断。

示例（凭据从本地私有配置读入，不能写入脚本或输出）：

```text
GET {endpoint}/api/websites/{websiteId}/telemetry?startAt={ms}&endAt={ms}&synthetic=false&limit=500
Authorization: Bearer {existingApiKey}
```

采集数据来自匿名公开入口，可伪造；这些结果用于产品趋势分析，不是业务账本或身份真实性证明。


## 访问质量与路径

同一个 `/telemetry` 响应新增 `behavior`，与 `totals` 一样只读一次。按区域、网站、合成运行和既有 Visit 分组，窗口截断可能丢失前序步骤。不同窗口或区域的访问数和漏斗不能直接相加去重。带 `page_id` 的 PV 参与行为统计，不进入 `data` 或 `totals.pages`。仅有配置段的访问不进入分层。

指定 `accessType` 时，PV 显式声明的 `access_type`（含 `unknown`）必须与筛选值一致，同页其他事件不能覆盖。只有缺失该字段的旧 PV 才依靠同一 Visit、同一 `run_id`、同一 `page_id` 的有效自定义事件确认分类。未指定筛选时保留全部符合查询条件的 PV。

与旧版相比，筛选后只有一个显式匹配 PV 的访问会计入 `brief`，即使 `data` 为空。补回首屏可能使单页访问变成多页 `exploring`，排除分类冲突的 PV 也可能减少相应页面和漏斗计数。按相同版本重查对比窗口，避免把口径变化解读为流量变化。

- `visits` 和 `tiers` 按最高强度互斥。项目或联系动作计 highIntent，正文有效阅读或实际游戏命中计 engaged，多页、交互或滚动/图谱操作计 exploring，其余计 brief。意向不代表已成交。正文以显式 is_article 为准，旧快照回退到语言前缀下的 notes 键。正文活跃至少 15 秒、有滚动且深度达到 50%，或在正文执行复制，计为有效阅读。
- `sources` 按窗口内首个符合筛选的 PV 对应的 channel、domain、source、medium 分组。渠道和域名由同页摘要提供。缺少首屏摘要时，保留该 PV 的受控 UTM source/medium，渠道、域名及缺失或未获准的 UTM 值均为 `unknown`，不从后页补填。engagedVisits 包含 highIntent。另给 readVisits、gameVisits、fullClearVisits、contactVisits 和 suspiciousVisits，同一访问可贡献多种行为。不要将窗口首屏推断为用户首次获客渠道。
- `suspiciousVisits` 仅提示待复核。60 秒内进入至少 10 篇不同笔记，全次访问无显式操作、滚动、缩放、拖动、游戏命中。保留在原分层和分母中。
- `totals.diagnostics` 是按 action_id 去重的被动诊断数。按 kind 和 feature 的事件数及访问数见 `behavior.signals`，不改变互动数、跳出率或访问时长。

`funnels[].steps[]` 返回 step、visits、lost 和 lostWithSignal。每条路径每步每 Visit 最多一次，允许失败后重试。不同动作按采集时间严格递增，只有下述搜索步骤可用序号确认同毫秒顺序。单条全清快照自身可证明首命中。采用原始命中与第一次满足条件的阅读快照，不用最后一次快照时间替代开始。lost 是到达上一步却没到本步的访问数，首步为零。lostWithSignal 是其中同一 Visit 任意时刻出现相关 feature 的访问数，多信号只计一次，不能据此判定流失原因。

`blog_interaction` 可携带 `action_seq`，合法值为 1 至 1,000,000 的整数，随 `data[].properties` 返回。Blog 每次 `observePage` 从 1 开始按实际动作递增，超限或旧版不发送。重试复用 `action_id` 和原序号。行为漏斗按 `action_id` 去重后，仅当同一 Visit、同一 `run_id`、同一 `page_id` 中同毫秒的 `search` 序号严格小于 `search_click` 序号时，才承认这一对动作有先后。缺失或非法序号不影响有效动作计数，不能证明同毫秒先后。事件 ID、到达顺序均不作依据。点击后的目标正文 PV 和有效阅读仍须分别晚于前一步。

| name | 步骤与匹配条件 | 相关 feature |
| --- | --- | --- |
| home | 首页 → atlas_preview、featured 或 topic → 同 target_key 正文 PV → 有效阅读 | navigation、reading、copy |
| search | 有结果的搜索（`search`，不含 `search_empty`）→ 同页结果点击 → 同目标正文 PV → 有效阅读 | search、navigation、reading、copy |
| continueReading | 正文 → 有效阅读 → previous_key 匹配且内容不同的下一篇正文 | navigation、reading、copy |
| author | 正文 → 点击作者且实际进入目标 Profile → 同页项目或联系 | navigation、feedback |
| game | 游戏可用页 → 同页首命中 → 该局完整星图全清 | navigation |
| gameGuide | 首命中 → 同页同局导读 → 同目标正文 PV → 有效阅读，无需全清 | navigation、reading、copy |

本地复核使用 `node scripts/verify-blog-telemetry.mjs`。脚本只连接隔离数据库和本地 3035 实例，结束后清理测试数据，示例响应写入 `test-results/p0p1-telemetry.json`。浏览器验证用 `node scripts/verify-manual-performance.mjs`，可传入已构建的 SDK dist 目录，所有请求均在浏览器内拦截。
