# Changelog

## 0.9.0 — 2026-12-24

批量群发改为并发投递：取消默认「每轮最多 5 封」和强制 30 秒间隔，名单容量提高到 5000 人以上。

- **不再设单轮小上限。** 新活动的 `maxPerRun` 默认为 `null`（不设上限），只在旧活动或显式要求时保留；后台批量泵每轮只开一个有限并发波次，波次结束立即续下一批，直到整份批准名单发完。仍只发送已由真人批准的整批草稿，取消、暂停、退避重试、每日额度和摘要绑定都没有放宽。
- **并发投递与连接池。** 账号新增 `limits.concurrency`（默认 16、可调 1–64）；同账号同时最多相应数量的 SMTP 发送，使用 Nodemailer 连接池复用登录/TLS。每个并发批次先持久化整波 `sending` 预留，再并行交给 SMTP，结束后统一落盘；崩溃时仍按原有规则把无法确认的 `sending` 标为不确定，绝不自动重发。已发送到「已发送」文件夹的 IMAP 复制改为独立后台队列，不占 SMTP 并发名额，失败仍审计。
- **名额与默认值。** 一次可添加最多 20,000 个收件人、单个活动最多 100,000 条消息；批量创建/发送请求体上限单独增至 32 MB。账号默认改为每日 20,000 次尝试、强制间隔 0 毫秒、并发 16；活动未指定的每日上限/间隔继承账号，仍只能比账号更严格。旧账号若保存的仍是旧默认值（每日 20、间隔 30 秒），启动时一次迁到新默认并审计；明确自定义过的值不覆盖。旧已批准活动的库内策略不重写，继续按当时批准的限制执行。
- **大名单审批展示。** 审批卡/摘要仍绑定全部草稿，但接口只返回前 20 封预览并附 `previewTotal`，避免 5000 人名单一次渲染 5000 封完整正文；面板提示已展示数量与总数。
- **验证。** 新增 `test/bulk-throughput.test.js`：覆盖默认无单轮上限、5000 名收件人整批批准与并发发送且无重复、旧默认迁移不覆盖自定义值、容量与非法策略拒绝，以及真实本机 SMTP 连接池的并发上限与复用。使用延迟 2 ms 的假 SMTP 测 5000 封全部提交服务器约 1.1 秒，最大并发 16（假传输，不代表真实邮箱服务的送达时间或商家限流）；不写盘基准约 1.2 秒，真实状态落盘基准约 13.6 秒。`npm test` **32 个文件、207 项全部通过**；仅自动化测试，没有在运行中的 Desktop 做实际界面走查，也没有用真实服务商发送 5000 封。是否能在 10 分钟内完成取决于服务商允许的并发、速率和网络。
- 包版本、锁文件、README、工具描述和双语 locale 同步到 **0.9.0**。

## 0.8.3 — 2026-12-24

概览「发信记录」里已经发完的活动也能直接回看每封发出内容了。

- **发信记录有「查看内容」入口。** 列表里已发送过邮件的活动会显示独立按钮；点开直接进入该活动并自动展开第一封已发送邮件的正文。行本身仍可点击进入活动明细，不会误触发送或再次批准。
- **逐封展开与收起。** 活动明细的消息列表新增「内容」列，保存了正文的邮件可点「查看」展开，再点「收起」；展开后显示收件人、主题、发送时间、保存的纯文本正文和附件文件名。正文只作为纯文本显示，不解析 HTML、不执行链接，也不调用发送逻辑。
- **详情接口返回已存正文。** `getCampaign({ includeMessages: true })` 与面板的 `campaigns/detail` 路由在每条消息上返回保存的 `body`（缺失时为 `null`），只读查看，不改变活动或消息状态；不带 `includeMessages` 的活动摘要仍不含消息列表。
- **验证。** 新增真实引擎与 jsdom 界面测试，覆盖已发正文与自定义末尾说明一致、详情路由携带正文、仅已发活动显示入口、从入口自动展开首封、纯文本显示、附件文件名、逐封切换与收起、概览主行仍能打开；相关真实路由与批量界面测试一并通过。`npm test` **31 个文件、202 项全部通过**；只做自动化测试，未在运行中的 Desktop 做实际界面或明暗主题走查。
- 包版本、锁文件与 README 同步到 **0.8.3**。

## 0.8.2 — 2026-12-24

不再默认追加「本邮件由 AI 助手自动处理并发送。」，也移除这句固定文案：末尾说明改为每个助手可选的**自定义话术**，默认关闭且默认留空。

- **默认不添加。** 助手设置里的「在邮件末尾追加自定义说明」默认不勾选，「末尾说明文字」没有预填句子；活动和回信正文只包含实际写的内容。勾选但未填写时，面板会停在表单并提示原因，引擎也拒绝该保存，不会偷偷塞入默认文字。
- **自定义并原样附在末尾。** 填写话术后勾选保存，启用的文字会原样附在活动正文和回信正文末尾；不经模板变量渲染，包含的 `{{...}}` 也保留原样，模型无法改写。取消勾选只会停用并保留已填文字；长度上限 1000 字符，首尾空白会去除。
- **旧设置和旧草稿。** 0.8.1 只保存了 `disclosure: true` 的助手升级后按关闭处理，直到主人填写自己的话术并明确启用。升级启动时只从**尚未批准的旧草稿**末尾移除由旧版自动追加的固定句；已批准、重试中和已发送的内容不改，主人模板里自己写的同样文字也不会被删。`settings/save` HTTP 路由同步接收 `disclosureText`。
- **验证与迁移提示。** 更新引擎、真实路由、批量渲染、回看快照与设置表单测试，覆盖默认关闭、旧值迁移、旧草稿清理、空文案拒绝、长度校验、自定义文案在回信与活动中的原样末尾、HTTP 往返及面板勾选／保存。`npm test` **30 个文件、200 项全部通过**；仅自动化测试，没有在运行中的 Desktop 做明暗主题实际走查。
- 包版本、锁文件、README 与功能对照表同步到 **0.8.2**。

## 0.8.1 — 2026-12-24

「最近邮件」列表里的每条记录都可以点「查看」或直接点这一行，打开之前发过的邮件正文，不再只有收件人和主题。收到的邮件也能展开查看原文；点开只是只读查看，不会标记已读、发信或改动记录。

