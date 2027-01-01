## [0.23.13] — 2027-01-01

- **DSH 0.4.0-rc.2 上路由围栏改用宿主的 `connection.admit()`**：DSH 0.2.2-rc.2 起移除了
  `requestRejection()`，换成 `admit(request) → { peer } | { rejection }`；插件此前只调用旧方法，
  宿主上旧方法缺失被当成「没有反对」，于是**受信任局域网里不带 cookie 和 Origin 的请求直接拿到
  200**（0.4.0-rc.2 上实测确认）。现在优先用 `admit()`：`{ rejection }` 的状态 401 / 403 / 503 原样
  返回，`{ peer }` 放行；旧宿主仍回退到 `requestRejection()`；返回形状不认识或抛错一律 403，
  且本机无凭据脚本的豁免不会救回一个坏围栏。回归测试覆盖 0.4 形状的 `admit`（无凭据局域网 401、
  有效 Peer 200、503 等），以及旧接口兼容和坏返回 fail-closed。
- **README / QUICKSTART 更新 0.4.0-rc.2 的实测记录**（插件加载、`/health`、live check、面板）。

## [0.23.12] — 2026-12-27

- **DSH 0.4.0-rc.1 上派发新会话不再因为找不到工作目录而失败**：0.4 的 Workspace 不再有 `path`，
  目录改由 `defaultEnvironmentId` + registry 的 `environments.mainDirectory()` 给出。`spawnSession`
  先读旧的 `path`，取不到再走环境表，0.3 与 0.4 都能定位工作区。回归测试：v3 形状的工作区（无 `path`）
  派发后 `meta.cwd` 取自环境表。
- **`engines.dsh` 从 `<0.4.0` 放宽到 `<0.5.0-0`**：0.4.0-rc.1 在其内，0.2 / 0.3 继续兼容；
  README 与 QUICKSTART 同步。0.4.0-rc.1 的实测留给灰度环境。

## [0.23.11] — 2026-12-20

- **已完成卡片的「更多操作」菜单不再被下一张卡片盖住**（issue #56，报告人 0504jun，Windows / Desktop）。
  `opacity: .72` 让每条已完成 / 已取消卡片成为自己的 stacking context，`.gt-menu` 的 `z-index: 3`
  只在卡片内部生效，后面同样 `position: relative` 的卡片（DOM 顺序在后）盖住菜单下半截。
  现在菜单开合经 `onOpenChange` 上报给卡片，卡片在打开期间带 `data-menu-open="1"` 并由 CSS
  `z-index: 4` 抬高 —— 整张卡片连同菜单浮到后续兄弟之上，关闭即放下。回归测试：两条已完成卡片，
  点第一条的 ⋮ 断言它被抬高、菜单渲染、再点恢复，并断言 CSS 规则在。

## [0.23.10] — 2026-12-17

- **`global_todo_list` 能读收件箱了；失败的筛选不再撞宿主输出校验**（issue #49，报告人 zifangsky，PR #50）。
  `status` 枚举新增 `inbox`：工具层把它翻译成 `active + tag=inbox`（收件箱是位置不是状态，服务层语义
  不变）；同时带 `tag` 时取交集；`counts.inbox` 仍是整个收件箱的数字。默认列表与 `all` 仍不混入收件箱
  记录。输出 schema 改成和其它工具一致的 `{ ok, reason, error }`——非法 `status` 返回可读的工具值，
  不再是宿主输出校验失败。
- **面板里的全宽输入框不再溢出**（PR #47，贡献者 qqGit-0528）：`.gt-textarea` 改用
  `box-sizing: border-box`，并把补回的 16px 加进各个 min-height（新表单 64→80、步骤 76→92、
  手机 96→112），新增一条样式回归断言。
- **CI 覆盖面补齐**：verify 矩阵从 3 格扩到 6 格（Linux / Windows / macOS × Node 22.19.0 / 24.x），
  每一步多跑 `check:render`、`check:matrix`、`market:check`；另加一个时区矩阵 job
  （UTC / America/Los_Angeles / Asia/Shanghai / Pacific/Kiritimati），把「断言不写死 +08 日历日」
  这条约定真正放进 CI。

## [0.23.9] — 2026-12-15

- **0.3.0 上 `/health`、`/list`、`/export` 不再一律 401**（DSH 0.3 适配审计的 P0）。
  0.3.0 给 `WebRoute` 加了 `auth` 且**缺省 = `required`**：没有 Peer 的请求在 handler 之前就被拒。
  这个插件的准入一直由自己那道 fence 决定 —— 它认证浏览器，并**有意放行无凭据的本机进程**
  （Host 自己的 `post-restart-verify`、09:45 的投递链、todo router 都是这样调用的）。
  0.3.0-rc.1 上实测三处全 401，等于把 Host 自带的工具锁在门外。
  - 现在每条路由声明 `auth: 'anonymous'`：**只**取消 cookie 要求，别的都不取消 ——
    Host/Origin 白名单仍在 `authorize` 之前执行，fence 仍拒绝过期 token 的浏览器、跨站与非本机请求。
    等于回到 0.2.x 的契约，没有放宽。0.2.x 不读这个字段，同一份构建两版都能跑。
  - 回归测试对**路由表整体**断言，而不是逐条：漏一条在进程内看不出来，只在下次升级 Host 时致命。
  - 灰度复验（0.3.0-rc.1，无任何豁免）：三处 401 → 200，`/health` 按生产巡检口径报 11 个工具齐全、
    `missing=[]`、`metrics` 为对象。
- GitHub Packages 镜像的存在性检查改为显式 `--registry`：runner 上的默认 registry 仍是 npmjs，
  原写法查不到带作用域的包名，重跑时跳过分支失效、直接撞 `E409 Cannot publish over existing version`。

- **派发带上宿主默认模型的完整设置（含 `reasoningEffort`）** —— 配合 DSH 0.3 与新默认模型。
  0.3 的 `agentDefaultModel.currentSelection()` 返回 `{ provider, model, reasoningEffort? }`，本机把
  `opencode-pool/deepseek-v4.1-flash` 的 effort 设为 `high`，而 `AgentOptions` 也接收它（以及可选的
  `maxTokens`）。`lib/dispatch.js` 原来只取 provider/model：新建会话、以及没有记录模型选择的恢复会话
  会落到适配器的默认档，用户为这个新模型配的 `high` 被静默丢掉。现在整份选择原样透传；回归测试断言
  `agents.create` 与 `agents.resume` 收到的 `agentOptions`。
- **侧栏入口显示未完成条数**（用 DSH 0.3 新增的 `sidebar.panellist.trailing` 槽）。
  面板每次加载列表都会把计数广播给徽标；面板关着时徽标自己从 `/health` 刷新（60 秒一次，回到前台时
  也刷新一次）。数字是 `open + doing`，有逾期时用警告色、悬停说明里带上逾期数；没有未完成时不显示。
  0.2.x 没有这个槽，`slots.inject` 的回调不会触发 —— 旧宿主完全不受影响。

## [0.23.8] — 2026-12-13

- **修好 DSH 0.3（Cordis 4.2）上 `/health` 与派发全部 500**（issue #42，报告人 iamjager416，Windows）。
  症状：面板一打开就报 `出错了: cannot get property "root" without inject`，「交给 Agent」也发不出去。
  根因是 `lib/dispatch.js` 的 `rootCtx()` 读 `ctx?.root`：Cordis 4.2 把根上下文挪到
  `Symbol.for('cordis.root')`（`src/context.ts`：`[symbols.root]: this`），**删掉了 `root` 属性**；
  而 4.2 的 reflect 处理器读到未注入的属性不是返回 `undefined`，是直接抛
  `cannot get property "…" without inject`（`src/reflect.ts`）—— 所以 `??` 根本救不了。
  现在先按符号取根，4.1 的旧属性读取放进 `try/catch` 兜底；两种世代都能用。
  - 回归测试：一个「读未知属性就抛」的 Cordis 4.2 风格 Proxy ctx，断言 `capabilities()` 正常、
    派发仍能建会话；另有一条断言「旧属性读取抛错时仍退化为自身」。
  - `engines.dsh` 从 `<0.3.0` 放宽到 `<0.4.0`：0.3.0-rc.1 上除这两处外插件能加载、工具与面板都在；
    不放宽的话 0.3 正式版发布当天会被区间挡在门外。0.3 GA 尚未实测，README 与 QUICKSTART 写明了这点。

## [0.23.7] — 2026-12-08

- **「全部 / 未完成」会说明被它们排除的条目在哪**（issue #33，报告人 qqGit-0528）。
  这两个数字数的是清单，收件箱与「稍后」按设计不在其中 —— 于是文件里 32 条、面板显示 28 条时，
  屏幕上没有任何地方解释少掉的 4 条在哪，一条收尾项可以在收件箱里躺六天。
  不改口径、不改名（改名要连带改 README 与截图），只在该视图里加一行：
  「另有 2 条在收件箱、1 条在「稍后」—— 不计入这里，点上面的标签可查看。」
  - 只在「全部 / 未完成」出现，别处加是噪音；某一项为 0 时那一截不出现；
  - **空视图也带这一行**：收件箱有记录而当前筛选是空的，才是最像「无事可做」的时刻；
  - 回归测试给 inbox=2 / someday=1，断言列表与空视图都必须出现这两句。

## [0.23.6] — 2026-12-02

- **一条待办现在可以说「我在等什么」**（讨论 #8 第 ② 条，作者 LinnnnYue）。清单一直知道还有什么没做，
  不知道**为什么还没做**；量了一下我们自己的：18 条未完成里 7 条在正文里自述「在等」，其中
  `#556`（NAS 离线）和 `#570`（重挂 cifs）是同一件事的两面。
  - 两个标量字段：`waitingOn`（一句描述，≤80 字）+ `waitingOnId`（可选，指向另一条记录）。
    分组从文本派生，不存关系 —— 不用 fold 去维护两个数组的一致，也不给面板加第五个分组维度。
  - 写入时解析 `#12` / 记录 id：解析不到就拒绝（`invalid-waiting`），打错一个数字不会变成指向空气的指针；
    不允许自指。**不存 `#seq`** —— `assignSequence` 会在 fold 时重排编号。
  - 关闭这条时自动清空并记一条 `unblocked`；旧数据里「已关闭却还带着阻塞」的记录在读取时修复。
  - 行上显示 `等：X`；`waitingOnId` 指向的记录关闭后显示 `前置已完成` —— **只是提示，不改任何状态**。
    目标改名或重新编号也读得对（`list` 附带只读的 `waitingFor`）。
  - `waiting:重启` 可搜；派发提示词多一行「在等：X」；本周报告新增 `waiting` 块：
    前置已完成的排在前面，后面按同一句描述分组（「三条都在等同一个重启」）。
  - `isStale` 排除声明了阻塞的记录：等别人不是忘了，陈旧页的批量归档不该把它一并收走。
  - 设计取舍与实现研究见 `docs/WAITING-ON.md`，被否掉的 `blocks` 关系型方案记在 `DESIGN.md`。

## [0.23.5] — 2026-12-02

三件事都来自同一份东西：用我们自己的清单量了一遍，看它在真实使用里到底是什么样。

- **等一个人点头的完成记录，不会再被保留期清掉**（`purgeFinished`）。量到的数字：21 条待确认、
  最老的已经 21.1 天，而下一次清扫就会把它打成墓碑 —— 墓碑是永久的，另一台机器 fold 也带不回来。
  「问没了」和「活干完了」不是同一件事，所以这个门现在不设过期。
- **「确认」改成一周一次批量处理，入口就放在周报里**。同一份数据里：21 条待确认，
  **历史人工确认 0 次** —— 一次一条的队列，等于永远排着。现在 `GET /report?days=7` 带一块 `review`：
  条数、最老等了几天、按等待时长排序的清单（最多 50 条）；`POST /review-all` 一次写入确认全部，
  **只把记录从队列里拿走，不改状态**，所以批量点头不会掩盖没做的工作。面板的本周报告卡最上面就是它：
  列前 5 条、一个「全部确认（N 条）」按钮。
- **README 不再描述不存在的功能**。0.23.1 把每日分诊那层代码从 main 上撤了，两个 README 却继续写着
  4 个必然 404 路由（`/triage` / `/chase` / `/snooze` / `/router/tick`）、一个不存在的设置组、
  一个不存在的 `triage` 报告块，以及 4 个不在树上的 `lib/` 文件。中英两份都清掉了；`DESIGN.md` 保留
  那段讨论作为「试过、也撤了」的记录，并在顶部标注它不在 main 上。

## [0.23.4] — 2026-12-02