- **发出内容的保存与回看。** 活动邮件按收件地址、类型、主题和发送时间定位到对应草稿，显示发送时的正文和活动附件文件名；新回复会额外在邮件日志里保存实际发出的完整正文（含开场白和 AI 披露说明）与附件文件名，自检邮件也保存正文。历史回复记录仍可回看 `replyBody`，但会注明最多 4000 字、可能不含开场白或披露说明。旧自检或对应来信已删除的回信没有正文可读，面板会说明原因并提示查看邮箱的「已发送」副本。
- **只读详情接口。** 新增 `POST /api/dotmail/messages/detail`（请求体 `{ id }`），转发到引擎的 `readMessage`；拒绝空 id，未知记录返回 404。详情接口不发送、不标已读、不删除。面板接口 `api.messageDetail` 与「最近邮件」行内的「查看／收起」按钮对接。
- **回归测试**：新增 `test/recent-view.test.js`，覆盖新旧活动邮件正文回看、新回复完整快照与旧回复退化、来信只读查看、删除来信后原因提示、自检正文、坏 id、HTTP 透传与面板点开／关闭。`npm test` **30 个文件、199 项全部通过**；只做了自动化验证，没有在运行中的 Desktop 里实际点击走查。
- 包版本、锁文件、README 与 locale 文案同步到 **0.8.1**。

## 0.8.0 — 2026-12-24

新增独立的「批量群发」页签：填一次模板和名单，点「批量发送」就为名单上的每个人各生成一封个性化邮件并整批确认，不再逐封点批准。原来的「写新邮件」继续保持逐封审阅；自动回信的规则和判定没有改动。

- **入口分开，互不拖累。** 撰写页、审批文案和 locale 都区分「写新邮件」与「批量群发」；批量页走单独的 `campaigns/batch-send` 路由，并把活动的 `approvalMode` 强制为 `batch`。生成前仍会检查模板变量、无效/重复地址、已退订或阻止的地址；被跳过的人和原因随结果显示，全部被跳过时自动取消空活动，不留下可误批准的草稿。
- **一次人工点击，整批一个摘要。** 新创建的 `approvalMode: "batch"` 活动带有版本标记并恢复为有效策略，审批清单包含该活动全部待批草稿；旧版本遗留的 `batch` 策略活动不会被升级唤醒去自动续发，仍按逐封模式等待新的真人请求；摘要绑定全部草稿、发件人、策略和附件哈希。任何一封内容或策略改变，整批批准失效。普通活动仍默认 `per_message`，一次批准只覆盖一封信。模型工具可以请求整批审批（问题卡预览前 20 封并注明总数），但批准必须由真人在面板或 DSH 审批界面作出；`per_message` 的批准标签也不能批准 `batch` 票据，反之亦然。
- **批准后按限额续发。** 新增后台批量续发：只推进已批准且到期的 `batch` 活动，继续遵守账号每日上限、发送间隔、暂停、重试与取消规则；不会碰逐封活动，也不会批准任何草稿。插件停止或邮箱暂停时不再续发。面板在活动运行时显示已批准/已提交服务器/跳过原因和进度，并定时刷新；整批隐藏多余的逐封确认框。若后来有人给该批量活动新增了草稿，新一轮仍会出现确认，并使用批量专用文案。
- **回归测试**：新增 `test/batch-send.test.js`、`test/batch-ui.test.js`，并补了工具审批路径与模式专属标签的测试；覆盖整批摘要失效、限额/间隔/暂停/取消、后台定时器启停与异常恢复、旧状态不会自动续发、HTTP 批量发送路由的跳过与失败清理、批量页签提交及结果反馈。`npm test` **29 个文件、193 项全部通过**，仅做自动化测试，没有在运行中的 Desktop 里做明暗主题实际走查。
- 文档、包描述、locale 与版本号同步到 **0.8.0**；`docs/DOTMAIL-PARITY.md` 中主动发信的条目补上批量入口。

## 0.7.5 — 2026-12-24

账号表单的邮箱地址示例改为跟着当前选中的邮箱服务走。此前示例写死为 `you@163.com`，选了「QQ 邮箱」后输入框里仍提示 163 的地址。

- 先选服务、再看示例：163 / 126 → `you@163.com`，QQ 邮箱 → `you@qq.com`，Gmail → `you@gmail.com`，Outlook → `you@outlook.com`，其他 / 自定义 → 中性的 `you@example.com`。
- 还没选服务时也是中性的 `you@example.com`；手动输入已知域名自动识别出服务后，示例随之更新。示例只是占位提示，不会改掉已输入的邮箱地址。
- 回归测试：账号表单测试新增各服务示例地址断言；`npm test` **178 项通过**。仅静态与 jsdom 交互验证，未在运行中 Desktop 里逐个点选确认。

## 0.7.4 — 2026-12-24

修面板实底按钮在白底/黑底间「翻色翻出看不见」的问题。根因在插件自己的 CSS，不是 DSH 主题：宿主的 `--dsw-alias-brand-primary` 在浅色是近黑（`#0f1115`）、深色是近白（`#f9fafb`），插件却在它上面写死了 `color:#fff`，深色模式下主按钮就成了白底白字。「添加邮箱账号」等实底按钮都走这个类。

- **主按钮改用宿主为实底按钮配好的一对 token**：背景 `--dsw-alias-button-primary-fill`，文字 `--dsw-alias-label-primary-foreground`（随主题取深色或浅色字）；悬停底色 `--dsw-alias-button-primary-hover`，不再对背景做 `brightness(1.06)`——那会把深色主题下本来就接近白色的底再推亮。
- **红色实底按钮和侧栏未读红点也同样处理**：改成 `label-primary-foreground`（浅色红底配浅字，深色红底配深字），不再固定白字。红底本身仍用宿主的 `--dsw-alias-state-error-primary`，未改红色语义。
- **回归测试**：在 `test/client-bundle.test.js` 新增一条样式断言，检查主按钮、悬停、危险按钮和红点都使用配对 token 且不再出现写死的 `color:#fff`；现在 **178 项通过**。只做了静态样式与对比度核对，**没有**在运行中的 Desktop 里切换明暗主题逐像素验证。
- 不改宿主主题，不新增监听或脚本；所有着色仍在插件自己的 `client.css` 内，靠宿主已有的主题变量切换。

## 0.7.3 — 2026-12-24

复核 0.7.2 时，拿「面板真正会走的路径」逐条实测，发现 160 条测试没覆盖到的几处真实故障。这次先补测试，再修。

- **「新来信先写草稿」真的能存下来了**：设置页调用的 `updateAssistantSettings` 校验了这个值却没写进存储，`listAssistants` 也不返回它，所以复选框每次刷新都是关的。现在保存、读取都带着它（`memory` 同理，且不再无视全局默认值）。
- **点一次「保存设置」不再清空「你的邮箱」**：同一个回显缺失，让面板把 `trustedSenders` 当成空数组写回，主人自己发来的信会被当成陌生人。现在 `listAssistants` 返回完整的一份，保存后抄送交办仍回全体。
- **补完规则，已经在等的信也会被处理**：保存一条启用的原则、把回复档从「全部等我确认」切到「只回我授权过的」、关掉「先写草稿」、调高自动回信日上限，都会按新设置重新看还在等回信（`needs_authority` / `manual` / `draft_only` 等）的旧信，并且只走原来那条 automatic-reply 判定（仍要命中原则、模型可用、额度足够）。不会重试已经发送或发送失败的（`send_failed` 可能服务器已经收下）；已经回答过的信即使状态行被改回「未读」也不会再发一封。收件箱新增「看看有没有现在可以回的」按钮（`POST /api/dotmail/tasks/reassess`），可手动重看；没打开任何一封时看全部等待中的信，打开了一封时只看这一封；开关本身也已重看，所以不点它也生效。每次重看写 `tasks_reassessed` 审计。
- **「只写草稿」对已有草稿同样有效**：之前只在刚收到信时读一次这个开关。现在它是一封信的持久决定——换设置、模型、多轮重看都不会让助手把草稿自动发出去；已有的草稿原样保留，不重复调用模型。只有你亲手解除（按钮会先确认）或自己写内容点「发送回信」才会发，人工发送前还会直接写明「这是你亲手写的内容，不会按助手原则再拦一次」。备注：**「新来信先写草稿」关掉时会自动发出此前因它压下的草稿**（仍须命中原则）；单封开关没有这样的全局重置，只有明确解除才释放。
- **模型被截断的回复不再当完整回信**：`finish.kind` 必须是 `stop`；`max-tokens`、`tool-calls`、没有 finish 的流都记 `COMPOSE_FAILED` 转人工。超过 6000 字符的完整回复也改为拒绝，不再静默截断成另一封信。
- **空正文原因与回信对象回到面板**：`readTask` 补回 `bodyNote` 与 `replyTo`，收件箱显示「没有可读的正文文字」的原因，并在回复框上方写清回信发给谁。
- **配置账号的第二道锁**：`upsertUiAccount` 也拒绝来自配置的账号 id（`ACCOUNT_ID_CONFLICT`），即使留下过同名面板记录也不能覆盖。
- **文案与状态**：`drafted` 从「待发送」改成「草稿已写，等你决定」；「只写草稿」的说明明确只拦助手自动发、不拦你亲手发；模型自检（`rule: null`）不再说「主人授权你直接回应」。
- **测试**：**177 通过**（新增 `test/review-regressions.test.js` 14 条、`test/review-ui.test.js` 3 条；后者用面板自己的 `apiFactory` 经过真实 HTTP handler 驱动真实设置表单与收件箱组件：勾 draft-first 保存后不丢地址、点重看按钮后旧信按原则发出、已在草稿箱的信仍可人工发送）。没有真实第三方邮箱投递或运行中 UI 的点击验证。

## 0.7.2 — 2026-12-24

「插入：收件人名字 / 收件人邮箱 / 其他信息」这三个按钮删了。它们占着正文编辑器的工具栏，每次写信都要看见，却只是往正文塞两个大括号——没用又让人以为是必填项。

- 写新邮件页的工具栏只剩「选择文件」和「预览效果」。
- 需要逐人替换时直接写 `{{收件人名字}}`、`{{收件人邮箱}}` 或自定义的 `{{餐厅}}`；用到时正文下方的「逐人替换」照常显示每人会收到什么。
- 没有写占位符的人不受影响，纯文本照发。

## 0.7.1 — 2026-12-22

写新邮件页点「收件人名字」，正文里掉出来的是 `{{name}}`——渲染器看得懂，人看不懂。它既像代码又没有任何说明，所以有人问「插了个 name 这是要干啥」。

- **插入的是中文占位符**：「收件人名字」插入 `{{收件人名字}}`，「收件人邮箱」插入 `{{收件人邮箱}}`，正文读起来就是句子。旧的 `{{name}}` / `{{email}}` 继续可用（包括手写模板），收件人自己真的有一个叫「收件人名字」的变量时以它为准。
- **正文下方多一条「逐人替换」**：列出这封里用到的每个占位符和它给第一位收件人的实际结果（`收件人名字 → 王小明`）；还没有收件人时直接说「第一个收件人还没填」。不用点预览也知道那个括号会被换成什么。
- **自定义变量可以是中文**：`{{餐厅}}`、`餐厅=青禾小馆` 都能用；变量名规则放宽为「字母/数字/汉字，可带 - 和 _」，仍然是字面、不执行任何东西。
- 文案同步：正文占位提示不再说「插入名字」，并补了 `{{收件人名字}}` 的例子。
- 测试：**160 pass**（引擎 1 条：中文占位符与中文自定义变量逐人渲染、旧英文占位符仍可用、缺名字仍然拒绝；面板 2 条：点按钮插入的是中文占位符且说明条跟随收件人更新、收件人行接受中文变量名并报错非法键）。

## 0.7.0 — 2026-12-22

0.6.0 把「退订立刻拉黑」改成「等你决定」，却把已经排好的信留在队列里：有人写了「退订」，在你点下拉黑之前，这些信照样会发出去。这次补上这个洞，再把「处理原则」这张卡做成能填的样子。

- **退订立刻冻结待发**：来信被识别为退订时，这个地址在所有活动里 `draft` / `approved` / `retryable` 的信立即转成 `held`（记下 `heldFrom` 原来是什么、`heldAt` 时间），`dotmail_run` 不会再碰它们；面板和 `listUnsubscribeRequests` 会显示「N 封待发信已暂停」。**是否永久拉黑仍然要你点**：拉黑会把这些信标成 `cancelled`；「不拉黑，只当看过」也不会顺手把它们放出去——恢复是单独的按钮「恢复这 N 封」，恢复后回到原状态（已批准的仍是已批准）。
- **待确认期间不自动回这个地址**：就算有一条处理原则命中，助手也不会自动回（`waitingReason: unsubscribe_pending`）；信仍留在收件箱，人想回可以自己写。人手动批准发出不受影响——那是人的决定。
- **「处理原则」卡回来了，而且能填**：0.5.3 之后面板上只剩两张模式卡，原则只能靠工具写。现在设置页有「这类信怎么回」：每条原则用一句话列出条件；三个一键模板（问报价 / 催进度 / 合作邀请）会同时填好条件和原则；每个字段带示例和说明；原则为空时保存按钮不可点。
- **升级后的落差有解释**：选「只回我授权过的」时，模式卡下面直接说明「一条原则都没有时，助手一封都不会自己回；旧版本里选的『全部自动回』升级后也停在这一档」。
- 测试：**157 pass**（新增 4 条面板用例：模板点击填表并保存、已有原则可读可删、review 档提示只在这一档出现、退订行显示暂停数并能单独恢复；引擎新增 1 条：退订冻结 → 运行不发 → 忽略仍不发 → 恢复再发 → 拉黑转取消）。

## 0.6.1 — 2026-12-21