这一版来自 [讨论区 #8](https://github.com/LUgABeEEE/dsh-global-todo/discussions/8) 的使用反馈，作者
**LinnnnYue**。三条建议里，第一条在 0.23.0 就做了大半（筛选器、计数、API），只是漏了键盘输入那一半；
第二条我选择不做（理由见下）；第三条是实打实的文档缺口。谢谢 LinnnnYue 写得这么具体 ——「不设截止时间的
条目永远不会浮出来」这个观察，正是 0.23.0 决定做「陈旧」的原因。

- **`is:stale`：搜索框里也能按「陈旧」筛**（来自讨论 #8 第 ① 条）。
  0.23.0 的「陈旧」只有胶囊和 `status=stale` 两个入口，`matchesSyntax()` 里没有这个 token，习惯键盘的
  人打 `is:stale` 会被当成普通文本。现在 `is:overdue` / `is:stale` / `is:active` / `is:<status>` /
  `has:link` / `has:note` 是一套，两个入口问同一个 `isStale()`（未完成、`updatedAt` 超过 21 天、
  不在收件箱），不会各判一套。谢谢 LinnnnYue 指出这个缺口。
- **QUICKSTART 加了一步「3.5 把过去的欠账扫一遍（建议第一天做）」**（来自讨论 #8 第 ③ 条）。
  刚装好的清单是空的，空清单会让人以为「没什么可记」，而装之前那些会话才是欠账真正躺着的地方。这一节
  给出可以直接丢给 Agent 的提示词（派个子 agent 扫、宁缺毋滥、`global_todo_capture` 一次性登记），
  并说明两件让它安全的事：抓取权重门槛（默认 `0.35`）会挡掉含糊的一句话，登记不等于开工。
- **没有做「共享前置动作」（`blocks`）**（讨论 #8 第 ② 条）。`blocks` 会把分组从三个维度扩到四个，
  还要进 model 和两台机器之间的 fold；而它真正想解决的「前置动作做完一次、整组一起推进」会撞上
  ROADMAP 里「不做 auto-running」那条线。现在用同一个标签加工作区分组，就能把「都等重启」的几条聚在
  一起。取舍写在讨论区的回复里，谢谢这条建议本身 —— 它把一个说不清的问题命名清楚了。

## [0.23.3] — 2026-11-27

- **收件箱里的记录被勾成完成后，不再从所有视图里消失** (#18 / #19).
  `counts()` asked "tagged and still active" while the list filter asked "tagged", so a record
  completed before anyone admitted it was counted under 完成 / 待确认 and listed in neither — a
  number with no rows under it, and the one gate this plugin exists to enforce became unreachable
  for exactly the records that had never been admitted. Both readers now ask one predicate
  (`waitingInInbox` / `parkedForLater`); closing a record takes `inbox` / `someday` off in the same
  write, with an `unparked` entry in the trail; and a store written by 0.23.2 is repaired on read
  (tags only — `updatedAt` is left alone, because a repair is not an edit). A regression test
  asserts what the reports asked for: every tab counts what it lists.
- **展开一条待办不再让整个面板崩掉** (#14).
  `TodoItem` read `ctx?.uiWorkspace` from a scope where `ctx` was never bound, and optional chaining
  does not rescue an unbound identifier: opening a row whose conversation read-back had content
  threw `ReferenceError`, and the panel boundary replaced the whole panel with its fallback. The
  item receives `ctx` through props now, and `test/bundle.test.mjs` mounts the panel, opens a row,
  runs the read-back effect and re-renders — the failure is caught in CI instead of in someone's
  panel.

## [0.23.2] — 2026-11-05

- **把「交给 Superagent」的契约写进文档并钉在测试里** (`docs/SUPERAGENT.md`).
  The integration works through three moves that each belong to a different party —
  a person tags a record, the worker replies with a note, the person confirms. The
  document states what the list guarantees (a record is a request only when a person
  wrote it, it has an `originDir`, it is not in the inbox, and no session is alive),
  what attribution a note carries, and the one non-obvious rule:
  **a reply takes the record out of the request set, so re-running it needs a person
  to touch it again.** That is the loop stop, not a side effect — without it a worker
  replying to a ticket dispatches itself forever.
  `test/superagent-contract.test.mjs` holds the three assertions the document depends on.
- **Finished records leave the file after 21 days** (`doneRetentionDays`, 0 keeps everything).
  Measured before this: 434 records of which 385 were finished, while the panel showed six — three
  weeks of history carried by every fold. Removals leave a tombstone, like a manual one.
- **Ten records a day, all doors** (`dailyRecordLimit`, 0 disables). The old cap counted only what
  joined the list, so an agent could write sixteen and leave eight in the inbox with nothing
  limiting them. Past the allowance the write is refused with `429 capture-quota` — the right
  answer to "one more" is to work through what is there. A person's entries are never refused.
- **A question is not a todo, and waiting is not today's work.** Measured over the 434 records this
  list had held: 40 (9%) were shaped like a decision for the person, 29 more were waiting on
  somebody else, and all three classes lived about as long — work 98 h, waiting 108 h, decisions
  70 h. What looked like a backlog of tasks was three queues on one screen. The rule is now the
  next move: yours → a todo; the person's → a question, asked in the conversation; somebody
  else's → `someday` with a date, so it comes back when it matters.
- **The tool message says which inbox reason applied** (no deadline / the day's allowance / a full
  board). It used to say "没有截止时间" for all three, which is the same class of lie as a "done"
  nobody agreed to.

## [0.23.1] — 2026-11-04

Corrects 0.23.0, which shipped an exploration layer that does not belong on the main line.

- **The triage layer is gone from the package.** `lib/{gate,triage,router,watchdog,marks}.js`, the
  daily 09:45 tick, four routes (`/triage`, `/snooze`, `/chase`, `/router/tick`) and the
  「今日注意力」 panel came from the `super-agent` branch and travelled inside 0.23.0 only because
  they were uncommitted in the working tree when that release was cut. They are removed from
  `main` and stay on that branch; the package is the shipped product again.
- Nothing else changed. The claims / 陈旧 / budget work in 0.23.0 is untouched.
- 27 routes, 414 tests, 131 contract checks, three phone views green.

Upgrade if you installed 0.23.0: that version exposes a panel section and four API routes this one
does not, so a reader following the docs would find surfaces that were never meant to be public.
## [0.23.0] — 2026-11-04

- **The triage layer and the daily router ship in the same tarball.** Not written in this session:
  `lib/triage.js`, `lib/gate.js`, `lib/router.js`, `lib/watchdog.js` and `lib/marks.js` answer the
  question the list never could — *why* is this still open, and whose move is it — with rules rather
  than a model call per record per day. They were in this working tree when the release was cut, are
  covered by `test/{triage,gate,router,watchdog}.test.mjs`, and the router defaults to `off`;
  `observe` only writes a note, never a dispatch. Flagging it here because a release that quietly
  contains a subsystem nobody announced is worse than one that says so.
- **The board has a budget, and there is a 「稍后」.** Measured before this: 98 unfinished records,
  ~3 closed on a typical day, 4 due within 24 hours, and **not one record older than 14 days
  untouched** — the list was not rotting, it was growing faster than it drained, and a board that
  takes a month to clear is a board nobody opens. Three rules, and none of them decides that any
  work is done: a cap of **20 unfinished records** (`settings.listLimit`, `0` disables) after which
  an agent-written record waits in the inbox with the reason instead of joining; a **park** action
  that takes a record off the board without answering anything about it (`someday`, one bulk call
  in each direction, outside every board count, one filter away); and **`18 / 20`** beside the
  counts, coloured only when full. A person's own entries are never refused by the cap — the list
  belongs to its owner.
- **The budget also stands at the second door.** Measured after the fact: the 0.22.0 sweep moved 68
  records into the inbox on 2026-10-30, and **37 of them were confirmed back onto the board within
  six days** — so intake to the board had halved (14.5 → 7.8 a day) while the board stayed at ~93.
  Confirming a record out of the inbox now trips the same budget, with a `409 list-full` for an
  agent. A person is still never blocked: their click takes the board over budget and the counter
  says so, because a limit that refuses its owner is the plugin arguing with its owner.
- **An agent-written record can now be closed without a hand-off.** Measured before this change:
  106 open records, and **not one of them had ever been dispatched** — so the hand-off watcher, the
  only automatic path, had never fired for a single record. Two positive signals are added, and
  neither is the "the conversation went quiet" heuristic 0.21.0 removed (DESIGN.md keeps that story):
  **every step ticked by an agent**, and **a clean turn that changed a file the record names** in the
  conversation that wrote it. Both only ever file a **claim** — the record moves to 待确认, so a wrong
  one costs a click instead of hiding unfinished work.
- **Stale: a filter for what nobody has touched in three weeks.** Unfinished, `updatedAt` older than
  21 days, inbox excluded. The view asks one question — still a thing? — and offers a bulk **archive**,
  never a completion: "not doing this" and "already did this" are different answers. Counted in
  `counts.stale`, filterable as `status=stale` from the API and `global_todo_list`.
- Guidance says it plainly: closing is **the same turn's** job, and the file-evidence claim is a
  backstop, not the plan.

- **A note belongs to whoever wrote it.** `POST /note` passed `by: 'human'` no matter who called
  it, so a note an agent wrote through the HTTP surface was filed under the person's name — and took
  `todo.updatedBy` and the activity entry with it. `status` and `update` already read the actor from
  the body (reopening is `status: 'open'` on the same route, so it was covered too); `note` and
  `restore` were the two routes that did not. Both now go through the same `actorOf`. The panel sends
  no `by` and `actorOf` defaults to `human`, so browser behaviour is unchanged; an unknown actor is
  refused with 400 `invalid-body` instead of being absorbed. Tests cover the three note cases (an
  agent's note, the panel's default, a rejected typo) and a restore attributed to the agent.

- **Fixed after a review pass: five real defects, each with a regression test.**
  - **CI would have failed.** Three tests asserted `+08` calendar dates against the local-day
    helpers; `ubuntu-latest` is UTC. The suite now passes under `UTC`, `America/Los_Angeles`,
    `Asia/Shanghai` and `Pacific/Kiritimati`.
  - **The watchdog was hiding its own stall.** `findStalled` counted *any* later note as progress,
    including the `【分诊 …】` line the tick itself writes, so a record the triage once mentioned
    could never be reported as stalled. Bookkeeping marks (`【分诊`, `【看门狗`, `【推迟`, `【催办`)
    are now recognised by `lib/marks.js` and excluded from "progress".
  - **「明天再看」 hid two days.** `until` was `now + days` while `isSnoozed` compares
    "until >= today", so one day of snooze meant two days off. The mark now names the last day
    off (`now + days - 1`): one day brings the record back tomorrow.
  - **Select-all reached records a filter had hidden.** The batch bar read `state.todos` while the
    list showed a bucket-filtered subset, so 「全选」 selected invisible records; it now uses the
    visible set and changing the bucket clears the selection.
  - **A tick whose notes all failed looked done.** `runTick` reports `failed`, and the 09:45 timer
    leaves the day open when nothing was written, so the next check retries instead of skipping a
    day silently.

- **「等外部」 now knows when it was last chased.** `POST /chase` writes a `【催办 YYYY-MM-DD】` note
  and the triage reads the newest mark, so an external row says "chased 2 days ago" or "never
  chased" instead of leaving the question to memory. The action is an item in the row's existing
  menu and appears only for the external bucket, because a nudge has no recipient for work that is
  nobody else's to unblock. Same ledger rule as the deferral: the note is the fact.
- **Tests.** Three more: the chase parser (newest mark wins, absent means never), that only the
  external bucket carries an age, and the route (author is the person, the note shape, a chase just
  written reads as today, and a missing id is a 400).

- **The weekly report answers "is it piling up", not only "what moved".** `GET /report` gained a
  `triage` block: the four buckets as they stand, what arrived this week versus the week before
  (split by bucket, so a decision backlog and a waiting-on-the-world list stop looking the same in
  a bare "created N" count), and how many decisions are older than two weeks with the age of the
  oldest. All of it is derived from the same `classify`/`buildTriage` the daily tick uses, so the
  panel, the report and the strip cannot disagree. The report card renders the block above the
  finished list.
- **Tests.** Five report tests: the bucket shape, a deferred record counting as neither backlog nor
  today's work, the week-over-week split (including that two weeks back is outside both windows),
  the decision age, and an empty list answering with zeros.

- **A record can be deferred without touching its deadline.** Each row of the triage strip has a
  deferral menu (tomorrow, three days, a week); `POST /snooze` appends a `【推迟 YYYY-MM-DD】` note,
  and the triage reads the newest mark. A deferred record is counted as active but kept out of the
  day's three, the dispatch gate refuses it (`snoozed`), and nothing has to clear it — the date
  passing is the clear. It is a note rather than a field on purpose: the notes are already the
  ledger, and a column would need a migration, a sync rule and a tools-schema change to say the
  same sentence.
- **Tests.** The triage tests pin the parser (newest mark wins, the day after it ends the
  deferral) and the exclusion; the gate test pins the refusal; the route test pins the note's
  author (`human`, not the router), the 1–30 range, and that a deferred record leaves the rows.

- **The four bucket counts became filters.** `GET /list` now carries a derived `bucket` on every
  row (computed at read time from the same rules as the triage route, never stored), and the strip's
  four chips narrow the list to one bucket — click again to clear. A chip clicked while the done tab
  is open switches the view to active first, because buckets only describe active records; a bucket
  that matches nothing in the current view says so instead of leaving a blank list.
- **The phone measurement viewport went from 2400 to 3200px.** The taller detail card pushed its
  last two controls below the measure viewport, which reported as a 1x1 hit area — a harness
  artifact, not a real target. The constant exists to keep every control on screen; it grew with the
  content instead of the check being weakened.

- **The day's three can be acted on where they are read.** Each row of the triage strip carries a
  Hand off button that opens a new conversation for that record through the same `POST /dispatch`
  the detail card calls — no gate shortcut, no new route, and a refusal lands in the panel's error
  banner with the gate's reason rather than being swallowed. The strip also reports what the gate
  would allow today (`本来会派 N 条`), capped by what is left of the hand-off budget, because a
  silently empty gate is indistinguishable from a broken one. Two buttons in one row means the row
  is no longer a button wrapping a button: the title is one control and the hand-off is another.
- **The phone header had to be rebuilt for it**: the strip header now wraps — label and run button
  on one line, the numbers on the next — instead of breaking words mid-way at 390px. The hand-off
  button is a 44px target there.

- **The triage settings moved from the API into the settings sheet.** Three controls — mode
  (`off` / `observe`), hand-offs per day (0–10) and cool-down days (0–30) — read and write the
  same `POST /settings` path the route already exposed, so the panel and a script cannot
  disagree. `GET /health` now reports them under `settings.router`, one object rather than three
  flat keys, because the three only mean anything together.
- **A manual "run now" on the strip, next to the budget.** It calls `POST /router/tick` and is
  safe for the same reason the timer is: the record's own notes are the ledger, so a manual tick
  and the 09:45 pass cannot both announce the same three records. It exists because "what would
  it say today" is the first question after flipping the switch.
- **Tests.** Two route tests pin the new surface: `/health` reports the triage settings, and
  `POST /settings` accepts the three fields while refusing a misspelled mode (a 400, not a silent
  `off`) and an out-of-range budget. The render check asserts the settings group and the run
  button, and the phone pass asserts both are still reachable at 390px.

- **Daily triage: the list's three most urgent records, without a model call.** Four buckets —
  `decision` (该你一句话), `self` (可自决), `external` (等外部) and `unknown` (待判) — classified by an
  explicit tag first and by the keyword lists ported from the read-only `triage.py` second, then
  scored by deadline (overdue, due within three days), level, idle time, unfinished steps and a
  recent hand-off, each contribution carrying the sentence that explains it. The inbox is counted
  and never triaged; waiting reviews are counted on their own. Pure: no clock, no I/O, so the
  panel, the tick and the tests arrive at the same answer (`lib/triage.js`).
- **A dispatch gate that says no first.** The `可自动` tag, a daily cap (default 2, 0–10), a
  cool-down per record and per directory (default 3 days, 0–30), and directories a worker may not
  be started in (`/pool0` and `/mnt/nas` by prefix; the home directory exactly, because this
  deployment works under home). A refusal is a code, not a sentence — `inbox`, `not-active`,
  `no-tag`, `no-dir`, `dir-unsafe`, `already-live`, `cooldown`, `dir-cooldown`, `daily-cap` — and
  `allowed` means "would be allowed". The budget is counted from `lastDispatch` by local calendar
  day, one per record, so a record handed over twice in a day counts once: an under-count, which
  is the safe direction (`lib/gate.js`).
- **A watchdog for hand-offs that went quiet, and a tick that writes notes and nothing else.**
  `findStalled` names a dispatched record older than 24 hours whose own trail gained no note or
  activity after the hand-off — the dispatch's own two entries do not count as progress. The tick
  runs in-process every five minutes and acts once per local day after 09:45, with catch-up after
  a restart, and only when `settings.routerMode` is `observe`; it writes `【分诊 YYYY-MM-DD】` and
  `【看门狗 YYYY-MM-DD】` notes and **never dispatches**. Those notes are the ledger: a triage note
  younger than seven days keeps the record quiet, a watchdog note only while it is newer than the
  last hand-off — so a manual tick and the timer cannot both announce the same three, and a restart
  or a second machine folding the same list reaches the same answer (`lib/watchdog.js`,
  `lib/router.js`).
- **Observe only, and off by default.** `routerMode` (`off` | `observe`) leaves the feature silent
  until a person asks for it; `auto` is deliberately not implemented, because dispatching without a
  person in the loop is a separate decision with its own budget. `routerDailyCap` and
  `routerCooldownDays` are written through `POST /settings` — there is no panel control for the
  three yet, so the route is the only door and the README says so — and come back under
  `settings.router`; a mode that is not one of the two is a `400` rather than being read as `off`.
  New routes: `GET /triage` (read-only, writes nothing) and `POST /router/tick` (idempotent through
  the notes). The panel shows a read-only 今日注意力 / Today strip above the list — the budget
  (`used/cap`), the day's three with their bucket chip and reasons, a stalled count, and one line
  of explanation while the mode is off — fetched next to the list on every poll, with `triage.*`
  keys in both dictionaries.
- Tests: `test/triage.test.mjs` (a tag overrides the text, the decision → external → self order,
  the scoring rules and the cap, the inbox counted but never triaged, the day's three stable on
  ties), `test/gate.test.mjs` (every refusal code, the home directory refused exactly while a
  project below it is allowed, the local-day budget, clamping a hand-edited policy),
  `test/watchdog.test.mjs` (threshold, the hand-off's own trail not counting, later notes and
  activity counting, a failed hand-off excluded), `test/router.test.mjs` (a second tick the same
  day writes nothing, one announcement per stall, observe proposes only within the budget, one
  unreadable record does not cost the others their note), and the route cases in
  `test/routes.test.mjs` (a read must not write; a tick writes one note and never moves a status;
  mode off reports why), plus the route-count assertions in `test/routes.test.mjs` and
  `test/smoke.test.mjs`, which now expect twenty-nine paths.

- **Verified on DSH 0.2.1-rc.5, in a separate instance.** A clean `DSH_HOME` with only this
  plugin added (no theme, no memory plugin, no other bundle): the profile loads it, all eleven tools
  register, `/health` answers, the panel renders and the sidebar entry appears, every route answers
  (including the one-path/two-verb `/sync`), the phone tier engages at a 334px panel inside a 390px
  window, the fold gesture works both ways, and the tool schemas are accepted by rc.5's own validator
  (22/22). The theme of the change: **nothing in the plugin declaration moved** —
  `dsh-client-modules` and `dsh-hmr` are byte-identical to rc.2 apart from an embedded source commit
  id, and `engines.dsh` still matches with `includePrerelease`. The one internal change worth naming
  is that `dsh-client-ui-slots` was folded into `dsh-cordis-client-runner`; the `slots` **service
  name** is unchanged, which is why the panel still mounts — and why this repository never imports an
  `@deepseek-ai/*` package in the first place.

- **Two settings writers can no longer drop each other's field.** `load()` replaced the whole state,
  and two effects at mount both call it (the settings reader and the 0.22.0 gate migration). A second
  read that landed after a panel write had changed the state but before it had persisted put the old
  file back — the toggle somebody just flipped silently returned to off, and the automatic question
  never fired. The file is now read once per process, and every mutation is serialized behind one
  chain (`mutate` in `lib/settings.js`), the way `store.update` already was.
- Tests: a deterministic case for the second-read invariant (it fails without the guard), one for
  interleaved writes, and the smoke-test cleanup retries instead of racing a write that outlives the
  test (`ENOTEMPTY` on a slower CI runner).

## [0.22.0] — 2026-10-30

The list learns to say no — to the agent, not to you.

- **An agent record without a deadline waits in the inbox.** Measured before the change: 354 of 357
  records were written by an agent (~16 a day), and 40 of the 86 open ones said 高 with 34 of those
  having no deadline at all. Three doors were writing with one wide threshold — the per-turn
  guidance had no gate whatsoever, and the unattended question used the same wording as the manual
  capture. Now an agent-written record without `dueAt` lands in the inbox (the panel's existing
  收件箱: 收下 / 丢弃, seven-day sweep), with `inboxReason: 'no-due'` on it. A person's own entry is
  never gated, and external ingest keeps its own confidence rule.
- **Eight a day, and the ninth waits instead of disappearing.** A per-day allowance on agent-written
  records that reach the list, derived from the records themselves rather than a counter — a counter
  would be a second source of truth a restart, a second Host or a sync would each get wrong. Past
  the allowance the record is in the inbox with `inboxReason: 'quota'`.
- **The level comes from the deadline.** No date = P3, within 7 days = P2, within 48 hours = P1,
  overdue = P0. What the model asked for is kept as `suggestedPriority` (visible in the detail) and
  no longer decides the order; a person's edit sets `prioritySource: 'human'` and the rule never
  overrides it again. One migration pass at first start re-levels the active rule-governed records
  and leaves human-edited ones alone (`settings.json` records that it ran). The same pass applies the
  gate to what is already there — unfinished agent records with no deadline that nobody has touched
  move to the inbox — because otherwise only tomorrow's records would be governed while the
  unscheduled ones written yesterday kept the list unusable. Replayed against this machine's store:
  68 records into the inbox, 6 levels changed, the list from 87 to 19.
- **The inbox is outside the list's numbers.** A waiting record is not returned by any list view
  except the inbox and is not counted by `counts()`, so 全部 / 未完成 now mean the list itself.
- **A turn that already recorded something is not asked again.** The unattended "anything to follow
  up?" question is skipped when the agent wrote a todo during that turn (`capturedSince`
  at `turn/end`); `/health.autoCollect.stats.skippedCaptured` counts how often.
- **Two questions, not one.** The unattended prompt is now its own, stricter text: at most two
  records, "nothing to record" is a valid answer, and only waiting-on-someone / dated / promised
  work qualifies. 抓一下待办 keeps the completeness-leaning wording, because that one you asked for.
- **The phone targets are measured now, and four of them were short.** A probe that walks outward
  from each control until the point stops resolving to it found what a stylesheet assertion cannot:
  the search field was a 20px box inside a 44px frame (a thumb aimed at the frame missed the
  field), the attachment chips were 22px, the detail's segmented control 29px, and the bare text
  buttons ("轮换 token") 20px. Fixed, and `npm run check:mobile` now does that measurement in a real
  browser over the three phone views — deleting one fixing line takes it from green to twelve named
  failures. Targets that stay visually small (the completion circle, the selection box, the step
  tick) grow only their hit area, so the list does not read as a column of buttons.
- **The screenshot baseline is a fixed instant.** The fixtures were rendered against `Date.now()`,
  so "今天到期" became "截止 11-01 07:18" overnight and every committed PNG drifted while the CSS
  stood still — a diff that always moves hides the one that matters. `NOW` is now a constant, and
  two runs produce byte-identical images.
- Tests: `test/capture-gate.test.mjs` (9 cases: gate, allowance, confirm, ingest exception, dedupe
  against the inbox, `capturedSince`, migration), the turn-skip smoke case, and contract group L.

## [0.21.0] — 2026-10-28

One list, two machines — without one of them holding the other's file.

- **A replica layer, not a shared path.** Pointing `storePath` at a NAS makes every panel read a
  network round trip and makes an offline machine unable to open its own list. Instead each machine
  keeps its own file and they meet at `todos.hub.json` in a directory both can reach. The
  directory is a **panel field** (设置 → 多端同步: `syncDir`, `syncMinutes`, 0 = manual only), read
  through a getter so a change applies without a restart; `config.sync.dir` stays the deployment
  default for a headless install. The timer, the panel's Sync now, `POST /api/global-todo/sync`
  and the `global_todo_sync` tool all run the same fold, and "did the other machine answer" is
  one line in `/health.sync`.
- **A deletion now leaves a tombstone.** `remove` used to drop the record, so the next copy from a
  machine that still had it put it back — a deletion the other side never learned about. Documents
  carry `trash: [{ id, at, by }]`, the export/import path folds through the same merge, and an undo
  (`/restore`) revokes the tombstone instead of leaving it to delete the restored copy again.
- **The fold is commutative and idempotent.** Per record the later `updatedAt` wins (equal stamps
  compare content, which both sides order the same), `seq` is renumbered from the record set so two
  offline machines cannot both hand out #332, and a sync that changes nothing writes nothing.
- **Reading the list never touches the share.** A stale cifs mount used to be able to hang a page;
  now the local file answers and `/health.sync` reports the last attempt and why it failed. A missing
  share is `sync-unavailable` (503) and is never created as an empty local directory that would look
  healthy while syncing nothing.
- **Schema 2.** A version-1 document still loads (it simply has no deletions to replay); a version-1
  plugin refuses a version-2 file, which is the loud failure that keeps it from silently dropping
  tombstones. Every machine has to be on 0.21.0 to share a hub.
- **The phone page folds, and the fold is a gesture.** Scrolling down past 80px folds the search
  line away — after clearing the 110px that line gives back, so the content does not jump out from
  under the thumb — and a 48px flick up, or the top, unfolds it. Either direction is deaf for 300ms
  after a flip, which is what stopped a resting thumb from oscillating. A folded row is its title
  plus the signals that change what to do next (deadline, priority, review badge, completion time);
  the open row stays whole, and attachment chips fade instead of vanishing so the row height stays
  66px. Measured at 390×844: 44px header, a three-row toolbar (filters / search / grouping), the
  list at 287px, 66px per row.
- **The phone toolbar stopped carrying rows nobody touches.** The dispatch summary (交给 / 上下文)
  and the auto-collect switch moved into the settings sheet — the desktop popover and the sheet
  render the same fields from one function, so they cannot drift — and 选择 moved after the search
  field. Controls are 44px, chips scroll sideways instead of being clipped, the inline hand-off
  collapses to its icon, and text follows the mobile page's size setting with inputs at 16px or more.
- **Grouping by workspace, for real.** The first mode is now the directory the work was written in
  (`originDir`, falling back to the session's directory; neither means 手动添加), headed by that
  directory's last segment with the full path as its tooltip. A workspace group never auto-collapses,
  the per-group exemption finally keys on exactly what the group is, and a browser that stored the
  old `conversation` mode keeps a grouping it recognises. Labels: 工作区 / 时间 / 待办等级.
- **One registration per route path.** `/sync` was registered twice, once for GET and once for
  POST; the Host keys exact routes by path alone and throws on the second, and the bundle registers
  its whole list in one pass — so every route declared after `/sync` silently disappeared while
  reads kept answering and every write returned a bare 404. It is one `verbs(['GET','POST'])`
  definition now; the smoke-test host rejects a duplicate the way the Host does, and
  `test/routes.test.mjs` pins unique paths.
- **Text on a filled surface uses a foreground token.** The primary button painted its label with
  `--dsw-alias-bg-base` — the canvas token. In the default themes that happens to read as "the
  opposite of the background", but a wallpaper theme sets the canvas transparent so the picture
  shows through, and the label went transparent with it: a white pill with no word on it (reported
  2026-10-28 with a screenshot). Five places fixed (primary and brand buttons, the done check, the
  selection box, the step tick), and a new test forbids surface tokens in `color` / `fill` /
  `stroke` so the class cannot come back quietly.
- Tests: 14 replica tests (commutativity, idempotence, tombstone semantics, TTL, renumbering), 11
  sync tests over two real stores and a shared directory, a rewritten import test that pins
  "an older copy cannot undo a deletion", contract group K, the duplicate-route guard in the smoke
  host, the surface-token guard in `test/bundle.test.mjs`, and both screenshot sets regenerated.

## [0.20.0] — 2026-10-27

The list stops competing with the memory store for the same sentence.

- **A bridge with the memory plugin, as a sentence rather than a wire.** When dsh-mnemon is
  installed, the prompt gains one extra section — actions belong to this list, facts belong to
  memory, do not store the same thing twice — and a completed todo's tool result says to
  `mnemon_remember` the conclusion with the todo id in the body. Both exist only when
  `mnemonMemory` does: `ctx.inject(['systemPrompt','mnemonMemory'], …)` gates the section, and
  `createTools({ hasMemory })` asks per call. Naming a tool the deployment lacks is the failure the
  tool-group gate already prevents.
- **Two refusals, recorded in `docs/DESIGN.md`.** No reading or writing of its SQLite store (a
  private schema, and its single service is a *definition registry*, not a "remember" call), and no
  `mnemon-source-global-todo` package in this repository (a second bundle with a peer dependency;
  this one has to keep working alone). The extension SDK it publishes is the documented path if
  someone wants recall to see open items.
- Tests: `memoryGuidanceFor` gating, the completion line with and without a memory plugin, and
  three contract checks that keep the bridge from naming a tool a `core` deployment does not have.
- **Checked against DSH 0.2.1-rc.3.** It adds More menus (browse other plugins, create a plugin) to
  the left sidebar, the conversation view tabs and the right-sidebar guide; fixes New Session losing
  an unsent draft; and changes how the DeepSeek API-key adapter refreshes its model list. None of it
  changes a plugin declaration: `packages/boot/hmr/src/package-manifest.ts` and
  `packages/client/modules/src/client/manifest.ts` are byte-identical between rc.2 and rc.3, and the
  sidebar entry keeps registering the same way — the new menu lists entries, it does not change how
  one is declared.
- **The declared range already admits the new line, and now says why.** `engines.dsh` stays
  `>=0.2.0-rc.1 <0.3.0`; the Host matches with `includePrerelease: true` (dsh-app-boot's
  `satisfies`), which is why `0.2.1-rc.3` is inside a range whose lower bound names the 0.2.0
  prerelease. `scripts/matrix.mjs` gained that case and a warning: "cleaning up" the range into
  `^0.2.1` would refuse both `0.2.1-rc.2` and `0.2.1-rc.3`. Both READMEs and the quickstart now
  name the versions that were checked instead of implying one.

## [0.19.0] — 2026-10-25

- **A phone layout, chosen by the panel's measured width.** At 600px or less the panel is a touch
  surface: 44px controls and inputs, filter chips that scroll sideways instead of losing the tail
  that only appears when it has counts, the row's hand-off collapsed to its icon so meta packs two
  or three per line (the creator attribution moves to the detail), the keyboard hints gone, the
  bottom safe area respected, and type following the shell's `--dsh-content-font-size`. The
  desktop page is unchanged, and DSH Mobile's phone page needs no configuration — the panel was
  already using measured width for the 960px two-column breakpoint, and this is the same signal
  one step down. Three stable hooks carry it (`data-mobile`, `.gt-btn-label`, `.gt-meta-by`); no
  second render path.
- **The fixture can answer the measurement, which it never could before.** `tools/preview.mjs`
  gives every ref a layout stub sized to `--width` (and `--mobile` writes the 390px set into
  `preview/mobile/`), so the narrow branch is rendered by a script instead of only by a device.
  `npm run check:render` asserts it on every verify, and `npm run screenshots:mobile` photographs
  the 390×844 baselines into `docs/screenshots/mobile/`.
- **A dead writer on the same host is reaped immediately, not after 30 s.** 0.18.0 checked the
  lock's age before the holder's pid, so a crashed writer left the list refusing writes until the
  file turned 30 s old — while waiters give up at 5 s. Age now only decides the case with no pid to
  ask (another machine, or an unreadable claim); on this host a dead pid is enough. The test that
  covers it writes a **fresh** lock file on purpose, because a stale one would pass either way.
- `docs/WINDOWS.md` gained the matching three-point checklist for the machine that can actually
  see the difference: exclusive create, no `.lock` left on disk, and a kill -9 followed by a write.
- **The lock is now findable from wherever somebody would look.** Both READMEs name the lock file in
  the data section and say only `todos.json` is worth backing up; `docs/QUICKSTART.md` adds it to
  the backup table; `docs/ROADMAP.md` records it under "landed"; the FAQ gained question 16,
  「一直报 store-busy 怎么办」, with the five checks in the order a person should make them; and
  AGENTS.md says the store must never be written outside `store.update`, because that is how the
  bug can come back.

## [0.18.0] — 2026-10-25

Two processes writing the same list no longer means one of them silently loses a change.

- **A lock file, not just a promise chain.** `store.update` serialized writers **inside** one process
  only; two DSH processes (the Web panel plus a desktop or CLI session, or two machines on a synced
  store) each read the list, and the slower rename erased the faster change while both calls returned
  success — the report that prompted this. Every mutation now takes `<store>.lock` with
  `open(…, 'wx')` before reading and releases it after the rename (`lib/lockfile.js`).
- **A crashed writer cannot lock the list forever.** The claim records `pid` + `host` + a random
  token: on the same host takeover requires a dead pid, across hosts it requires 30 s of age, and a
  reaped-then-retaken lock is never deleted by its previous owner. Takeovers log a warning; waiters
  retry with jittered backoff and give up after five seconds.
- **New code `store-busy`** (HTTP 503; a tool returns `{ ok: false, reason: "store-busy" }`): a write
  that could not happen says so instead of returning success, and the message names the holder when
  it can be read.
- **What it does not cover is now said out loud** in `docs/FAQ.md` and `docs/DESIGN.md`: an older
  plugin version that does not take the lock, a hand edit, and a sync client writing at an arbitrary
  moment are still last-writer-wins; the panel keeps reporting external changes.
- Tests: `test/lock.test.mjs`, including two real child processes adding ten todos each to one file
  (all twenty survive). Checked to fail with the lock disabled, so it pins the bug, not the mechanism.

## [0.17.1] — 2026-10-24

Two READMEs instead of one: Chinese in `README.md`, English in `README.en.md`, and the switch to
the other language on the first line of each.

- **Two READMEs, one language each.** `README.md` is the Chinese document — the name GitHub's
  repository page shows and the only one npm renders — and `README.en.md` is the English one; each
  opens with a one-line switch to the other. The 0.17.0 npm page had an English document with the
  Chinese only reachable through a relative link, and relative links are exactly what npm rewrites
  or drops, so the switch is an **absolute** GitHub URL (a CJK heading slug is not stable across
  renderers either). `README.zh.md` becomes a two-line landing page so old links still resolve;
  `README.en.md` joined `files`, and `test/manifest.test.mjs` now reads the Node and DSH floors out
  of the two real documents. AGENTS.md records the convention.

## [0.17.0] — 2026-10-24

Documentation and prompt text: the confirmation gate is the headline now, not the third bullet.
Nothing in the write path changed — no field, no route, no validation rule — so upgrading is safe
for existing stores.

- **A release at all, because npm freezes documentation at publish time.** The README, `docs/` and
  the plugin-page locales in the tarball are a snapshot; leading with the gate only reaches the npm
  page and the installed docs through a version.

- **Both READMEs lead with the gate.** It is claim 01 (was 03) and it names **both doors**: an
  agent's `global_todo_done` (or a status change to `done`), and the host closing a dispatched todo
  after a clean turn. A new early section — 「完成确认：没有一条记录能自己变成「完成」」 / *Confirmation:
  no record finishes itself* — carries the two-door table, the two answers and the clean-turn rule;
  the old 0.7 subsection and its row are gone rather than duplicated, and the comparison table gained
  a *Finishing* row.
- **The landing page, the npm description and the plugin-page locales open with the same sentence**:
  page title, `meta`/`og`/`twitter` descriptions, hero lede, claim 01 (was 03), and the compare
  table. `package.json` gained `human-in-the-loop`, `confirmation` and `approval`, which is how
  someone looking for this actually searches.
- **`docs/DESIGN.md` documents `review` for the first time.** It lived in `lib/model.js` and in no
  design doc: there is now a *Done is a claim, from either door* section, a `review` field row, and
  the `links` row finally admits `kind: 'image'` (0.15 shipped it).
- **The model-facing half says it too.** The `global_todo_done` and `global_todo_update`
  descriptions call a completion a claim; the done result prints 「这条挂在「待确认」…」; `todoLine()`
  marks pending records in every rendering, so the model cannot read one as settled; and the injected
  guidance tells the model to reply 「已标记完成，等你确认」 instead of 「已经结束了」. The stale
  「插件也会在你安静下来后自动划掉」 line is gone — that idle-window heuristic was removed in 0.3.0
  and the sentence outlived it by thirteen minor versions, telling the model the opposite of the rule.

## [0.16.3] — 2026-10-23

Documentation release: the npm page finally shows the current install instructions.

- **npm's README is frozen at publish time**, so the install/per-profile rewrite and the
  「哪些功能还没有 / Not there yet」 sections (README.zh.md, FAQ, ROADMAP) reach GitHub but not the
  npm page until a new version ships. Nothing in `lib/` changes.
- **The market index no longer blocks publishing.** Its test required the index's newest version
  to equal `package.json`'s — which cannot hold between a version bump and its publish, and
  `prepack` runs the suite, so the first release after the market index landed could not be
  tagged. The offline rule is now one-directional (the index may not offer a version newer than
  the tree), and staleness moved to `npm run market:fresh`, which asks the registry. AGENTS.md
  documents the two-step order: publish, then regenerate the index and commit it.

## [0.16.2] — 2026-10-22

A date-only deadline is local midnight, so a date bound stops swallowing part of its own day.

- **`before:` / `after:` with a bare date were anchored at UTC midnight.** `Date.parse('2026-11-01')`
  is UTC midnight by the specification; on +08 that is 08:00 local, so `before:2026-11-01` included
  everything due 00:00–08:00 on the bound day, and an `after:` bound lost the same window in the
  west. Date-only values are now built with the local constructor, matching how `dueAt` is authored
  (issue #6).
- **This also changes what a bare `dueAt: "2026-11-01"` stores**: it used to become UTC midnight
  and now becomes local midnight — the day the person means, on the machine they are on. Existing
  records are untouched; only new writes differ.
- **The timezone case is pinned in `test/tz.test.mjs`**, which runs the parser in a child process
  with `TZ=Asia/Shanghai`: CI is UTC, where both anchors are the same number, so the regression
  would otherwise be invisible there. On a platform that ignores `TZ` the test skips rather than
  claiming to have checked.
- **`docs/WINDOWS.md` gained two answers from the same round**: the date-bound row now states the
  local-midnight contract, and a standing three-question checklist (two-layer semantics, timezone,
  path four states) sits beside the per-feature one, plus the note that ARIA states must be
  verified by attribute, not by searching for the words a screen reader speaks.

## [0.16.1] — 2026-10-22

Same code as 0.16.0; the tag now points at a commit whose CI is green.

- **0.16.0's tag commit had all three CI jobs red.** The new `before:`/`after:` test asserted the
  order of two todos created in the same test, and CI creates them in the same millisecond, so the
  order it asserted was not the order the default sort produces. The behaviour under test was
  correct; the assertion was wrong. Fixed in 8024a48 — the run after it is green on both platforms.
- **Why a release rather than a moved tag**: `v0.16.0` is published on npm, and a tag that no
  longer matches what was published is worse than a version bump. 0.16.1 is 0.16.0 plus the
  assertion, so its tag has a green check.

## [0.16.0] — 2026-10-22

The three small promises the roadmap still carried.

- **`before:` / `after:` in the search box** bound the deadline (strict at the bound). Items
  without a deadline cannot satisfy either bound, and a half-typed date such as `before:2026`
  simply stops filtering instead of throwing on every keystroke.
- **「重新挂载」 next to a dead attachment** re-points it in place (`POST /relink`, same
  `{ todo, changed }` shape as `/update`), keeping the kind and title. `annotateLinks()` finally
  has its unit test — and it now flags a dead **image** too, which it used to skip, so a missing
  screenshot shows the existing chip instead of a broken frame.
- **Accessibility pass**: the toast is a polite live region, errors are alerts, groups and rows
  are list items, filter buttons report `aria-pressed`, and every icon-only button has a name.
  `test/a11y.test.mjs` reads the client source so these cannot quietly regress without a browser.

## [0.15.0] — 2026-10-22

Image attachments: a reference that renders, not a copy that goes stale.

- **`kind: "image"` is a third attachment kind** beside `url` and `file`. The path stays an
  absolute reference — the list still never stores bytes — but it must have a renderable
  extension (png / jpg / jpeg / webp / gif / avif; SVG is excluded because it can carry script
  when served inline). A bare path is never guessed into an image: the caller states it.
- **`GET /asset?id=&index=` serves the bytes**, reading the path out of the store rather than from
  the request, so there is no traversal surface. Capped at 8 MB with `nosniff`, and only for
  `image` links — a document link asked through this route is a 400, a missing index a 404.
- **The panel shows a thumbnail on the row and a preview in the detail**, both lazy, and the
  existing "file is gone" marker still applies: a dead image renders as a bad chip, not a broken
  frame.
- Tool schemas accept `kind: "image"` wherever an attachment does, so an agent can attach a
  screenshot of what it built.

## [0.14.0] — 2026-10-22

Choose how much surface a deployment pays for.

- **`config.toolGroups`: `all` (10 tools, default), `core` (6 — the list itself) or `none`.**
  The ten tool schemas cost about **2k tokens per turn**; a deployment that only wants the panel
  should not pay for a collaboration surface it never asks an agent to use. An unrecognised value
  is reported and treated as `all`, so a typo cannot silently remove tools.
- **The guidance section follows the tools.** With `core`/`none` the model is no longer told to
  call `global_todo_capture`, which would be a call that cannot exist; `none` injects no guidance
  at all.
- **`/health` reports `modules`** (`toolGroups`, `registered`, `capture`), and the panel hides the
  "collect from this conversation" entries when the capture tool is off instead of offering a
  button that 404s. An older host with no `modules` field is assumed fully on.
- **Deferred, on purpose**: splitting the package into several Loader rows (one row per module),
  which the harness does support — `dsh.bundle.patch` may list files and a row may name a package
  subpath. It buys Plugins-page cards for a user base of three stars; the config key buys the same
  context saving today. `modules` in `/health` is the protocol that split would need, so it is in
  place before anyone needs it.

## [0.13.2] — 2026-10-22

Four gaps the Windows sweep found in the new weight/settings surface (#5).

- **`null` is a bad settings body, not zero.** `Number(null) === 0`, so `{captureMinWeight: null}`
  answered 200, stored 0 and turned the whole capture gate off — while `{autoCollect: null}` was
  correctly 400. Every numeric field now refuses `null` with a message saying to omit the field.
- **The weight threshold is two decimals or a bad request.** `{captureMinWeight: 0.345}` used to be
  rounded to 0.35 and stored, the same silent adjustment a fractional minute is rejected for.
- **A deadline must be a real date.** `normalizeDue` was a bare `Date.parse`, so `"2026"` became
  January 1st and `"October 2026"` an implementation-defined, timezone-dependent day. Input is now
  a date, a date with time, or a date with time and zone — and `2026-02-31` is refused instead of
  rolling over to March. The capture scorer reuses the same rule, so a garbage deadline can no
  longer earn the +0.2 bonus that carried weak candidates past the gate.
- **A blank step is refused, not dropped.** `steps: ['']` was silently discarded while the caller
  believed it was stored, and the scorer still gave it +0.15 for "already broken into steps".

## [0.13.1] — 2026-10-22

The sort orders are total orders now, which is what CI caught.

- **Two todos created in the same millisecond could sort in either order.** The comparators
  returned 0 for equal timestamps and leaned on the sort's stability, so a fast machine (the
  packed `npm pack --dry-run` step, where the whole suite runs again) produced a different order
  than the same tests a minute earlier. `seq`, which the service assigns monotonically, is the
  final tiebreaker for all four sorts.
- **The ordering test uses a stepping clock**, so it asserts the semantics it is named for instead
  of depending on how fast the machine creates three todos; a second test pins the same-millisecond
  case on purpose.

## [0.13.0] — 2026-10-22

Batch capture now scores what it is given, and drops what is not worth a todo.

- **A weight per candidate, with a floor you can tune.** `global_todo_capture` asks a model for
  "anything worth following up" and models oblige with hedged asides. Each candidate now gets a
  0–1 weight from named signals: a specific title, a parseable deadline, steps, an attachment, a
  quoted original, commitment wording (记得 / 截止 / 等下周一 …) add; hesitation (可能 / 也许 /
  看看 / 再说), a bare question, or a one-liner with nothing attached subtract. Below
  `captureMinWeight` the entry is skipped with its weight and the signals that pulled it down.
- **The threshold is a setting**, not a constant: `captureMinWeight` (0–1, default 0.35) lives in
  the settings file, is validated by `POST /settings`, reported in `/health`, and editable in the
  panel's settings dialog. A hedged one-liner scores ~0.30 and is dropped; a stated errand with
  nothing attached yet scores ~0.40 and passes.
- **The skip reason stays honest.** A low-weight item is reported as `权重 0.30 低于阈值 0.35，未登记`
  together with the penalty that applied, so "why was this not recorded" has an answer.
- **Explained where the model reads it**: the capture prompt and the tool description both say the
  weight exists and that specificity pays.

## [0.12.13] — 2026-10-21

The dedupe promise now holds for short titles (#4).

- **An appended addendum counts as the same errand, at any title length.** `similar-recently-done`
  relied on symmetric Dice, which mathematically cannot reach 0.8 once 「（再办一次）」 is appended
  to a short title: 「X」 scored 0.00 and 「T3 逾期项」 0.67, both accepted, while the padded test
  title passed. Titles are now compared with their trailing brackets stripped, and rejected when
  the rest is identical and one raw title is a prefix of the other.
- **A *replaced* parenthetical is still a different errand.** 「修 A（后端）」 vs 「修 A（前端）」 strips
  to the same text but replaces a word instead of appending one, so the prefix test refuses it.
- **The tests use the examples the comments and release notes promised** — `X`, `T3 逾期项`,
  `写周报`, `配置小米 NAS 证书`, `A` — instead of only a padded title that happened to pass.

## [0.12.12] — 2026-10-21

Three more silent coercions, found by reading the settings path instead of the tests.

- **A Windows workspace exemption only covered its exact path.** `isExemptWorkspace` tested
  `${root}/`, so `C:\dev` matched itself but not `C:\dev\sub` — an exemption that looks
  configured and silently asks conversations it should skip. Separators are now normalized and
  the check is case-insensitive on Windows only.
- **`POST /settings` no longer coerces the wrong type.** The settings store is written for a
  hand-edited file, where `autoCollect: "true"` becoming `false` and an unknown field being
  ignored are reasonable; over HTTP they are typos that look successful. Booleans, arrays, the
  token and the ingest sources are now type-checked, and an unknown key is `400` naming it.
- **A fractional minute is refused** (`{idleMinutes: 30.5}` used to fall back to the default with
  a 200). Same rule as every other out-of-range value.

## [0.12.11] — 2026-10-21

One more silent fallback, found while re-reading the settings path.

- **`{idleMinutes: 30.5}` was accepted and then ignored.** `normalizeSettings` only keeps
  integers for the minute fields and otherwise falls back to the default, so the request looked
  like it worked while the value never changed. The settings route now rejects a fractional
  minute with `400 invalid-body`, like every other out-of-range value.

## [0.12.10] — 2026-10-21

Two follow-ups from #3, plus the notification channel this repository actually has.

- **`/health` names what waits for review.** `review.count` said something was waiting;
  `review.items` says which (id, seq, title, doneAt, newest first) — checking the state no longer
  means opening the panel and clicking through the list.
- **The panel says when the running version is older than the installed one.** `stale` was added to
  `/health` in 0.12.9; the panel now shows a one-time notice naming both versions and saying to
  restart `dsh web`. This is the trap where the client is new, the module graph is old, and the
  panel calls routes that 404.
- **`tools/notify.mjs`** — pushes release / CI-failed / new-issue messages to WeChat through the
  host's delivery library, which owns the freshness window and the outbox. `--dry-run` composes and
  reports the window without sending; a closed window queues instead of failing.

## [0.12.9] — 2026-10-21

Everything a Windows tester found in a 41-case sweep, answered (#3).

- **`P0`–`P3` are accepted as input.** The panel printed the labels and the API rejected them.
  `priority: "P0"` now means `urgent` (likewise `P1`–`P3`), in create and in patch.
- **A paraphrase of something finished minutes ago is the same errand.** The 7-day cooldown only
  compared exact titles, so 「T3 逾期项（再办一次）」 slipped past a row completed a minute earlier.
  Similar wording now counts, with its own reason (`similar-recently-done`).
- **`POST /note` needs text.** An empty note appended a nameless entry to the activity trail; it is
  now `400 invalid-body`.
- **`POST /diagnostics` needs a scope.** Without it every report collapsed into one nameless bucket
  in `/health`.
- **A missing `id` is a bad body, not a missing record.** `POST /dispatch {}` answered 404; it is 400
  now, matching the documented error contract.
- **One bad ingest row no longer aborts the batch.** Each item is isolated (like capture), and the
  ingest title cap is the model's own 200 rather than a second opinion at 500.
- **Out-of-range settings are reported.** `{idleMinutes: -5}` answered 200 with 5; a provided value
  outside its range is `400 invalid-body` instead of a silent clamp.
- **`POST /restore` refuses partial records.** `{id, title}` used to restore with an invented
  `createdAt`, empty tags and a reassigned `seq`; a lossy success is worse than a refusal.
- **`/health` says when the installed package is newer than the running module**
  (`packageVersion`, `stale`), which is the silent trap behind "I upgraded and the panel calls a
  route that 404s".
- **Smaller ones**: `invalid-evidence` / `invalid-steps` / `invalid-decision` are now listed in
  `ERROR_CODES`; an over-long step is rejected like an over-long list (both used to differ); the
  Markdown section notes that `doing`/`cancelled` come back as `open`.
- **Reviewed, not changed**: an agent completion already sets `review.pending` in every path
  (`model.js:545/641/685`), so the auto-complete case the report describes is covered since 0.7.

## [0.12.8] — 2026-10-21

The Windows runner kept finding things after 0.12.7. Four more, all real.

- **`mkdir` over a file is `EEXIST` on Windows**, not `ENOTDIR`. The store translated only the
  POSIX code, so an unwritable location could surface as a raw error; both now become
  `store-unwritable`.
- **The diagnostics trim could lose its rename** while a reader held the log. The atomic write is
  now shared (`lib/atomic.js`) by the store, settings and diagnostics, with a longer retry budget
  for a file that is read constantly.
- **`tools/preview.mjs` created a directory named `panel.html`** on Windows: it stripped the file
  name with a SQL-style regex on `/`, which matched nothing there. `path.dirname` instead — this is
  what made `npm pack --dry-run` fail on the Windows runner.
- **Two test assertions were POSIX literals** (a default store path and a `path.resolve` result).
  They now compare resolved paths, which is what the contract actually says.
- **CI is green on `windows-latest`** — tests, static checks, package shape and
  `node tools/windows-check.mjs` all run there.

## [0.12.7] — 2026-10-21

Windows, tested instead of assumed.

- **CI runs on windows-latest.** Issue #2 shipped for months because only Linux was ever
  exercised; the suite now runs on both, plus `node tools/windows-check.mjs` on Windows.
- **`npm run check:windows`** — a real-filesystem smoke test (no faked `fs`): create a store,
  update/complete/review then reload, assert no `.tmp` debris, write and read 500 todos, import a
  CRLF Markdown file, use a path with spaces and non-ASCII characters, and rename over an existing
  file. `docs/WINDOWS.md` says what to report when one of them fails.
- **Windows paths are exempt-able.** Settings compared exemptions with `startsWith('/')`, so every
  workspace a Windows user configured was silently dropped. Now `isAbsolutePath` (drive and UNC),
  with case-insensitive comparison on Windows and trailing separators of either kind removed.
- **CRLF Markdown imports.** `fromMarkdown` split on `\n` and left `\r` on every line; a document
  saved on Windows now parses exactly like the same document saved on Linux.
- **Transient locks are retried.** Antivirus and the indexer can hold a just-written file for a few
  milliseconds; `EPERM`/`EBUSY`/`EACCES` during the final rename are retried (bounded), other
  errors still fail at once, and a real failure cleans up its temp file.
- **Settings writes are atomic too.** A half-written `settings.json` would silently reset every
  switch; it now goes through the same temp-file-and-rename path as the todo list.

## [0.12.6] — 2026-10-21

Saving on Windows never worked. Fixed, with the root cause written down (#2).

- **`open(temp, 'r')` → opened for writing.** The atomic write reopened its temp file read-only
  and called `handle.sync()`. On Windows that is `FlushFileBuffers`, which requires a writable
  handle, so **every** save threw `EPERM` — and because the sync sat before `rename()`, the
  target file was never replaced: the list looked empty while `*.tmp` debris accumulated. POSIX
  allows `fsync` on a read-only descriptor, which is why Linux and macOS never showed it.
- **The sync is best effort now.** A platform that refuses to flush the temp file gets a warning,
  and the rename still happens: losing a save is worse than a save that only reached the page
  cache. The temp file is unlinked when a write fails, so a failure leaves no debris.
- **The write path is a function with tests.** `atomicWrite()` takes an injectable fs surface; four
  tests pin the invariant that failed: the handle must be opened for writing, a refused sync must
  not lose the save, a failed write must clean up, and the payload must reach the file first.

## [0.12.5] — 2026-10-21

A check for the one install mistake that is invisible until the desktop complains.

- **`dsh-global-todo-doctor`** (`npx dsh-global-todo-doctor <dir>`, also `npm run doctor`): inspects
  a directory that is supposed to contain the plugin — manifest, `dsh.bundle.patch`, host and
  client entries, `locale/`, `docs/icon.svg`, `lib/` — and exits non-zero when something required
  is missing. The case it exists for: a hand-copied `plugins-local` directory without `locale/`
  still loads, while the desktop app prints `Plugin metadata … ENOENT … \locale`, which points at
  the symptom and not the cause.
- **Six tests** drive the checker against real temporary directories: complete copy, missing
  `locale/`, missing client entry, missing patch file, missing icon (warning only), and a directory
  that is not the plugin at all.
- FAQ §15 now starts with the command instead of guessing, and both READMEs document it where a
  hand-copied install would go wrong.

## [0.12.4] — 2026-10-21

The repository leaked its own location. Three real paths, and a guard that could not see them.

- **Removed the absolute paths**: `AGENTS.md` named the guard by full path (now `$DSH_HOME/…`),
  `tools/demo/seed.mjs` hard-coded the checkout (now resolved from `import.meta.url`),
  `tools/demo/capture.mjs` hard-coded Playwright's location in one profile (now
  `PLAYWRIGHT_MODULE` or the normal resolution), and `tools/demo/scenes.sh` hard-coded a font in
  one home (now `DEMO_FONT`, else fontconfig).
- **The rule can now see them.** It only knew `/home/<user>/` and `/Users/<user>/`. It also
  rejects Windows profile paths and any path containing this checkout's own home or directory —
  computed at run time, so the repository cannot know every layout but it does know the one
  running the check. Both shapes were verified by planting a file and watching the check fail.
- **The file list comes from git.** The hand-kept ignore list had drifted from `.gitignore`:
  `reports/` and `.agent-teams/` were ignored by git yet still scanned, so a clean tree reported
  four failures nobody could act on. `git ls-files --cached --others --exclude-standard` is now
  the single source of truth, with the walker kept as a fallback. `reports/` also joined
  `.gitignore`, where it belonged.

## [0.12.3] — 2026-10-21

A desktop report explained, and the packaging contract behind it guarded.

- **`docs/FAQ.md` §15** answers `Plugin metadata … ENOENT … \locale`: the Host resolves
  `<pkg>/locale/en.json` through the `exports` wildcard (which Node resolves **without** checking
  the file), then scans that directory. A hand-copied `plugins-local` folder that kept `lib/`,
  `package.json` and the patch but dropped `locale/` therefore reports this — while the plugin
  itself still loads. The entry gives both fixes (install from npm, or copy `locale/` and
  `docs/icon.svg` into the local folder) and says the metadata is read once at startup.
- **`test/manifest.test.mjs` now asserts the contract**: the `./locale/*.json` export exists and
  `locale` is in `files`. Drop either and the plugins page silently loses its title, description
  and icon — the exact failure that shipped as a user-visible error.

## [0.12.2] — 2026-10-21

The description reached the last two places it was still thin.

- **The panel's own subtitle** (under the title, always visible) now names what the list does
  rather than just what it is: `跨会话一份清单：你和 Agent 都能加，也能带着步骤交给对话继续干`.
- **The landing page copy** matches the plugin page and the store: hero lede, the meta
  description, `og:description` and `twitter:description` all say the same three things — one
  shared file, steps travel with the hand-off, and done needs your confirmation.
- **`docs/og.png` re-rendered** with the new sentence, so a shared link and the page agree.
- Screenshots and `tour.gif` regenerated: the old frames still carried the previous subtitle.
  The captioned demo video was not rebuilt — that needs the capture harness against a live panel.

## [0.12.1] — 2026-10-21

The plugin now says what it does — in the two places people read before installing.

- **`locale/*.json` descriptions rewritten** (this is what the DSH plugins page shows): the old
  text stopped at "attachments and one-click hand-off". The new one names the plan of steps, the
  session read-back and the review step, in 2–3 sentences, English and Chinese kept parallel.
- **`package.json` description** is now one English sentence instead of an English/Chinese mashup
  (npm truncates it, and mixed script reads badly there), plus five keywords that match how people
  search: `todo-list`, `task-management`, `handoff`, `agent`, `productivity`.
- **GitHub repository description** matches the same sentence.
- **The 1024 Store catalog entry was updated too** — [PR #662](https://github.com/imsai-sh/awesome-deepseek-harness-plugins/pull/662)
  (the earlier #661 conflicted against a moved main and was rebuilt, not force-pushed).

## [0.12.0] — 2026-10-21

An identity: one mark, drawn once and used everywhere.

- **The mark.** A checklist card whose top-right corner is open, with an arrow leaving through
  the gap. It states the two things this plugin adds — there is a list, and an item leaves it for
  a conversation. Stroke-only and `currentColor`, so the shell can render it at 16px in either
  theme; the card's corner is deliberately broken because a closed corner plus an arrow turns
  into mush below 24px.
- **`docs/icon.svg`** is the same geometry 20× on a `#14171C` tile (radius 116), plus PNG exports
  at 16/32/48/64/128/256/512 in `docs/icons/`. A coloured status dot was designed and dropped:
  at 128 and below it reads as a dirty pixel, not as information.
- **Sidebar glyph replaced** — same shape as the tile, 1.4/1.5/1.3 stroke weights, so the entry
  point and the app icon are recognisably one thing.
- **The landing page is now shareable**: favicon, apple-touch icon and a 1200×630 `docs/og.png`
  (ink tile, icon, one-liner, install command) wired through `og:*` and `twitter:*` tags. Both
  READMEs carry the mark at 52px next to the title.

## [0.11.3] — 2026-10-21

Say where the plugin is actually listed, and make that claim checkable.

- **`docs/DISTRIBUTION.md`** — every registry with its real state: live (npm, 1024 Store, dsh.pub,
  DSH-Plugins-Marketplace, awesome-dsh-plugin, walkinglabs), in review (five pull requests),
  promised (dshopen.org), and the topic feeds collected without a PR. npm is named as the only
  install source; a listing showing an older version is described as normal rather than hidden.
- **`tools/listings.mjs`** — asks npm, the 1024 API, dsh.pub, the marketplace registry and two
  repository files, each with a 25-second timeout, and prints one status per registry. A fetch that
  cannot answer reports `error`, never "listed".
- **Both READMEs** gained a compact table; the shipped tarball now includes the doc they link to.

## [0.11.2] — 2026-10-21

One test, because a review suggested lowering the Node floor.

- **`test/manifest.test.mjs` now pins the runtime floors in both directions.** It asserts that
  `engines.node` stays `>=22.19.x` (the Web profile's own requirement — 18 and 20 are EOL, and a
  lower floor only moves the failure from install time to startup), and that both READMEs quote
  exactly the same Node version and DSH range. Verified by temporarily setting `>=18.0.0`: the
  test fails with the reason instead of the package shipping a promise it cannot keep.
- No runtime change: the engines, the code and the docs were already correct.

## [0.11.1] — 2026-10-20

Two small things the release exposed.

- **`homepage` points at the live page** (GitHub Pages) instead of the README anchor, so npm
  visitors land on the tour rather than a wall of Markdown.
- **Both READMEs link the page**; the Chinese one also gained the quickstart/FAQ links it was
  missing.

## [0.11.0] — 2026-10-20

Documentation and demo, treated as part of the product.

- **A standalone landing page** at `docs/index.html` (GitHub Pages): hero with the install line and
  a 24-second captioned tour, the three claims with evidence, a five-step strip through the real
  screenshots, an honest comparison against `todo_write` and kanban boards, a 3×3 grid of every
  conditional state, and a footer with the data path. One file, inline CSS, no CDN, bilingual
  toggle, 15 images all verified to decode.
- **`docs/screenshots/demo.mp4`** — a 24s captioned tour built from the same real renders by
  `ffmpeg` (not a screen recording, and the page says so), plus the existing GIF for places that
  cannot autoplay video.
- **`docs/QUICKSTART.md`** (five minutes, click by click) and **`docs/FAQ.md`** (14 real questions
  answered against the code), and `docs/screenshots/README.md` indexing what each baseline shows
  and what a static image cannot prove.
- **READMEs explain 0.7–0.10 at last**: steps, evidence, read-back, review, Markdown, weekly report.
  English and Chinese kept as mirror images; stale claims (`21 routes`, `100+ tests`, `@0.4.0`)
  corrected to 24 / 257 / 0.10.0.
- **Fixed the two mismatches the docs pass found**: the capture prompt said 200 characters where
  `LIMITS.evidence` is 300, and `package.json` did not publish the new docs (so their links would
  have 404'd on npm).

## [0.10.0] — 2026-10-20

The two remaining high-value items, plus the layout bug written down.

- **Markdown in and out.** `GET /export?format=md` writes a task list (title, priority, due,
  tags, evidence, description, steps, attachments as indented metadata); `POST /import` with
  `{ markdown }` reads it back through `create` — new items, never an overwrite, because Markdown
  has no ids. The parser is tolerant: unknown lines ignored, an unreadable date dropped, a blank
  task line is not a todo.
- **Weekly agent report.** `GET /report?days=7` derives, from completion records alone: what
  finished (newest first, by whom), how many conversations were involved, which files were touched
  and how often, and how many still wait for review. Shown from `⋯ → 本周报告`; nothing is stored.
- **The scroll bug is documented** in `DESIGN.md` with the measurements (2236px column inside a
  680px slot, `scrollTop 0 → 0`), so the next person who touches the layout knows which two
  declarations hold the contract.

## [0.9.1] — 2026-10-20

The list could not scroll. One missing declaration, and the panel never owned its own height.

- **`.gt-inner` needed `min-height: 0`.** A flex item defaults to `min-height: auto`, so the
  column refused to shrink below its content: with a long list it grew to 2236px inside a 680px
  slot, `.gt-groups` never got a scroll range, and the host's own overflow clipped everything
  below the fold — measured `scrollTop 0 → 0` after a wheel, i.e. nothing moved.
- **`.gt-root` now clips its own overflow**, so the header and toolbar stay put and the list is the
  only scroll area (measured after the fix: `.gt-groups` 480px viewport over a 2036px list, wheel
  moves 0 → 800).
- **`check:render` asserts the contract**: panel clips, column may shrink, list scrolls. This class
  of bug is invisible to the server-rendered preview screenshot, which is why it shipped.

## [0.9.0] — 2026-10-20

Competitive ground: the hand-off now has a return path, capture carries its source, and the
first screen says what the plugin is for.

- **Session read-back.** Every `assistant/message` updates a bounded in-memory tail (200 sessions,
  400 chars); `GET /session?id=` returns it with `alive` / `dir`, and the detail shows 「会话在跑 /
  已休眠」, the last thing the conversation said, and a button to open it. No disk read per row, no
  new persistence.
- **Evidence on captured items.** `evidence` is the sentence an item came from, quoted verbatim
  (≤300 chars), asked for by the capture prompt and shown under 「原话」 in the detail. A todo you
  typed yourself simply has none.
- **A landing page instead of a manual.** Both READMEs open with three sentences, a 20-second
  state tour (`docs/screenshots/tour.gif`, built reproducibly by `npm run tour`), and the install
  command — the reference material moved below the fold.

## [0.8.0] — 2026-10-20

A todo can carry its plan, and the plan is what the agent receives.

- **`steps[]` on a todo**: `{ text, done }`, up to 20 steps of 200 characters. Strings are accepted
  wherever steps are (create, agent tools), a blank line is not a step, and a longer plan is
  refused rather than truncated — twenty steps means the todo should have been split.
- **The dispatch prompt numbers them**, marking the ones already done. Handing over "1. 对齐版本号
  2. 跑 verify 3. 打 tag" is worth more than handing over a paragraph.
- **The panel shows progress without opening the row** (`步骤 2/4` in the metadata), renders the
  ticks in the detail, and takes one step per line in the add form.
- **Agent guidance says so too**: multi-round work should be recorded with 3–6 steps, and a
  finished step is one `global_todo_update`.
- Replacement semantics (like `links`): the array travels whole through `applyPatch`, so there is
  still one validation and one write path.

## [0.7.2] — 2026-10-20

The roadmap audited against the tree, and the review feature brought up to the same standard
as the rest of the panel.

- **`docs/ROADMAP.md` no longer lies.** Six entries claimed things that already exist (due
  reminders, batch completion/tagging, archive, cross-machine notices, external ingest) — they
  moved to *Landed* with the function that proves each one, and *Next* is now ordered by value
  against effort with a "today" line per item.
- **`/review` has route tests**: a rejected claim reopens and drops its completion record,
  answering twice is a 400 rather than a silent success, an unknown id is a 404.
- **The review state is photographed** — a fifth scenario (`panel-review.png`) in the same
  harness as the others, asserted by `check:render` and indexed in both READMEs.
- **Bulk confirm in the review view**: selecting several finished-by-agent rows and confirming
  them in one go, since assigning is not what that view is for.

## [0.7.1] — 2026-10-20

Documentation for the one piece of layout that cannot be "cleaned up".

- **`docs/DESIGN.md` now records why the wide-screen detail card is `position: fixed`**, with the
  measurements from the failed attempts (an absolute card came out 348×3051 at 1440; container
  queries make the panel the containing block for fixed descendants), the real cause (the panel
  scrolls with the host page, not `.gt-groups`), and the rules for changing it safely.
- `/api/global-todo/review` added to both README route tables (it shipped in 0.7.0 without its
  row).

## [0.7.0] — 2026-10-20

An agent's "done" becomes a claim a person confirms, instead of a fact.

- **Completing as an agent now leaves a review mark.** `todo.review = { pending, at, by }` is set
  by the model whenever the actor is `agent` (both `setStatus … done` and the completion path the
  tools use); a person finishing something sets none, and anything that leaves `done` clears it.
- **`POST /api/global-todo/review`** answers it: `confirm` keeps the todo finished and drops the
  mark, `reject` puts it back on the list with the completion record removed — "not actually done"
  is the only honest reading of a rejected claim. Answering twice is refused, not silently
  accepted.
- **The panel shows it**: a `待确认` chip on the row, a `待确认` filter that is the done list
  narrowed to pending marks, and `确认完成` / `退回清单` in the row menu. `counts.review` drives the
  chip and the filter.
- **Agents see it too**: `presentTodo` carries `review`, so an agent can tell that its completion
  is still waiting rather than assuming it landed.
- Two new model tests cover the rule (agent vs person, confirm vs reject, no double answers).

## [0.6.8] — 2026-10-20

Every conditional state now has a baseline image, and the harness refuses to render a blank
one.

- **Four new preview scenarios**: empty list, filter with no match, inbox, and a due reminder.
  `tools/preview.mjs` grew a `SCENARIOS` table the fake fetch reads, so a state that used to be
  reachable only by clicking can be rendered and photographed like any other.
- **`npm run screenshots` writes eight images** (list, detail, selection, settings + the four
  above). Both READMEs index them in a state table instead of embedding all eight.
- **`npm run check:render` asserts each state's marker** (`记第一条`, `清除筛选`, the inbox
  explanation, the reminder title), so a regression shows up as a failing check rather than a
  silently blank picture.

## [0.6.7] — 2026-10-20

Copy safety, and the last orphan of the old footer.

- **A test now guards the dictionaries.** `test/locale.test.mjs` reads them as source text
  (a duplicate key is legal JavaScript and invisible at runtime) and fails on: a key defined
  twice, a key present in one language and missing in the other, full-width punctuation inside
  English copy, and a literal `t('…')` key that does not exist. It immediately found a real
  duplicate — `select.clear` — the same class of bug that shipped "more fields" on the overflow
  menu.
- **The duplicate is fixed properly**: the selection bar clears with its own key (`清空`/`Clear`)
  while the pick toggle and the two ask-bars share `清除`/`取消`.
- **Keyboard shortcuts get a home.** The hints left the footer in 0.6.0 and only survived in the
  empty state; they now open from `⋯ → Keyboard shortcuts` as a small card with `kbd` chips, and
  Escape closes it before anything else.

## [0.6.6] — 2026-10-20

Both forms now look like forms.

- **Add form** gets real labels and a hint under each field instead of placeholder-only inputs
  (a placeholder vanishes the moment you type, so it can never carry a rule), and the expanded
  area is separated from the title row by a hairline.
- **Detail editor** gets the same treatment: labelled Title / Priority / Due / Description rows.
- **The 340px detail card no longer fights its own grid.** Meta rows stack to one column inside
  the card, attachments wrap to their own lines, and the raw path is dropped there because the
  card cannot show it next to two buttons — the title still carries it as a tooltip.

## [0.6.5] — 2026-10-20

The three loose ends the spec called out but the earlier passes left behind.

- **Five type sizes, for real.** 12.5/11.5/10.5 collapse into 12 and 11, so the panel now uses
  exactly 20 / 14 / 13 / 12 / 11 — one ladder instead of eight near-identical steps.
- **Group actions move behind one kebab.** `Collect` and `Exempt` stop competing with the group
  title; an exemption keeps a small always-visible mute mark (it is a state, not an action) and
  the menu states both intents in words (`Collect from this conversation`, `Mute this workspace`).
- **Escape closes the innermost layer.** Settings, then the add form, then the open row — and a
  click outside the settings card dismisses it, matching every other popover. The gear toggles.

## [0.6.4] — 2026-10-20

The settings panel, rebuilt as an inspector instead of a stack of labelled rows.

- **Header and footer, finally.** A title row with a close button, three labelled groups divided
  by hairlines, and a save row pinned at the bottom — the token field no longer pushes the save
  buttons into the middle of the form with a field stranded beneath them.
- **Every field says what it does.** Help text sits under each label (`settings.*Hint`) rather than
  being implied by the label; the label-and-control grid keeps number inputs aligned at a fixed
  76px right-aligned box.
- **Ingest fields dim when ingest is off**, and `New token` becomes a quiet text link on the token
  label row (`Rotate token`) instead of a third equal-weight button.
- **About section** shows the data file and version on labelled rows; the card sizes to its content
  and scrolls internally when the window is short.
- `npm run screenshots` now also photographs a settings variant, so the README image is
  reproducible instead of hand-made.

## [0.6.3] — 2026-10-20

States that were still speaking to nobody.

- **The selection bar has one primary action.** Count and 全选/清空 sit on the left, `Assign` is
  the only filled button, `Complete`/`Archive`/tag stay quiet, and the ambiguous `Done` becomes an
  icon-only exit (it read as a second `Complete`).
- **The inbox explains itself**, and an empty filter now offers `Clear filter` instead of dead air.
- **The reminder bar says which set it is.** Copy moves to `Dismiss all` and the bar carries a note
  that these reached their reminder time, unlike Overdue.
- **Selection bar is sticky and 36px tall**, so the batch actions stay reachable while scrolling.

## [0.6.2] — 2026-10-20

The narrow-width details the spec called for after the two-column work.

- **Grouping becomes a dropdown when the column is narrow.** The three segmented buttons collapse
  into one `select` (Conversation / Time / Level) below 960px, so the toolbar stops taking a row
  for grouping at the width where rows are already tight.
- **The inbox explains itself.** Opening the inbox view now leads with one line: items were written
  by external sources or the agent and only join the list after confirmation.
- **Toasts are anchored to the panel.** `position: absolute` on the panel root instead of `fixed`
  against the viewport, so a notice appears above the list rather than at the bottom of the window.

## [0.6.1] — 2026-10-20

The follow-up pass from the design spec: the breakpoint now follows the panel, not the window,
and the form stops competing with itself.

- **Panel-measured breakpoint.** A `ResizeObserver` on the column sets `data-wide`; the detail card
  becomes a right-hand card only when the column itself is at least 960px. At 1100 the detail now
  expands inline under its row instead of squeezing the list into a 416px strip.
- **Inline detail stops repeating itself.** The card title is hidden in inline mode (the row title
  is directly above it) and keeps only the close affordance.
- **Add form.** The header action turns into an icon-only close while the form is open, so there is
  one `+ Add` on screen; the form orders 更多字段 before 添加, matching the spec.
- **Rows are 72px tall** at minimum, matching the spec's rhythm, and the detail/card radius is 10px.
- Dark theme verified against the real host: layer-2 rows, overlay inspector and ghost-active
  selected states all resolve correctly.

## [0.6.0] — 2026-10-20

A design pass over the whole panel: one list, fewer competing controls, one type scale.

- **The layout is a column, not a wrapping row.** `.gt-root`/`.gt-inner` gained `min-width: 0` so the
  column shrinks with its slot instead of overflowing at 1280 and 1100; the header wraps its actions
  and the toolbar is two semantic rows (filter/search above, context above the list). The working
  directory, handoff target and browse controls move behind a single Context toggle, collapsed by
  default.
- **Five type sizes and one weight scale.** 20/28 panel title, 14/22 row title, 13/20 controls and
  body, 12/18 metadata and section labels, 11.5 mono for paths. Buttons, inputs and tabs share a
  28px control height; the settings card is a 340px floating inspector (fixed, mutually exclusive
  with the detail card) instead of an in-flow block that pushed the list down.
- **Rows read top-down.** The title opens the detail (the kebab remains as a redundant door); the
  dispatch button is a quiet action instead of an outlined primary; metadata loses the origin path
  and the stray separator (CSS-generated dots), and tags cap at four. Group-level priority hides
  while the group is expanded, where every row already shows it.
- **Copy and states.** Full-width colons no longer leak into the English UI, `1 items` is fixed,
  priority chips say Urgent/High/Normal/Low instead of P-codes, the empty state has a primary
  action, the error banner can be dismissed, and the reminder bar keeps its accent on a 2px edge
  (amber text failed contrast). The footer's store path and version move into Settings → About.

## [0.5.3] — 2026-10-20

Settings a person can reach, and reminders that behave like reminders.

- **A settings popover.** Reminders and the external ingest door were both API-only; the header
  now opens a small panel for the reminder switch, the lead time, the ingest switch, the token
  (generate a fresh one in place; leave blank to keep the current) and the inbox confidence
  threshold. The token still never comes back from the host.
- **Reminders gained a lead time and a switch.** remindersEnabled and reminderLeadMinutes live in
  settings; the host sweep reads them each tick, announces at dueAt minus lead, and clears the due
  list when reminders are off.
- **Browser notifications are opt-in.** When the panel is open and a new deadline becomes due, it
  fires a system notification if permission was granted; otherwise the due bar offers to ask for
  permission. The notification is a bonus — the bar is the source of truth.

# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.2] — 2026-10-19

Three things the leaders in this category do that we did not.

- **Deadlines now say something.** A 30-second host sweep finds active records whose `dueAt` has
  passed and that were not announced yet; the panel shows a due bar, clicking an item opens it,
  and acknowledging clears it. The announced set lives in memory, so a restart re-announces an
  unacknowledged deadline once — the offline catch-up a reminder should have. A postponed
  deadline is a new reminder; an announced one stays quiet.
- **Readable numbers: `#42`.** Records get a stable, human-facing sequence number assigned on
  create and backfilled in creation order for legacy files; deleting #1 does not renumber #2. It
  shows in the panel meta, in tool output and in the list line, so "把 #42 交给 Agent" means the
  same thing to both sides.
- **Import previews before writing.** The panel runs a dry run first and shows 新增/更新 counts
  with a confirm button; a wrong file can no longer overwrite by mis-click. The preview is also
  available as `dryRun` on the route.
## [0.5.1] — 2026-10-19

The last two loose ends from the D4 audit.

- **The idle window is editable where the switch is.** It was already in the settings file and
  the API; now the panel has a number field next to 自动获取, writing on blur so typing 1 on the
  way to 120 does not save 1.
- **The inbox can be worked in batches.** In the inbox view, the selection bar offers 确认
  (removes the inbox mark) and 丢弃 (archives and removes it) instead of complete/archive, which
  do not mean anything for records nobody has confirmed yet.
## [0.5.0] — 2026-10-19

The last two pieces of the automatic-capture plan: an external door, and somewhere for its
uncertain items to wait.

- **`POST /ingest` is the only external entrance.** It is closed until `ingestEnabled` is true
  and a token is set; the token is compared in constant time, never returned by `/health`, and
  the settings file is chmod 600 because it may hold it. Every item must name a source
  (`mail` / `notification` / `announcement`) and a confidence, so nothing anonymous lands in the
  list.
- **Low-confidence items wait in an inbox instead of joining the list.** Below
  `ingestConfirmBelow` (default 0.8) a record is tagged `inbox`; the panel shows an inbox filter
  chip, a 待确认 badge, and 确认 / 丢弃 in the row menu. Confirming only removes the mark;
  discarding archives it. A weekly sweep archives inbox records nobody confirmed in seven days,
  so the inbox cannot become a second list.
- Items still pass the same dedupe gate as `global_todo_capture`; provenance stays visible as a
  `source:<kind>` tag after confirmation.
## [0.4.7] — 2026-10-19

Verified against the running GUI this time, with measured numbers instead of arithmetic.

- **The card no longer overlaps the list by its own padding.** `width: 360px` was applied
  content-box, so the card was 394px wide while the list reserved 380px — a 14px overlap that
  only showed up in a live box measurement. It is `box-sizing: border-box` now (990–1350 against
  a list ending at 970 at 1440×900).
- **Its vertical brackets come from the list, not the panel.** The panel fills the window, so
  measuring its bottom put the card over the footer; the anchors now come from `.gt-groups`
  (top + 10) and its bottom (+ 8 gap above the footer).
## [0.4.6] — 2026-10-19

The card existed; where it landed depended on a viewport assumption that the real shell does not
honour.

- **The detail card is measured from the panel, not from `50vw`.** In the GUI the plugin slot does
  not fill the window, so the viewport-derived right edge put the card on top of the list; the card
  now measures `.gt-inner` on open, on window resize and on a slot resize (sidebar collapse), and
  positions itself from that rectangle. The CSS fallback (used by the static previews, which are
  server-rendered and run no effects) assumes the centred 980px column.
## [0.4.5] — 2026-10-19

Polishing where the side detail sits, now that it exists.

- **The card is bracketed between the toolbar and the footer**, so it no longer covers the dir
  controls or the store line; the toolbar keeps its full width and only the list gives way; the
  card scrolls as one column instead of pushing the footer around. Same CSS-only mechanism, no
  markup change.
## [0.4.4] — 2026-10-19

Opening a todo on a wide screen used to push the list down and leave half the window unused.

- **The open row's detail is now a card beside the list**, above a 1100px viewport: it sits at
  the panel's right edge, the list keeps its own column, and the card scrolls on its own. Narrow
  windows keep the familiar inline expansion. The change is CSS-only over the existing markup —
  `.gt-root[data-wide-detail]` plus one media query — so there is still exactly one detail
  implementation; a second wide-screen render path would drift from the inline one at the first
  field change.
## [0.4.3] — 2026-10-19

The list is meant to live in a synced folder; a change from another machine should not be
something you find out about a day later.

- **A file changed elsewhere is counted and reported.** The store keeps an `mtimeMs:size`
  fingerprint of the file as this process last read or wrote it; a read that disagrees with it
  increments `externalChanges` (once per change, not once per poll) and records
  `lastExternalAt`, both surfaced through `/health.store`. The panel turns a new count into a
  one-line notice. Reads still trust a file that parses — this process cannot merge two writers'
  intent — but the person can see that it happened.
## [0.4.2] — 2026-10-19

Noise is the failure mode that matters for a list other people are asked to trust.

- **Capture decides with a gate, not a title comparison.** The old check compared normalized
  titles exactly against active rows, which missed the ordinary case — same errand, different
  wording — and happily re-admitted something finished yesterday. `lib/capture.js` now refuses an
  item when its normalized title matches a live row, when a close paraphrase (Dice over character
  bigrams, 0.8) appears within 72 hours, or when the same errand was finished in the last 7 days.
  Archived and cancelled rows are set-aside history and do not block a new one; every refusal
  carries its reason in `skipped[]`.
## [0.4.1] — 2026-10-19

The half-finished half: the selection could only be assigned, and the only way to get a record out
of the list was to delete it. Both are now actions of their own.

- **A selection can be completed, archived and tagged.** `POST /bulk` applies one change across the
  picked rows, and the selection bar gained 完成 / 归档 / a tag field. Each record still goes through
  the same validation and activity trail as a single edit; an id that no longer exists is reported
  in `unmatched` rather than failing the whole batch, because a selection is a human gesture and one
  stale row must not discard the other nine.

- **Archive instead of delete.** `archived` joined the statuses, so a finished-or-abandoned record can
  leave the active view without losing its history. The panel offers 归档 / 取消归档 in the row menu,
  the filter chip appears only once something is archived, and `global_todo_update` now accepts
  `status` at all — before this, marking something in progress required the tool named
  `global_todo_done`, which is exactly the kind of name/capability mismatch that makes a model misuse
  a tool.

Still deliberately out of scope for this release: the wide two-column detail layout, and the
cross-machine conflict check — both deserve their own pass rather than riding along with a data-model
change.
## [0.4.0] — 2026-10-19

The first release after the plugin was listed in a community catalog. It is a reliability
release: the features that already existed now tell the truth — a sort that honours every level,
a page that says it was cut, a language setting that applies, and an automatic collector that can
explain itself and survives a failed question.

- **An unknown working directory is a reason not to ask.** The exemption is keyed on where a
  conversation works; a place nobody can name cannot be checked against it, and asking there would
  volunteer a question in a workspace somebody may well have excluded. The decision now reports
  `unknown-dir` and stays quiet, and the panel's switch tooltip says so. The cost is a conversation
  whose cwd the Host never reported, which the event tracker normally supplies on its first message.

- **The automatic collect switch shows the last decision.** `/health` now reports the full decision
  list, so the switch's tooltip can say *why* nothing has happened — not quiet long enough, waiting
  for you, cooling down, retrying, or an exempt workspace — together with how many candidates are
  waiting and how many are due.

- **The automatic collect switch can explain itself.** The decision layer knew why a conversation
  was skipped — switched off, exempt, not quiet yet, waiting for a person, cooling down — and the
  timer threw that reason away, so `/health` could report `enabled: true` while nothing ever
  happened and give no way to tell why. The whole decision list is reported now, with the last one,
  the number of waiting candidates, and in-memory counters for asked / succeeded / failed / dropped.
  The settings file also reports how it loaded (`file` / `missing` / `corrupt`): "off because
  somebody turned it off" and "off because the file was unreadable" used to look identical.

- **A failed question no longer silences a conversation.** The cooldown was booked before the ask
  and survived a failed request, so `awaiting-human` kept that conversation quiet until a person
  happened to speak again — one transient resume failure turned the feature off for that
  conversation, permanently and invisibly. A failure now releases the booking and schedules a
  bounded retry (1 / 5 / 25 minutes, three attempts) before dropping the candidate with the reason
  recorded. The ask is bounded too: an `agents.resume` that never settles now times out after ten
  seconds instead of leaving the global `asking` flag set and silencing every conversation.

- **A priority sort that put `urgent` last.** The rank table was written when there were three
  levels, and adding a fourth did not touch it: the comparator read `undefined` for `urgent` and
  produced `NaN`, so `sort=priority` (and the panel's level grouping) moved P0 to the bottom.
  Every level now has a rank, and the test names all four in order.

- **The list stopped at 200 without saying so.** `/list` cut the page at a fixed limit while
  `counts` was computed over the whole file, so a list of 350 showed "350 open" above 200 rows.
  The reply now carries `matched` (before the cut) and `truncated`, the panel prints "showing the
  first N of M", and `global_todo_list` tells the model the same thing instead of letting it
  reason about a page as if it were the whole set.

- **The panel described the quiet window with the cooldown number.** The hint said "quiet for
  {n} minutes" while `{n}` was `cooldownMinutes`; the gate it describes is `idleMinutes`, and the
  two only looked identical because both default to 30. A hint that lies once the value is
  changed is worse than no hint.

- **Switching the interface language did nothing.** `resolveLang` read `locale` / `id` / `language`
  / `current` from the locale snapshot, but the snapshot carries `active`; the value was never
  found and the panel always fell back to `navigator.language`. It reads `active` first now, and
  the unused `workspaces` client dependency is gone.

- **The English panel was partly Chinese.** Seventeen keys — the whole `note.*` and `completion.*`
  groups, plus `link.missing`, `search.hint` and `detail.notes` — existed only in the Chinese
  dictionary and silently fell back; `meta.completed` was Chinese in the English table as well.
  Both tables now carry the same 186 keys, guarded by a test that also refuses a Chinese value in
  the English one.

- **Two empty states, one wrong.** The panel decided between "no todos yet" and "nothing in this
  filter" by looking at the current filter, so "all" with a search term and an empty list showed
  the wrong sentence. The decision now uses the list's real size and whether a search is active.

- **Opening a row near the bottom did nothing visible.** The detail expanded below the viewport;
  the row now scrolls into view when it opens.

- **The no-literal-colours test was checking fourteen characters.** It sliced from `const CSS =`
  to the first `.gt-root` inside the stylesheet, so it never inspected a colour. The slice now
  runs to the end of the template, which makes the guard real — and the theme-token rule is the
  one thing that keeps dark mode working.

- **Documentation that had drifted from the tree.** Both READMEs gained the five routes they were
  missing (`note`, `dirs`, `settings`, `assign`, `diagnostics`); `docs/DESIGN.md` records the four
  fields and two activity kinds added since the table was written; `cordis.patch.yml` names
  `guidance` and `browseRoot`, which a wholesale `config` override would otherwise drop;
  `docs/ROADMAP.md` cites files and functions instead of line numbers that had moved by dozens of
  lines.

- **The contribution terms are written down.** MIT in, MIT out — no CLA, no copyright assignment —
  so a future patch cannot quietly stay its author's property and block a license change years
  later. The READMEs also say plainly that this is a community plugin, not a DeepSeek project.

## [0.3.2] — 2026-10-19

No code change. `0.3.1` was published to npm by hand, so it carries no provenance attestation;
this release republishes the same source tree through the repository's `publish.yml` workflow,
which authenticates with OIDC (Trusted Publishing) instead of a token. From here on a release is
a tag: npm signs the attestation that ties the tarball to this commit and this workflow.

## [0.3.1] — 2026-10-17

A compatibility release rather than a feature one: DeepSeek Harness moved to `0.2.1-rc.2`, and
the plugin needed no code change to follow it — but three of its own notes described the old
Host, and a note that is out of date is what the next change gets planned around.

### Changed

- **Verified against DSH `0.2.1-rc.2`, and the picker notes now say what is true.** Nothing in
  the plugin had to change: the tool schemas still pass the Host's own validator, every service
  it injects is still there, and the client half touches only `slots` / `locale` / `effect` /
  `uiWorkspace`, whose contract did not move. What moved is the Host — 0.2.1 mounts its own
  directory picker, so the panel's `选择` is now the shell's native dialog and the built-in
  browser is a fallback rather than the normal case. Three comments and one notice said
  otherwise and have been corrected: a note that still claims a capability is missing is worse
  than no note, because the next reader plans around it.

## [0.3.0] — 2026-10-17

The round after 0.2.0: `/health` grew counters and a JSON export/import round trip, an agent
gained an honest way to reopen a todo it had finished by mistake, and automatic collect learned
both when to shut up — one question per message a person wrote — and where never to speak at all,
a workspace somebody exempted. The quiet auto-close from the middle of that round was removed
again the same night it shipped; the reason is written down in `DESIGN.md`.

### Added

- **`/health` now reports what the plugin has been doing.** In-process counters for the list
  (`created`, `removed`, `restored`, `imports`, `noted`, `changes`, `size`, `peak`) and for
  hand-offs (`attempts`, `ok`, `failed`, `byMode`, `successRate`), plus a per-tool call count that
  includes failures. The existing fields are untouched; `metrics` is `null` when the plugin is
  mounted without a store. Deliberately **in-memory**: it describes this process, and a counter
  that survives a restart is a second source of truth for facts the store already owns.
- **The list can be exported and imported as JSON.** `GET /export` returns the store's own
  document — not the read view, so the runtime annotations (`missing`, `sessionDir`) are absent —
  and `POST /import` accepts it back with `replace` or `merge` semantics (`merge` overwrites by id
  and appends new ones). A single unreadable record fails the whole request with a 400 rather than
  writing half of it. The panel gained 导出 / 导入 buttons; the import path defaults to `merge` so
  choosing the wrong file cannot empty the list.
- The tool count in the docs now matches the tree: **ten** `global_todo_*` tools
  (`add`, `capture`, `list`, `get`, `update`, `link`, `note`, `done`, `reopen`, `remove`), the
  same list `/health.tools.registered` reports. `ROADMAP.md` was re-audited against the code and
  now separates what has landed (with `file:line` citations) from what has not.
- **`global_todo_reopen` gives a wrongly-finished todo an honest way back.** It does exactly
  one thing — `done` / `cancelled` → `open` — records the act as the agent's (with an optional
  `reason` in the activity trail) and **refuses** an item that was never finished, instead of
  reporting a repair that did not happen. Until now the only agent-side path was `status` on
  `global_todo_done`, i.e. a capability filed under the tool whose name says the opposite, so a
  data repair reached for the HTTP route instead — and was filed as the person's work.
- **A workspace can be exempted from automatic collect.** The `Exempt` action on a conversation's
  group header takes that conversation's whole **working directory** out of scope, and
  `/health.settings` reports the list so the panel can show which places are out. It is keyed on
  the directory rather than on a session id because the conversations that need it are the ones a
  machine drives — a chat companion's room — and such a session is recreated with a new id when it
  restarts, so an id-keyed exemption would quietly stop applying. Subdirectories count; a shared
  prefix does not, and a conversation whose directory nobody reported is not treated as exempt.
  The directory is remembered from the conversation's own events rather than looked up when the
  timer runs, because these conversations are idle most of the time and an idle conversation is
  one the Host may have unloaded — where a live lookup answers `''`, and the exemption would stop
  applying to exactly the conversations it exists for.

### Fixed

- **The panel's `/update` and `/status` routes no longer need a lie to accept a write.** Both
  hardcoded `by: 'human'`, so a script repairing data on an agent's behalf filed the change as
  the person's own — the four reopens from the mis-close repair are recorded that way, and the
  only thing saying otherwise was a sentence in a note. Both routes now take an explicit
  `by: 'agent'` and still default to `human`; any other value is a `400`, because quietly
  folding a typo into `human` is the same lie with better manners.

- **Automatic collect no longer asks the same conversation over and over.** The question the plugin
  sends *is* a message in the conversation, so it restarted the plugin's own quiet clock, and the
  answer to it ended a clean turn — which put the same conversation straight back in the queue. With
  `cooldownMinutes` on the same half hour as `idleMinutes`, the cooldown had always expired by the
  time the quiet window opened, so one conversation was asked every half hour, all night, with
  nobody there. A conversation is now asked **once per message a person wrote in it**: only
  `source.kind === 'user'` re-arms it, and the plugin's own traffic never does. A restarted Host has
  forgotten the timestamps and so stays quiet, which is the direction to fail in.

- **A quiet conversation no longer has its open todos closed for it.** Yesterday's helper read
  "this conversation has gone quiet" as "its work is finished" and closed every open todo that
  conversation had written, under a template summary. On its first night it closed eight that were
  not finished — one waiting on a person, one waiting on an event that had not happened yet — and
  the only thing that told them apart was that summary, because there was no evidence behind it.
  The signal is not weak, it points the wrong way: a conversation falls quiet *because* it is
  waiting, so the items that matter most are the ones it gets wrong. Only paths that carry evidence
  close a todo now — the agent's own `global_todo_done`, the hand-off watcher, or a person in the
  panel — and the module that held the heuristic is gone.

## [0.2.0] — 2026-10-15

The first published release. 0.1.0 was cut in the repository but never reached a
registry, so this is the version to install.

### Fixed

- **A settings write that landed during startup was silently undone.** The Host reads
  `settings.json` without awaiting the read — it cannot block its own mount on a file — and that
  read replaces the whole settings state. A panel toggle, or a cooldown booking from an
  automatic ask, that arrived while the read was still in flight was therefore overwritten by
  the file that read had just loaded. Writes now wait for the startup read to finish.
- **The diagnostics log is trimmed without ever being seen empty.** The bound was enforced by
  rewriting `client-errors.log` in place, and `writeFile` truncates its target before it writes,
  so a reader that landed in that window got 0 bytes — the CI reader that expected the newest
  report got `''`. The trim now writes a sibling file and renames it over the log, which is
  atomic, and a failed trim leaves no litter beside the log.

### Fixed

- **The hand-off picker now mirrors the shell's own visibility rule.** It was offering
  conversations the sidebar deliberately hides: **subagent children** (`origin === 'subagent'`),
  **blank sessions** that are not the one in front of the user, and archived sessions whose
  archived set came from a source the picker read too narrowly. The rule is copied from
  `sessionVisible` in the shipped workspace package — the only authority on it — including its one
  exception: a blank session *is* offered while it is the current one. The picker also reports the
  shape of the session snapshot it sees to `/health.clientErrors` once per mount, because a preview
  fixture written by the same hand as the filter can only ever confirm itself.

- **A long working directory no longer breaks its own label.** `工作目录：` is a flex child of the
  directory pill, so when the row overflowed it shrank and wrapped mid-word — and the third
  button (`浏览`) was enough to push it over. Only the path yields now: it already ellipsises,
  while the label, the hint and the buttons keep their size.

### Added

- **A folder browser, because the shell's picker is not always mounted.** `uiWorkspace.pickDirectory()`
  delegates to a directory-picking Remote namespace that this deployment does not have, so it
  throws instead of opening anything (the panel had been reduced to asking you to type a path).
  The Host now serves `GET /api/global-todo/dirs` — visible sub-folders, sorted, capped, with the
  parent — and `选择` walks it as a real picker (`浏览`: current path, `上一级`, folder buttons,
  `用这个目录`). The path field stays for pasting, and the failure is still reported to
  `/health.clientErrors`.

### Changed

- **A quiet conversation has its finished work ticked off for it.** Asking an agent to close what
  it finished works most of the time, which is not the same as a tidy list — so when a conversation
  that *wrote* todos has been quiet for the idle window after a clean turn, the Host closes the ones
  it owns, with a summary saying why ("插件按「做完就划掉」结束了它写下的这条"), and it is reversible.
  It touches only that conversation's own todos, and it is deliberately independent of the
  automatic-collect switch: tidying is not the same feature as asking for more.
- **`/health` reports `idleMinutes`** (and the settings write echoes it). The rule in force has to
  be observable — a check that could not see it reported "not deployed" for code that was running.


- **Automatic collect now waits for quiet, instead of asking at every turn end.** That was the
  design mistake behind "too frequent": a session being worked in ends turns every few minutes, so
  the question arrived mid-work, repeatedly. A clean turn now only *marks* the conversation as a
  candidate and records **when it went quiet**; a one-minute timer asks when nothing has been said
  for `idleMinutes` (default **30**) — and any new message, or the start of a new turn, restarts
  that clock. Asking is also still gated on the conversation being the one the person is in, the
  turn having ended cleanly, and the per-session cooldown. Not knowing how long it has been quiet
  counts as "not yet" (fail closed).
- **Captured items are refined and merged rather than transcribed.** The capture prompt now asks
  for one entry per matter, merges scattered points into a single entry's description, targets
  "1–3 entries, not 8", and refuses to record what the list already has. The capture tool enforces
  the last part: an item whose normalised title matches an unfinished entry is skipped with
  「清单里已有同名的未完成条目」 instead of being registered again — which is how the list kept
  filling with near-duplicates.


- **A calmer panel.** The header had grown two rows of controls that said the same things
  twice: the three count chips *were* the status filter, and the add form sat open above the
  list forever. Now there are three rows with one job each — **title + summary + `添加`**,
  **filters · grouping · search** in a single row, then a quiet **context line** (working
  directory, hand-off target, `选择`, `自动获取`). Counts moved into the summary line as plain
  text, every "pick one of these" control uses one segmented style (chips are now only facts
  about a todo: tags, levels, notes), and the add form opens from `添加` instead of occupying
  the top of the list.

- **The test suite waits for results, not for the clock.** The remaining fixed sleeps
  (`settle()`, `setTimeout`) are gone: the auto-collect, restart and dispatch tests now poll for
  the state their assertions are about, with a bounded timeout that names what it waited for. A
  sleep is a test that reports on the machine, and one of them was already losing that race on
  the slower CI runner.
- **CI runs `actions/checkout@v7` and `actions/setup-node@v7`**, which are already on Node 24,
  so the Node 20 deprecation warnings are gone. Automatic npm caching is off explicitly: this
  plugin has no dependencies and no lockfile to cache.

- **The repository is publishable as it stands.** Two things stood between this tree and a
  public one. The machine-path guard in `scripts/check.mjs` only looked at the shipped halves,
  so a preview fixture, a test constant and a screenshot caption each carried the author's real
  home directory while the guard still reported `OK`; it now covers every committable file and
  allows exactly one placeholder, `/home/me/…`. And `publish.yml` asked Node 22.19 for npm
  10.9.3, which cannot do OIDC at all — trusted publishing needs npm 11.5.1 or later — so the
  job installs that floor before it publishes. The internal research reports left `docs/`, and
  the fixtures and screenshots were regenerated from the same neutral data.

## [0.1.0] — 2026-10-14

The first release: one JSON list a person and an agent both write to, eight agent tools, a
panel that hands work over and records how it finished.

### Fixed

- **「选择」工作目录不再以一条无解的错误结束.** `uiWorkspace.pickDirectory()` exists, but it
  delegates to a directory-picking **Remote namespace** that is not mounted in every
  deployment, where calling it throws a bare
  `Cannot read properties of undefined (reading 'directoryPicker')`. The panel now falls back
  to a **path field** (`手动填` → paste an absolute path → `使用`), says plainly why, and reports
  the throw to the Host diagnostics so it is visible in `/health.clientErrors` instead of only
  in someone's browser.
- **Both capture actions and the automatic-collect switch reported an error even though they
  worked.** The handlers ended with `void refresh()` — a function that does not exist — so a
  successful request was immediately followed by a `ReferenceError` that the handler's own catch
  turned into an error banner. The write had already landed, which is also why the switch appeared
  impossible to turn off: the panel's copy of the Host settings was only read at mount, so the chip
  never moved and the next click sent the same value again. Health is now refreshed on the poll and
  updated optimistically on write, and `void refresh()` is gone.
- **A guard against that class of bug**: `tools/scan-client-calls.mjs` scans the shipped client for
  calls to functions nobody defined (comments and strings removed first; destructuring, parameters
  and method shorthand recognised), wired into `npm run check` and covered by its own test. Every
  other check passes such a mistake, and the preview harness cannot see it — an error caught inside
  a handler only appears on a real re-render.
- **The toolbar's own "collect from this chat" button is gone.** The action lives on each
  conversation's group header, where its subject is unambiguous; a second copy in the toolbar only
  gave the wrong one to click.
- **The Host's own tooling is no longer locked out by the connection fence.** Deferring to the
  fence fixed LAN access but made *every* credential-less request a 401, because the fence
  authenticates browsers — so `curl`, scripts on the Host and other agents lost access to a list
  they are the main writers of. The fence now judges **browsers** (anything carrying a cookie or
  an `Origin`), while a local, credential-less caller is judged by the loopback rule — the guard
  that existed before the fence did. A fence that throws still fails closed, and a cross-site
  request is never rescued by the carve-out. `/health` reports `fence.localScriptsAdmitted`.

- **The panel works from the LAN and from a tunnel again.** The Host's connection fence was read
  once at mount time, when it can still be absent, so every request fell through to the plugin's
  own loopback check. That check is stricter than the Host's trusted-host list: a browser anywhere
  but the Host machine got `403 只接受本机请求` on **every** call — list, picker and both capture
  actions — while `curl` from the Host looked perfectly healthy. The fence is now resolved per
  request, its verdict is honoured verbatim, and `/health` reports which fence is actually in
  force so a silent downgrade cannot hide again.

### Added

- **`全选` in selection mode.** Tick everything the panel is currently showing (collapsed groups
  included — their todos are still what the user means), and the same control becomes
  `取消全选` once everything is selected.

- **Batch assignment (「一键分配」)**. Turn on 「选择」 in the toolbar, tick a few todos, and one
  click sends each of them to the best target available for it — **the conversation that wrote
  it**, then a conversation in the **same workspace** (a candidate the panel works out from its
  own recency and archive data, which the Host cannot see), then a **target you choose** for the
  rest. Those are an attempt order, not a preference: a target that cannot be loaded is the
  reason the next one exists. Whatever still has nowhere to go is reported back and offered a
  picker instead of being sent somewhere nobody chose, and one failure does not abort the batch.
- **An automatic collect switch** (panel chip `自动获取`, `POST /api/global-todo/settings`). When
  it is on, a conversation you are in that finishes a clean turn and has not been asked for a
  while is asked once whether anything needs following up. It is off until a person turns it on,
  the switch lives on the Host (so it works with the panel closed and is reported by `/health`),
  and every reason *not* to ask is explicit: an aborted/failed turn, a conversation nobody is in,
  a session asked inside the cooldown, or the feature being off. The cooldown is booked before
  the question is asked, so a repeated event or a failed request cannot turn into a loop.
- **Stronger proactive guidance in the system prompt.** The section now lists the concrete
  triggers for recording something on one's own initiative (a cross-conversation follow-up, "I'll
  do X then Y", a leftover step at the end of a turn), says plainly that asking the user whether
  to record it is wrong, and points at `global_todo_note` for reporting a blocker instead of
  rewriting the description.

### Changed

- **"Collect from this chat" lives on the conversation it collects from.** A global toolbar
  button could not say *which* conversation it meant, so the action now sits on each
  conversation's group header in the list (`抓取`), and asking a group to collect files the
  results under that conversation. The toolbar keeps a fallback, shown *only* when the
  conversation in front of the user has no group yet — otherwise there would be no way to
  collect from it.
- **Collecting from a conversation that is not running now resumes it** (the same rule a
  hand-off follows). It used to look the session up in the live registry and die on
  `undefined` for any conversation that was not currently loaded.

### Added

- **The hand-off picker shows the conversations you actually use, newest first.** Its order is
  the sidebar's own recency key (`updatedAt`), so the conversation you were last in is at the
  top and stale ones sink, and **archived conversations are left out entirely** — an archived
  conversation is not an answer to "where should this work go". Conversations that share a
  title get a short id suffix so two options can be told apart, and if the current target is no
  longer listed (archived since it was chosen) it is shown as `（已归档）` rather than silently
  displaying a different conversation as selected.
- **Progress notes** (`global_todo_note`, `POST /api/global-todo/note`): an append-only trail of
  who said what and when, capped per todo. An agent reporting "here is where I am stuck" no
  longer has to rewrite the user's description, and — like the other verdict tools — writing a
  note makes automatic completion stand down rather than contradict a stated blocker. The row
  shows the count, the detail shows the trail and a box to add one.
- **Dead attachments are flagged where you see them.** File attachments that no longer exist
  are marked red on the row and labelled in the detail. The flag is computed on read and never
  stored, so a file that comes back stops being flagged and a stale flag cannot outlive the
  problem.
- **Search syntax**: `tag:发布` / `#运维`, `is:overdue|active|due|open|doing|done`, `has:link`,
  `has:note`, `level:p0|p1|p2|p3`, plus free words, which are combined with AND and also match
  note text. A plain search still behaves exactly as before.
- **A new conversation is placed where the work lives.** A hand-off that opens a session now
  joins the workspace owning the conversation that wrote the todo (or the one it was handed
  from), and starts in that workspace's directory — so the agent and the sidebar agree
  instead of the session landing beside unrelated ones. The panel also lists the workspaces,
  so a new conversation can be aimed at one explicitly (`＋ new conversation · <workspace>`);
  a named workspace outranks the inherited one. Only when neither is known does the working
  directory decide.
- **A pre-commit credential audit inside `npm run check`**: the rule the project used to
  apply only to shipped files now runs over every file a commit would carry (51 of them,
  with the same exclusions `.gitignore` applies), and it asserts that the local artifacts
  (`node_modules/`, `preview/`, `todos.json`, backups) cannot reach a commit at all. A
  credential leaked in a test or a doc is exactly as leaked as one in `lib/`.
- **`npm run check:live`** (`tools/live-check.mjs`): verifies the wired Host rather than
  doubles — health surfaces, a delete → undo round trip compared field by field, and the
  `sessionAlive`/`sessionDir` a row needs to show whether its conversation is running. It
  cleans up its temporary record even when it fails, and stays out of `verify` because it
  needs a reachable Host.
- **Levels P0–P3.** `urgent` joins the existing three levels (`P0 紧急 / P1 高 / P2 常规 /
  P3 低`), so no migration is needed: `high`/`normal`/`low` stay valid and `normal` stays the
  default. The badge marks P0 in the error colour to separate it from P1.
- **`POST /api/global-todo/capture` and the panel's 「从本对话抓取」 button**: the panel
  injects a capture request into the conversation the user is in, which then records its
  follow-ups with `global_todo_capture`. It is a request for work, not a hand-off: nothing is
  recorded against a todo and no completion is expected.
- **Grouping dimensions.** The panel groups by `conversation` (default), `time` or `level`.
  Conversation mode merges everything one agent conversation submitted into a single entry
  that carries the count, collapsing it until asked — a list that several 「抓一下待办」 runs
  filled up stops reading as a wall of rows. Items with no source conversation gather under
  「手动添加」, and the row level (high / normal / low) is visible as a badge and as the
  highest level of a conversation group.
- **A render check** (`npm run check:render`, part of `verify`): the client half has no unit
  seam, so the generated panel HTML is asserted instead — merged conversations stay one
  entry, single-item ones keep their row, levels and all three grouping buttons render, and
  no literal colour leaks into the markup.
- **Automatic completion.** A handed-off session that closes its turn cleanly finishes its
  todo by itself: the closing assistant message becomes `completion.summary` and the files
  that turn changed become `completion.artifacts`. Two guards keep it honest — only a
  session this plugin just dispatched to is eligible, and `error` / `aborted` /
  `interrupted` turns leave the todo open. `lib/completion.js` watches `session/event`
  (`assistant/message`, `workspace/changes`, `turn/end`) and resolves file lists through
  the `workspaceChanges` recorder when an event does not carry them.
- `global_todo_done` accepts `summary` and `artifacts`, so an agent can write the record
  itself; the completion prompt asks for them, and "don't mark it done if you couldn't" is
  stated in the hand-off message.
- The panel renders the completion: 完成于 on the row, artifact chips next to the
  attachments, and a completion section in the detail.
- `global_todo_capture`: record a batch of todos in one call, with per-entry validation so
  one bad attachment does not lose the rest.
- Proactive-capture guidance in the system prompt: when the agent should record something
  on its own initiative, when it must not, and 「抓一下待办」 as the phrase that asks it to
  scan the conversation and capture a batch. The boundary is stated in the prompt too:
  record, never start work.
- `POST /api/global-todo/restore` and the panel's undo: a deleted todo comes back
  verbatim — same id, creation time, attachments and history — and a record whose id
  is taken is refused rather than merged.
- `sessionAlive` on every listed todo, derived from the live agent registry on read, so
  the panel can say 「会话在跑」 instead of 「已绑定会话」.
- `npm run preview`: renders the panel (and an opened detail view) to static HTML with
  no Host and no dependencies, for UI work and review.

### Fixed

- **The receipt's jump button did nothing.** Client services arrive through
  `ctx.inject([...])`, not `ctx.get(...)`: the directory marks `uiWorkspace` as a hard
  dependency for exactly that reason. It is now obtained by injection, and the button is
  only rendered when `openSession` really exists — a button that does nothing is worse than
  no button.
- **A hand-off still landed in the wrong conversation.** Inference about "the conversation
  you are in" was wrong twice, so it is no longer the mechanism: the toolbar now lists the
  conversations and the user picks one (`交给：[ 对话名 ▾ ]`). An explicit pick is sent with
  `authoritative: true`, which the Host honours verbatim; the list marks the conversation the
  Host would have chosen on its own, `自动` keeps the old behaviour, and a pick is remembered.
- **A hand-off pulled the next hand-off with it.** The "conversation you were last in" came
  from `api-session/activity`, which reports *any* user-authored durable message — and a
  hand-off is one: the plugin injects a user-role message into its target. So every dispatch
  moved "the current conversation" to the conversation it had just dispatched to, and the
  next click followed the previous click instead of the person. The tracker now reads the
  session log and keeps only `user/message` events whose `source.kind` is `user`, so model
  turns, tool results and plugin injections cannot move it. The id is also kept next to the
  data (`recent-session.json`), because the tracker lives in memory and this plugin restarts
  with the Host: an empty tracker falls back to the panel's stale guess, which is how a
  hand-off reached the wrong conversation. Covered by two smoke tests — the message sequence,
  and a restart that must not forget.
- **A hand-off could start work silently in another conversation.** The panel said nothing
  after a successful dispatch, so a person staring at the todo list saw "no reaction" while
  the agent in a different conversation was already working. The panel now names the target
  and offers to open it, and the pre-click label uses the conversation the Host will actually
  pick (`/health`'s recent-session answer) instead of the panel's own guess.
- **The panel's guess about "the conversation on screen" outranked the real one.** While the
  panel is the main view, its idea of the current session is whatever the view retained
  earlier — hours stale in practice, and it sent work to the wrong conversation. The activity
  feed (a real user message) now wins; a caller that genuinely knows — a button rendered
  inside a conversation — opts in with `authoritative: true`.
- **Auto-completion recorded an empty artifact list.** `workspace/changes` is not appended
  with `turn/end`: the recorder enqueues a turn-end snapshot and diff when the turn closes
  and announces the result in a later event. Completing on `turn/end` therefore always saw
  no files. The record is now written when that summary arrives, with a bounded wait so a
  turn that changed nothing still completes, and a new turn settles the previous wait.
- **A stated blocker was overwritten by an automatic "done".** Auto-completion now backs off
  when the agent used a verdict tool of its own (`global_todo_done`, `global_todo_update`,
  `global_todo_remove`) during the turn: an agent that says "this is blocked, here is why"
  must not be contradicted by a heuristic. Read-only tools (`list`, `get`) do not count.
- **「交给 Agent」 did not mean "hand it to the conversation I am in".** The default was
  `auto`, which reused the session an earlier click had created — so a second click sent the
  work back to that side conversation instead of the chat on screen, and the first click
  opened a session nobody asked for. The panel now defaults to `current`, shows the target
  before the click, and the Host resolves "current" from the `api-session/activity` feed
  (the conversation the user last wrote in), falling back to the conversation the todo was
  written from. `auto` now means bound → current → new, and an unresolvable target fails
  with a reason instead of silently creating a conversation.
- **A hand-off created sessions with no working directory.** `meta.cwd` was only set when
  `dispatchDir` was configured, so the Host filed the new sessions under `_no-cwd` and the
  agent inside them could do nothing. The directory is now resolved in order — what the
  caller names, the directory the todo was written from, the bound conversation's
  directory, then `dispatchDir` — and a hand-off with none of them is refused with an
  actionable message instead of quietly creating a dead session.
- A live conversation with no working directory is flagged on its row, and `auto` no longer
  reuses one: it opens a fresh session in a resolved directory instead, so a single click
  recovers a todo that was handed to a dead-end conversation.

### Added

- Every todo written through a tool records `originDir` and `originSessionId`, read from
  the calling agent in `execute(args, exec)`.
- The panel's 工作目录 control: follows the conversation you are in (read from the shell's
  `useSessions` state), or a directory you pick with the Host's picker — remembered across
  sessions and overridable per dispatch.
- **A hot reload kept the previous stylesheet.** The panel's `<style>` tag was reused
  when it already existed, so new markup ran against the old rules: class names the old
  stylesheet never knew rendered with no styles at all — a panel that looked "unchanged"
  while its code was already new. The tag is now replaced (and stamped with the build
  revision), with a bundle test for the reload path.
- **The agent tools were missing entirely.** Their output schemas used
  `type: ['string', 'null']`, which the Host's schema subset does not accept, so
  registration was rejected for all seven tools. Nullability is now `oneOf`, and
  `test/schema.test.mjs` plus the Host-validator step in `npm run check` keep the
  class of failure out.
- The `/health` payload reports the tool registration state, which is what surfaced
  the failure in a live Host.

### Changed

- Rows now keep `▶ 交给 Agent` visible at all times (hiding the only way to hand work to an
  agent behind a hover made a lone todo look inert), list the first attachments as chips
  (a link opens, a document copies its path, `+N` for the rest), and separate the meta line
  with `·`.
- Row cards use the raised surface and a heavier title, so the list keeps its structure in
  a light theme; the row action is an outline button instead of a filled one.
- Panel redesign: urgency grouping with collapsible sections, hover-revealed row actions
  behind a menu, count chips that double as filters, a search field with a `/` hint,
  attachment rows with 打开 / 复制路径, an inline edit section with a dirty-state save,
  and a footer that names the keyboard shortcuts.
- The word "attachment" now covers addresses and documents consistently in the UI.

### Added

- Global todo list persisted as one JSON file (`$DSH_HOME/global-todo/todos.json`
  by default), written atomically and serialized so the human and the agent can
  never lose each other's change.
- Creation time on every entry: `createdAt` is set once, never edited, and shown
  in the panel, in the tool output and in every dispatch prompt.
- Attachments as references — any number of documents (absolute paths) and
  addresses (http/https) per todo, with URL credentials refused; documents stay
  where they are instead of being copied into plugin storage.
- Seven agent tools: `global_todo_add`, `global_todo_list`, `global_todo_get`,
  `global_todo_update`, `global_todo_link`, `global_todo_done`,
  `global_todo_remove`.
- Web panel in the sidebar with quick add, filters, text search, a detail view
  showing the activity trail, and inline attachment editing.
- One-click hand-off to an agent session: `auto` (reuse the bound conversation,
  otherwise start one), `new`, `bound` and `current` modes, with the outcome —
  success or the reason for failure — recorded on the todo.
- HTTP API (`/api/global-todo/*`) fenced by the host connection fence, with a
  strict loopback fallback and real status codes.
- Optional-service degradation: with no `webServer`, `tools`, `agents` or
  `agentPresets` service, the plugin loses exactly that surface instead of
  failing to load.

[Unreleased]: https://github.com/LUgABeEEE/dsh-global-todo/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/LUgABeEEE/dsh-global-todo/releases/tag/v0.3.1
[0.3.0]: https://github.com/LUgABeEEE/dsh-global-todo/releases/tag/v0.3.0
[0.2.0]: https://github.com/LUgABeEEE/dsh-global-todo/releases/tag/v0.2.0
[0.1.0]: https://github.com/LUgABeEEE/dsh-global-todo/releases/tag/v0.1.0