0.6.0 把批量批准和跟进信删了，但界面首屏、包描述和几处文档还在拿它们当卖点。功能删了话没删，等于自己贴了一张假标签——装上去第一眼就看到「也可显式批量批准」。

- **面板副标题改写**：「先看稿、再勾选、才发信。可逐封批准，也可显式批量批准。」→「先看稿、再勾选、才发信。一次批准只放一封。」
- **包描述与 locale**：`package.json` 的 description、`locale/zh.json`、`locale/en.json` 里「human-approved batches」与「草拟跟进」一并改掉，不再对模型和插件页宣称不存在的功能。
- **README 两处残留删除**：删掉「自动退订：按发件人加入抑制名单并取消待发邮件」这条 0.6.0 已作废的行为说明（正确口径在同表「退订请求」一行）；「不可信输入」小节的「自动退订是启发式」改写为「退订识别是启发式，而且不替你封人」。另修掉第 34 行一个悬空的 `**`。
- **README 审批口径**：「逐封或按批次被批准」→「逐封被批准」。

功能没有变化，测试仍是 **152 pass**。

## 0.6.0 — 2026-12-21

0.5.3 之后我逐条挑了「照着原版抄了、但原版本身是个坏设计」的地方。这次动的是三处——都是**删掉一个功能**，而不是加一个开关。共同点：它们的错都不会报错，只会安静地做错事。

- **跟进信 `followUp` 删除**：「初始信被接受 N 小时后，如果没人回就自动再写一封提醒」。它把一次外发的生命周期从几分钟拖到几天，最隐蔽的风险是一封你没细看的信第二天被自己放出去；而且对着真人自动催本身就是失礼。现在没回就是没回。旧状态文件里的 `followUp` 策略与已生成的跟进草稿在**启动时**作废：策略删掉，草稿标 `cancelled` / `followup_removed`，任何路径都不会再把它拿出来批准。迁移在引擎构造时跑一次，而不是等某个代码路径想起它。
- **批量批准 `approvalMode: 'batch'` 删除**：原来一次点击最多覆盖 4 封「已经完整显示在审批卡里」的草稿。问题是这一下点下去，你确认的是**摘要**，不是那 4 封信的正文——而这插件全部的价值就是「人读过才发」。现在审批卡永远只有一封信，一封一次。传 `batch` 会被拒（`INVALID_POLICY`），旧活动 `policy.approvalMode` 一并归一为 `per_message`。多封只是排队，账户的日限额与间隔照旧逐封生效。
- **退订不再自动拉黑**：来信里出现「退订 / unsubscribe / opt out / stop」时，原来会立刻 `suppress` 这个地址并取消它所有待发的信。现在只记一条**待确认**（`state.unsubscribeRequests`），面板「阻止名单」上方列出来，两个按钮：拉黑 / 不拉黑只当看过。理由是自动封人单向且静默——打错一个字、或本意只是「别再催了」，这个人就永远收不到你的信了，而你无从察觉。确认拉黑仍走原来的 `suppress`（并会清掉这条待确认）；退订请求本身照旧出现在 `syncInbox` 的 `unsubscribed` 里。
- **面板**：写新邮件页去掉模式切换与跟进输入，只留「一封一批准」的说明；阻止名单上方新增待确认区块（中英文案齐）。
- **文档**：`docs/DOTMAIL-PARITY.md` 第 21 条与 4.4 节同步；P2 剩下的两项（图片 OCR、跨会话长期记忆）**从待办改成「故意不做」并写清理由**，不再挂在清单里假装还会做。README 的审批口径、跟进信、退订、测试说明同步。
- 测试：**152 pass**。跟进与批量相关的用例被判重写而不是删掉：批量审批改成「一次一封、其余排队」的断言；两个跟进用例改成「旧状态被作废、48 小时后也不会排队」；退订的两个用例改成「入队等确认 / 确认后拉黑 / 忽略后仍可联系」。端到端场景现在按人逐封批准，并在 4xx 重试期间验证「有待重试的信时不放出下一封」。

## 0.5.3 — 2026-12-21

0.5.2 加了「只回我授权过的」，却把「全回」一起留着。留着它是个错误：它是唯一一个能让助手在**你什么话都没写过**的情况下替你回陌生人的档位，而面板上一个手滑就能选中它。原版也没有这一档——所以删掉才是照抄。

- **「全回」档删除**：`replyMode` 现在只有 `review`（只回我授权过的，= 原版 auto-review）和 `manual`（全部等我确认）。`auto` 不再是合法值，设置工具与面板都拒绝它。自动回信**只有一条路径**：命中一条你写的处理原则。没有原则，信就等你。
- **旧状态文件不会把人悄悄升级**：0.5.2 写下的 `auto` 读成 `review`——仍需命中原则才发，不会变成无人授权的群发。同理，更早的 `permissionMode: 'C'` 也落回 `review` 而不是 `auto`。这条有专门的回归测试，因为它关系到「升级后会不会突然替人发信」。
- **面板只剩两张卡**：三列网格改两列，`replyAuto`/`replyAutoHelp`/`modeHintAuto` 三处中英文案一并删掉，不留一个点了会报错的死按钮。
- **文档纠错（第二次）**：`docs/DOTMAIL-PARITY.md` 的 4.3 节三档表改为两档，并写明「没有全回这一档、为什么删」；第 2、5 条同步。README 的「回复范围三档」改为两档。
- 测试：150 pass。原来靠 `auto` 才能自动回信的用例共 17 处，全部改成先写一条覆盖它们的处理原则再走 `review`——这本身是更诚实的测法，因为它复现的是「用户真的交代过」才该发生的事。新增两条：`auto` 值被拒且旧状态文件落回 `review`、陌生人即使助手开着也不会被回。

## 0.5.2 — 2026-12-21

0.5.0/0.5.1 的回信范围只有两档：全回，或者全部等确认。Dotmail 原版不是这样——它做 auto-review：你的指示如果覆盖了这封信和这些收件人，它直接发；没覆盖才问你。缺的不是「自动回信」，是「按你的授权自动回信」。

- **新增第三档 `review`「只回我授权过的」**：命中一条你写的「处理原则」才自动发，没命中就等你点，并在那封信上记 `needs_authority`（面板显示「你没交代过这类信，按原版口径要你先点头」）。这一档就是原版的 auto-review。
- **`auto` 保留但不再默认被误读为等价物**：它是「所有真人来信都自动回」的额外档位，原版没有。默认仍是 `manual`。三档都遵守原有硬约束：机器来信（通知、账单、推广）任何档位都不自动回；模型只能写正文，收件人由 `#handoff` 定，正文里出现的人不会被加进收件人。
- **修掉一处会误导人的旧接线**：收件箱提示读的是早已不决定任何事的 `permissionMode`，三档上线后它会和真正生效的设置说反话。现在提示跟着 `replyMode` 走，`auto` 档另有一句说明「所有真人来信都会自动回」。
- **文档纠错**：`docs/DOTMAIL-PARITY.md` 第 5 条原来自评「✅ 更简单」，把这个缺口说成了优点——已改成如实标注，并补上三档对照表；第 2 条也改为说明「两种口径都在，默认按原版」。
- 测试：150 pass（新增三条：`review` 档命中放行、未命中等待且原因正确；`auto` 档对陌生人行为不变；`replyMode` 三个值均接受、非法值被拒，全局与按邮箱两处都覆盖）。

## 0.5.1 — 2026-12-21

0.5.0 往当前会话里推「新来信」提醒，方向是错的：面板本身就是信箱，把每一封信都塞进聊天只会打断正在做的事。

- **侧栏红点取代聊天推送**：Dotmail 那一行末尾亮一个红点，带未读数；侧栏收成窄栏时红点压在图标右上角。它只回答一个问题——「有信，去看」：**不写发件人、不写主题、不进当前会话、不新开回合**。走 DSH 原生 `sidebar.panellist.trailing` 槽位，一个注册同时覆盖展开行尾与收起 rail（`id` 必须与面板一致，不同 id 就挂不到这一行）。红点是 `aria-hidden` 的纯装饰：那一行本身已经是 button，往里再放控件会嵌套按钮，放文字会被读成按钮的无障碍名称。
- **未读水位而不是逐封回执**：新增 `dotmail` 引擎的 `unreadTasks()` / `markTasksSeen()`，按「每个邮箱上次打开收件箱的时间」计数，`status` 为 `new`/`drafted` 且到达时间晚于水位的才算未读；打开收件箱即把水位推到当前时间，红点熄灭。`ignored` 的信不算未读。没有水位时（首次安装）已存在的信也计入，因为那确实是你没看过的。水位写入 `state.json` 的 `tasksSeenAt`，5 秒静默期避免面板重渲染反复写盘。
- **红点自带轻量取数**：新增 `GET /api/dotmail/unread` → `{ count, byAccount }`。红点渲染在面板之外，为画一个点去拉 `state`（账号、活动、最近 30 封）不划算；`GET state` 也带上同一个 `unread` 字段，首屏不用再发一次请求。页面把已知计数通过模块内的一个小订阅广播给红点，点开收件箱时立即清零，不必等 60 秒轮询。轮询只在窗口可见时继续，切回前台立刻复查一次。
- **整条删掉聊天推送**：`src/notify.js`、`test/notify.test.js`、`index.js` 里的 `createChatNotifier`/`announce` 接线、引擎与面板里的 `notifyChat` 开关（默认值、校验、`assistantFor` 输出、设置表单复选框、中英文案）全部移除。留下一颗「默认关」的开关等于把这个体验欠着，不如没有。
- 测试：147 pass（`test/notify.test.js` 5 项随实现删除；新增未读计数的口径断言——零封时不亮、两封累加、`markTasksSeen` 后归零、`ignored` 不计、静默期内重复标记不推进水位且不写盘；HTTP 侧覆盖 `unread` 只回计数、`unread/seen` 拒绝非字符串 `accountId`、`state.unread` 透出；客户端覆盖 trailing 槽位注册（id 与面板一致）与红点的空/非空两种渲染）。

## 0.5.0 — 2026-12-21

收件箱只有「最近 30 条」，想看某个人的来信只能自己翻；新邮件到了，聊天里也没人提一句。

- **收件箱可搜索、可筛选、可往前翻**：`dotmail_list_messages` 与面板 `messages/list` 新增 `query`（发件人 / 账号 / 主题，不区分大小写）、`direction`（`in`｜`out`，非法值报 `INVALID_INPUT`）、`before` + `beforeId`，返回 `{ messages, total, hasMore, nextBefore }`。**游标是 `(时间, id)` 复合键**：只按时间戳翻页时，同一毫秒到达的两封会在页边界被漏掉（实测 6 条翻完只剩 8 条中的 6 条，改成复合游标后 8/8）；`nextBefore` 直接可回传。过滤在引擎里做，面板不是对已截断的 30 条数组做本地过滤——那会把「搜不到」错报成「没有这封信」。
- **概览页给的是真数**：`GET state` 改用第一页 + `messagesTotal`/`messagesHasMore`，面板显示「共 N 封，显示前 M 封」，不再让截断的数组冒充全部。
- **新来信可在聊天里提醒**（可选，每个邮箱独立开关，默认**关**）：助手设置里新增 `notifyChat`，开启后新邮件变成 inbox 任务时，插件通过 `createUserMessage` + `agent.followup` 往当前会话追加一条纯文本提醒。它只写发件人和主题，**不带正文、不带附件**，并明确要求「只在用户要求时读取，不要自行发送/批准/回复」——一条把所有上下文都塞进来的提醒等于替用户点了一次回信。用 `followup` 而不是插队，所以不会打断正在进行的回合。**默认关**，因为面板本身就是信箱，逐封弹提醒是噪音；推送失败、宿主没有 agent 服务、`followup` 抛错都只写一行日志，收信循环照常跑。子代理会话（`origin: subagent`/`side`）不接收提醒，最多合并 20 条，避免一次收到几百封信变成几百个回合。
- 测试：149 pass（新增 `test/notify.test.js` 5 项固化上述口径：文案含禁止擅自回复、无 agent/抛错/`followup` 出错都不打断收取、突发合并只留首尾、只有变成任务的来信才提醒；`notifyChat` 的默认值、开关与非法值各有断言）。

## 0.4.9 — 2026-12-21

A letter that bounced still said 「已发送」, a newsletter written only in HTML arrived blank, and 抄送我 covered replies but not outreach.

- **退信被读回来了**（RFC 3464）：`multipart/report` 里的 `Final-Recipient`/`Status`/`Action` 决定这封是永久失败（`5.x.x`）还是临时延迟（`4.x.x`），并用内嵌的 `message/rfc822` 找回我们自己的 `Message-ID`，从而定位到具体哪一封、哪个活动。永久失败把该封转为 `bounced`、写 `lastError`，并取消它尚未发出的跟进信；临时延迟只记录，状态仍可投递。**不自动加黑**：邮箱满了和地址写错长得一样，误封真人比一次可见的失败更糟。
- **纯 HTML 来信不再变成空白**：解析时把 HTML 转成文本（`maxHtmlLengthToParse` 512 KB），确实没有可读正文时明确标 `no_text_body`/`empty_body`，而不是让助手对着一封空信回信。
- **回信可以带附件**：面板回信复用了活动那条已校验的附件路径；上传过期或缺失直接报 `INVALID_ATTACHMENT`，不会发出一封「提到了附件但没有附件」的信。
- **不能屏蔽主人自己**：`suppress` 对主人地址抛 `OWNER_SUPPRESSED`（否则每一次回信都会被静默吞掉，面板却看起来一切正常）；批量粘贴时单个主人地址只记入 `refused`，不连累其余条目。
- **抄送口径拆成两条**：回信沿用助手级 `ccOwner`；活动群发新增活动级 `policy.ccOwner`（默认 `false`，只接受显式布尔值）。批量邀请默认不抄送，因为「Sent」里本来就有副本。
- **已发送副本**：回信与活动发送成功后 APPEND 到 `Sent`/`Sent Items`/`Sent Messages`/`INBOX.Sent`；失败只记 `sent_copy_skipped`/`sent_copy_failed` 审计，不改变投递结果。
- **退订头**：账号新增 `unsubscribeMailbox` 配置项（面板账号表单暂未暴露，走配置文件）。填了才输出 `List-Unsubscribe: <mailto:…?subject=unsubscribe>`，不填就不发这个头——承诺一个没人读的邮箱比不发更糟。填错地址会在挂载时以 `BAD_ACCOUNT_CONFIG` 失败，而不是静默生成一个畸形头。
- 测试：139 pass（新增 `test/regressions-0.5.test.js` 8 项，覆盖 HTML 正文、永久/临时退信、回信附件、主人屏蔽、主人不可作收件人、活动抄送、退订头）。

## 0.4.8 — 2026-12-20

_0.3.12–0.4.7 shipped with their notes in the commit messages; this file resumes here._

The pause button did nothing, and three of the four row actions looked like labels.

- **Pause was broken end to end**: `/state` rebuilt each mailbox from a field whitelist that dropped `paused`, so the panel always believed the mailbox was running. A click sent `paused: true` (which worked), the row still said 「暂停邮箱」, and a second click sent `paused: true` again — so a paused mailbox could never be resumed from the panel. The field is now returned, and a contract test drives the real route and asserts the row flips to 「恢复邮箱」。
- **Four real buttons**: 暂停邮箱, 设为个人邮箱 and 删除账号 were borderless text and read as labels next to the bordered 编辑. All four are now bordered buttons in one row; 删除账号 keeps the same shape with a quiet red outline.
- **A click shows it was taken**: while the engine answers, the row's actions disable and the row keeps its state, instead of looking dead for the round trip.
- Tests: 131 pass.

## 0.3.11 — 2026-12-19

The first real automatic reply failed, and the panel leaked its cards.

- **Model call fixed**: the request passed `purpose` and `temperature`, which the model adapter rejects; both are gone and the reply now goes through. A failure is recorded with its real message, not just a code.
- **`dotmail_test_model`**: one model call, nothing sent, so 「why did no reply go out」 is answerable in seconds.
- **Layout**: the page had no `box-sizing`, so a card's 18px padding pushed it past the 980px column and the list looked like it spilled out of its container. Everything inside the panel is border-box now.
- Tests: 72 pass.

## 0.3.10 — 2026-12-19

The panel stops looking veiled, and one wrong label goes away.

- The recent list's button said 「删除账号」 because it reused the account-deletion string; it now says 「删除」 and only removes the record.
- Surfaces were translucent on glass/video themes: the wallpaper glow came through the page, the cards and every row, which read as a grey mask over the list. The page and cards now stack their surface tint, cards blur what is behind them, and rows sit on a solid tint with a normal cursor.
- Tests: 72 pass.

## 0.3.9 — 2026-12-19

A trusted address answering a thread is an instruction, not an outreach reply.

- A reply that matches a campaign thread used to be filed only as a campaign reply job, which always needs a human approval step — so the assistant never answered it, even when the sender was you or an address you trusted. Such a reply now becomes a task, and the assistant's own mode decides whether it answers.
- Startup catches up: when a cursor already exists, the plugin runs one inbox pass on load instead of waiting for the safety poll.
- Tests: 72 pass.

## 0.3.8 — 2026-12-19

Mail is pushed instead of polled.

- **IMAP IDLE replaces the one-minute poll**: the plugin keeps an idle connection per assistant mailbox and reads the moment the server announces new mail, the same mechanism a mail client uses. A five-minute safety poll remains for servers that drop idle connections, and reconnects back off to 30 seconds.
- One-minute polling was wrong for a real provider: 1440 logins a day invites rate limiting. This also removes the reason to press 「立刻检查」 at all.
- Tests: 71 pass.

## 0.3.7 — 2026-12-19

**The inbox never received anything on a server that omits UIDNEXT.**

- 163's IMAP does not return `UIDNEXT` in the SELECT response. The code read it as `0` and concluded "nothing new" on every pass, so the panel reported 0 new messages while the inbox held mail. The next UID is now derived from the highest UID in the mailbox (verified against the live account: the server reports 6 messages, UIDs 1540320185–1540320190).
- Adds `dotmail_list_messages` and `dotmail_delete_message` so the assistant can inspect and clean up the recent list.
- Tests: 71 pass.

## 0.3.6 — 2026-12-19

The mailbox feels less like a button you must press.

- **Inbox polling is every minute** instead of every five, and the panel shows 「上次检查 12:34」 so the automatic check is visible instead of invisible. The button is renamed 「立刻检查」; it is a shortcut, not the mechanism.
- New `inboxCheckedAt` in the panel state, recorded per mailbox after each successful pass.
- Tests: 71 pass.

## 0.3.5 — 2026-12-19

Four Dotmail behaviours that were missing from the panel.

- **Recent emails**: one list of everything received and sent (with direction, peer, subject, time), plus deleting a single record. Deleting never pretends to recall a sent message.
- **Blocked contacts**: the suppression list now has a panel — add an address, see why it was blocked, unblock it.
- **Draft-first**: the assistant can write every reply without sending it (`新来信先写草稿`), and a single message can be marked `只写草稿`. The inbox shows the draft with a button that fills the reply box.
- **Only you can instruct the assistant**: a sender who is neither the mailbox owner nor on your trusted list gets no automatic reply — their mail is material, and answering it needs one of your own instructions. Trusted senders are editable per assistant.
- Tests: 70 pass, including stranger-not-authorized, recent list/delete, and draft-first.

## 0.3.4 — 2026-12-19

Two decisions from the panel review: mailboxes have a role, and the assistant has two reply states.

- **Mailbox roles**: every mailbox is either 「助手邮箱」 (polled, answered, replies sent from it) or 「个人邮箱」 (yours; never polled). The settings page groups them with a badge and a one-click switch, so an assistant address no longer looks like an ordinary one.
- **Reply modes cut to two**, in the assistant's own words: 「助手直接回复」(it reads every message, writes the reply, sends it) or 「全部等我确认」(it prepares, nothing leaves without your click). The old A/B/C wording was a leftover from the template era and is gone from the UI.
- Matching instructions now only shape *how* the assistant answers; they no longer decide *whether* it may, which is what the old "rule-based auto" meant.
- Existing saved modes migrate: old `C` becomes 「助手直接回复」, `A`/`B` become 「全部等我确认」.
- Tests: 67 pass.

## 0.3.3 — 2026-12-19

One mailbox, one assistant. No aliases.

- **Per-mailbox assistant identity**: name, permission mode, self-introduction, daily auto-reply cap and AI disclosure now belong to a mailbox, not to the installation. Global settings remain the defaults, so a single-mailbox setup still needs no configuration.
- **Fixed AI disclosure line**: every reply carries 「本邮件由 AI 助手自动处理并发送。」 unless that assistant turns it off. The wording is not editable, matching Dotmail's own line.
- **Standing instructions can be scoped** to one mailbox; unscoped ones still apply everywhere, so existing rules keep working.
- **Multiple assistants = multiple accounts**: the panel state exposes `assistants`, and with more than one mailbox the settings card switches between them.
- Researched the real product first and wrote the mapping down: `docs/DOTMAIL-PARITY.md` (sources, capability table, gap list).
- Tests: 66 pass.

## 0.3.1 — 2026-12-19

Replies are written by the assistant, not by a template.

- **The canned auto-reply text is gone.** On a new message the engine hands the letter (sender, subject, body, attachment names) plus your standing instruction to the current default model, and sends *that* reply. The permission mode only decides whether it may go out without you; it no longer picks words.
- **No model never means invented words**: an unset default model, a model error or an empty completion leaves the task waiting for a human (`no_model` / `compose_failed`), is audited, and is never retried automatically.
- **Rules are standing instructions.** Same matching (sender / subject keyword / body keyword), but the text now tells the assistant *how to handle that kind of mail*; the model writes the reply itself.
- **Assistant name** is configurable (default `Dot`) and used in the reply's self-introduction.
- **The inbox is polled every 5 minutes**, so auto-reply no longer needs a manual "收取新回复". The first poll only sets the IMAP cursor, so old mail is never answered.
- Tests: 63 pass, including three new ones — the model's text is sent verbatim, a missing model waits for a human, and a model failure never fabricates a reply.

## 0.3.0 — 2026-12-19

Dotmail parity, first slice: mail becomes a task, and a permission mode decides who may answer it.

- **Permission modes** `A` / `B` / `C`, switchable at any time, default `B`. A = everything waits for you; B = a matching rule may auto-reply, everything else waits; C = auto-reply everything with a configured text.
- **Rules**: match on sender, subject keyword and body keyword; reply template supports `{{name}}`, `{{from}}`, `{{subject}}`. Disable or delete at any time.
- **Inbound mail is a task now**, not just a matched reply: anything that is not a reply to mail you sent lands in the inbox with sender, subject, body, attachment metadata and an untrusted marker.
- **Assistant identity**: replies carry a configurable self-introduction and copy you by default; both behaviours can be turned off.
- **Auto-reply guards**: suppressed senders are ignored, a daily auto-reply cap defaults to 20, a failed auto-reply is never retried, and a thread is answered once.
- **Two-pane inbox** modelled on a mail client; 邮箱设置 gained the identity/permission card and the rule editor.
- Tests: 11 new ones covering every mode, rule matching, the cap, suppression, and manual replies (62 total).

## 0.2.10 — 2026-12-19

- **Bulk lists are now a first-class action.** The cryptic ＋ became a labelled 批量添加 button on the recipient row, and pasting a multi-line list into the address box now splits and adds it in one go instead of landing in the box as text.
- The bulk panel gained **从文件导入**, accepting a `.csv` / `.txt` / `.tsv` file; a header row such as 邮箱,名字 is skipped automatically rather than reported as a bad address.
- Recipient placeholder explains both paths: type an address, or paste the whole list.

## 0.2.9 — 2026-12-19

- Campaign statuses are translated. The detail header leaked the engine identifier `needs_approval` into the UI; it now shows 待批准, and the overview list uses the same labels (已完成 / 已取消 / 发送中 …).
- Found by driving the real window: the compose form, the generated draft and the approval card were all exercised end to end in the running app, with a draft staged and waiting for a human tick.

## 0.2.8 — 2026-12-19

- Iterated against the running app through desktop control instead of guessing. Rendering the panel in place showed the compose card was painted with a translucent surface, so the desktop wallpaper showed through and it read as a draft; it now uses the same opaque layer as the overview cards.
- The primary action moved to a header row ("写邮件" + 生成个性化草稿 at the right, where a mail client puts 发送), so it is visible without scrolling to the bottom of the form.
- Recipients sit inline on one line — chips, caret and a small ＋ — with no surrounding box, matching QQ Mail's composer.
- Approval mode is a segmented control (逐封确认 / 批量确认) with a one-line explanation instead of bare radio buttons; per-message stays the default.
- Body shows a quiet "输入正文" hint; the optional reminder disclosure lost its grey bar and reads as a plain text row.

## 0.2.7 — 2026-12-19

- **Compose now uses the same shape as a real mail client,** after rendering it headlessly and comparing with QQ Mail. Sender / recipients / subject are flat text rows separated by hairlines instead of boxed form fields; the body sits in one bordered editor with a small toolbar (insert variables, attach file, preview) instead of loose controls scattered around.
- Recipients live in a single bordered box: chips inside, a caret for the next address, a small **＋** to open bulk paste, and a 「添加」 button that only appears once something is typed (so it is never a greyed-out mystery button).
- Bulk paste now reports bad lines inside its own box, not as a page-wide red bar.
- Preview is toggled from the editor toolbar and opens below it.
- Verified by rendering the component with the real stylesheet and screenshotting it headlessly (kept as `compose-preview.png`).

## 0.2.6 — 2026-12-19

- **Recipients are now chips, not a text blob.** Type an address (or `Alice <a@b.com>`, or `a@b.com, Alice`), press Enter or click 添加, and it becomes a removable chip. Backspace on an empty input removes the last one. Pastes containing several lines are split automatically, and duplicates are skipped with a message instead of silently doubling.
- **「批量粘贴多个收件人」** opens a small textarea for adding a whole list at once, then closes.
- **Variable insertion no longer looks like template code.** The three dashed `{{…}}` buttons are gone; a single low-key line under the body reads 插入：收件人名字 · 收件人邮箱 · 其他信息…, and tokens are inserted **at the caret** instead of piling up at the end of the body.
- Envelope labels are now uniform three-character words (发件人 / 收件人 / 主题) so 「用哪个邮箱发」 no longer wraps onto two lines.
- Tests: the compose test now covers chip add, duplicate skipping and the resulting payload (51 total).

## 0.2.5 — 2026-12-19

- **The compose screen now looks like an email client instead of a stack of form fields.** Sender, recipients and subject sit in an envelope block with hairline separators, the body is a plain writing area, and attachments/preview/approval options follow underneath.
- Fixed the duplicated "收件人" heading, the placeholder text that read like already-filled content, and the variable buttons that appeared twice.
- Placeholders are now clearly hints (and the body has none), the recipient hint no longer repeats under the field, and the preview collapses so it does not dominate the page.

## 0.2.4 — 2026-12-19

- **Attachments.** The compose screen can now attach up to 5 files (10 MB each, 20 MB per send). Files are stored content-addressed by SHA-256 next to the local state, and the approval digest binds each file's name, size and hash. Immediately before the SMTP handoff the engine re-hashes every blob: if the bytes changed or the file is gone, the message is marked failed and **nothing is sent**.
- Staged uploads that never join a campaign expire after 2 hours; cancelling a campaign deletes blobs that nothing else references.
- **Compose screen is readable without knowing template syntax.** `{{name}}` is no longer something you have to type from memory: buttons insert "recipient name", "recipient email" or a custom variable, and a live preview shows the exact subject and body the first recipient will receive. Variables that some recipients lack are reported before any draft is created instead of failing at creation time.
- The optional reminder is now collapsed by default, and its trigger is described in plain language.
- Tests: 9 new ones covering name sanitizing, the claim step, digest binding, tampered and missing blobs, the file limit, and the upload route end to end (51 total).

## 0.2.3 — 2026-12-19

Audit pass after the account-store bug, focused on the gap that let it through: tests that ran against stub engines.

- **Fixed: panel error codes were served as HTTP 500.** `ACCOUNT_MANAGED_BY_CONFIG`, `CAMPAIGN_CANCELLED`, `CAMPAIGN_LIMIT`, `SUPPRESSED` and `ACCOUNT_UNAVAILABLE` now return 409, `USER_REQUIRED` 403, `UNTHREADABLE_REPLY` 400, `UI_ACCOUNTS_UNAVAILABLE` 503. The codes were already typed; only the status mapping was missing them.
- **Fixed: the compose screen opened in `batch` approval.** The panel now defaults to `per_message`, matching the engine default and the "one human decision per message" design. Batch stays available but is an explicit choice, and the safer radio is listed first.
- **Fixed: the follow-up heading promised days while the field takes hours** (the tooltip and the engine's 1–720 hour range always disagreed with it).
- Tests: a real-engine route suite that drives every panel endpoint end to end (statistically the class of test that would have caught the `uiAccounts` bug — verified by deliberately breaking a wiring and watching it fail), a client/server contract test that feeds real server payloads into the real React components, and a test pinning the compose approval default (42 total).

## 0.2.2 — 2026-12-19

- **Fixed: saving a mailbox from the panel always failed** with "The Dotmail panel account store is not configured". `DotmailEngine`'s constructor never accepted the injected `uiAccounts` provider, so every panel save/delete hit the fail-closed branch. The existing HTTP test used a stub engine and could not see the wiring bug.
- **Fixed: deleting a mailbox left its password behind.** Save wrote the secret under `credentialRef(uiCredentialRef(id))` but delete removed `credentialRef(id)` — a different address. The two now agree.
- Tests: added a real-engine regression test for the provider wiring (including the fail-closed path when no provider is injected) and an end-to-end route test asserting the credential reference written by save is exactly the one deleted (38 total).

## 0.2.1 — 2026-12-19

- **Mailbox setup is now readable without knowing mail jargon.** Pick 163 / 126, QQ, Gmail, Outlook or "other"; the SMTP/IMAP hosts, ports and encryption mode fill in automatically. Typing an address also auto-detects the provider from its domain.
- Technical fields (server hosts, ports, STARTTLS, sending pace) moved into a collapsed **Advanced** section; the visible form is just address, display name and password, each with a one-line explanation of what to type — including "163/QQ need the authorization code, not your login password".
- Encryption follows the port: 465/993 mean direct TLS, 587/143 mean STARTTLS, so the two checkboxes that used to confuse people are no longer a decision.
- The **Add mailbox** button is now a real toggle: it flips to "Cancel", scrolls the form into view and always produces visible feedback. Previously it was a silent no-op whenever the form was already open.
- Account id is derived from the email address (still editable) instead of being a required mystery field.
- Tests: added a jsdom interaction test covering domain auto-detect, preset switching and port-driven encryption (36 total).

## 0.2.0 — 2026-12-19

- Built-in **Dotmail panel** in the DSH sidebar: overview counters, compose with recipient parsing, full-draft review gate before approval, campaign detail, inbox with reply drafting, and a mailbox setup wizard with connection test.
- Authenticated HTTP API at `/api/dotmail` (`auth: required`) with same-origin + JSON-only checks; no password or credential reference is ever returned to the browser.
- Accounts can be created and tested from the panel; the password is written only to the host credential store under a deterministic reference, and the non-secret definition stays in local state.
- `dotmail_accounts` now also lists panel-created accounts; account removal is refused while unpaid or uncertain mail exists.
- Tests: module-loader/panel registration, jsdom approval-gate interaction, HTTP authz/CSRF/whitelisting, and account-save boundaries (35 total).

## 0.1.0 — 2026-12-19

- Initial authorized outbound-email plugin for DeepSeek Harness `0.3.0-rc.4`.
- Campaign templates rendered per recipient with explicit recipient input; missing variables such as a name are rejected rather than silently filled with a blank.
- Per-message default approval, bounded explicit batch approval, digest-bound manifests, human approval only through `ctx.userQuestions`.
- Paced SMTP sending with non-loosenable account-level hard limits (default 20 attempts/UTC day and 30 s minimum spacing), per-campaign per-run cap, limited transient retries, strict envelope-address acceptance and no automatic replay of interrupted sends.
- Read-only incremental IMAP reply matching by thread and sender; untrusted reply content, reply draft proposal with threading, opt-out suppression, optional single approved follow-up.
- Local atomic JSON state and sanitized audit trail; credential references resolved with DSH `credentialRef`.
- Offline tests plus real local SMTP and IMAP protocol fixtures; not yet validated against a live third-party mailbox or a fully running DSH Desktop profile.
- Human approval is bound to sender address/name as well as the full displayed drafts and policy.
- Realistic loopback SMTP/IMAP scenario and a second scenario through registered `dotmail_*` tools: invitations, human approval, threaded multi-round replies, opt-out, auto-reply filtering, retries, follow-ups and restart.
- Preserve numeric SMTP response codes from nodemailer so 4xx replies schedule retries instead of becoming permanent failures; deduplicate same-address/case-variant accepted recipients, treat partial or mixed acceptance as uncertain without automatic resend.
- Read IMAP UIDVALIDITY correctly when returned as BigInt; avoid counting unsubscribe as a matched reply job; approval queue is strict FIFO including reply drafts relative to older waiting drafts.
