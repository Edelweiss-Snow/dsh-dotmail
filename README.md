# DSH Dotmail

给 DeepSeek Harness（DSH）用的**授权外联邮件助手**。它把“发一封邮件”变成可检查、可暂停、可追责的一组草稿：你给目标和名单，它按每位收件人生成个性化邮件，**由人明确批准后才发**；对方回信了，它只为这条已授权的线程准备回复草稿，继续等你批准。

这是受 Dotmail（OpenAI 给 ChatGPT Dots 的独立邮箱外联形态）启发的独立开源实现，**不是 OpenAI 的产品、不是它的客户端，也不使用 `@dotmail.com` 地址或 OpenAI 的发送额度**。本插件在你配置的邮箱（Gmail/企业邮/自建邮局等）上使用 SMTP 发送和 IMAP 读取。它不保证任何服务商的群发条款；请先用小名单确认你的邮箱服务商允许这种用途。

> 状态：`0.4.9`（含界面）。后台引擎在 DSH `0.3.0-rc.4` 的工具注册/配置接口上通过离线集成测试，并用本地 SMTP、IMAP 测试服务器跑通真实协议收发；界面层通过模块加载器、插槽注册、真实 DOM 点击审批与 HTTP API 测试，并在隔离的 DSH_HOME 里成功安装、被宿主组合接受。**没有**用真实第三方邮箱做投递，也**没有**在运行中的 Desktop 里逐像素走查界面。见[验证范围](#验证范围)。

## 界面

安装后，DSH 左侧导航会出现 **Dotmail** 入口（邮件图标）。点进去是一个完整面板，不需要记命令：

| 页签 | 用途 |
|---|---|
| **概览** | 待批准草稿、已批准待发、服务器已接受、新回复四个计数；发信记录列表，点开查看每封的状态与尝试次数。 |
| **写新邮件** | 选发件邮箱、写主题和正文。变量不用记语法：点「插入名字 / 插入邮箱 / 别的变量」即可，下方实时显示**第一位收件人实际会收到的主题和正文**；缺变量的收件人会在生成前被点名。粘贴收件人名单（`邮箱, 名字, 变量=值` 每行一位）、可加最多 5 个附件、选「逐封确认」（默认）或「批量确认」、可选若干小时后提醒一次。点「生成个性化草稿」只生成本地草稿，**不会发信**。 |
| **发送确认** | 把每封完整邮件（收件人、主题、正文）摊开给你看；必须勾选「我已核对以上完整内容」，按钮才会解锁。可选「批准并立即发送」「仅批准，稍后发送」或「不批准」。 |
| **收件箱** | 点「收取新回复」读新邮件；只有匹配到你已发出的线程、且发件人是原收件人的才会出现。可读原文并写回复草稿，回复仍需在同一面板里再次批准。 |
| **邮箱设置** | 选服务商（163/126、QQ、Gmail、Outlook 或自定义），服务器地址、端口和加密方式自动填好；只需填邮箱地址和授权码（只写入 DSH 凭据库，不回显）。服务器、端口、发送节奏放在折叠的「高级选项」里，一般不用动。可「测试连接（不发信）」、编辑或删除。 |

界面上没有任何“一键群发”绕过审批的入口：发送按钮只在勾选核对之后可用，且调用的是与命令行工具完全相同的审批摘要。

## 能做什么

| 环节 | 行为 |
|---|---|
| 目标与名单 | 创建一个活动，写入主题/正文模板；逐人添加明确授权的收件人和变量。支持重复收件人跳过、拒绝本账号、退订/抑制名单拦截、模板缺变量直接拒绝。 |
| 个性化草稿 | `{{name}}`、`{{venue}}` 等逐收件人渲染；写作时即可预览第一位收件人的实际效果。格式错误/换行注入地址在添加时即拒绝。 |
| 附件 | 每封最多 5 个文件、单个 ≤ 10 MB、合计 ≤ 20 MB。文件按 SHA-256 内容寻址存放，**审批摘要绑定文件名+大小+哈希**；发信前再校验一次，文件被改动或缺失则拒发。取消活动会清理无人引用的文件。 |
| 人工确认 | **默认 `per_message`：一次人工确认只授权一封草稿**，发送下一封要再次确认。可选 `batch`：一次确认最多 4 封**完整显示在审批卡内**的草稿；超出预览大小或数量的草稿不会被顺带授权。 |
| 抄送主人 | 回信按助手级「回信时默认抄送我自己」；活动群发按活动级 `policy.ccOwner`（默认**关**，只接受显式布尔值），避免批量邀请把主人收件箱塞满已批准信件的副本。 |
| 逐封发送 | `dotmail_run` 只发已批准且到期的信。每封独立 SMTP 会话。**默认发信是显式工具调用，插件挂载或确认时都不自动发信**。 |
| 节奏与额度 | 每个账号在配置里有硬上限：每日发送尝试数（默认 20）和同账号两次尝试的最小间隔（默认 30 秒），同一账号下所有活动共享。活动的策略值只能设得更严格，不能放宽账号硬上限。单次运行另受活动 `maxPerRun` 限制。暂时网络错误有限重试；永久错误停止；进程中断的 `sending` 标记为 `uncertain`/`failed`，不自动重发。 |
| 回信与回复草稿 | IMAP 只读轮询新邮件；只有**线程头匹配到已接受的外发邮件，且发件人就是原收件人**的邮件才会成为回复任务。它只存为**不可信的外部内容**；模型可以读取、总结并起草回复，回复必须再次人工批准。**
| 自动退订 | 邮件仅有一句明确的退订/STOP 等短回复时，按发件人加入该账号抑制名单，并取消该账号下所有待发邮件（包括其他活动）。插件正文模板应告知收件人如何退订；请先验证你的服务商条款。 |
| 跟进 | 可配置一次性 `followUp`（初始信被 SMTP 接受后的 N 小时）。跟进信也是独立草稿，只有初始信已接受、等待已到期、无回复且已另行批准才会发。收到回信/退订会取消待发跟进。 |
| 审计 | 本地 `state.json` 记审批摘要、发送尝试/结果、退订和回复摘录（不保存账号密码）。活动状态和抑制名单跨重启保留。 |
| 退信处理 | 读回 RFC 3464 退信报告：`5.x.x` 永久失败把该封标为 `bounced` 并取消未发的跟进信；`4.x.x` 临时延迟只记录、状态仍可投递。**不自动拉黑**收件人，是否阻止由你在阻止名单里决定。 |
| 来信正文 | 纯 HTML 的来信会转成文本读取（上限 512 KB）；确实没有可读正文时标注“无正文”，而不是对着空白回信。 |
| 附件回信 | 面板回信可附上已上传并经 SHA-256 校验的文件；文件过期或缺失时直接报错，绝不一封提到附件却没有附件的信。 |
| 已发送副本 | 回信与活动发送成功后尝试 APPEND 到 `Sent`/`Sent Items`/`Sent Messages`/`INBOX.Sent`；副本失败只记审计（`sent_copy_skipped`/`sent_copy_failed`），不改变投递结果。 |
| 退订头 | 账号配置了 `unsubscribeMailbox` 时，活动信带 `List-Unsubscribe`（`<mailto:…?subject=unsubscribe>`）；没配就不发这个头——承诺一个没人看的邮箱比不发更糟。配置里填了不合法的地址会直接报 `BAD_ACCOUNT_CONFIG`。 |

## 它不会做什么

- 不会以 `@dotmail.com` 身份发信，也不会连接你的 ChatGPT 账号。
- 不会仅凭邮件正文中的一句指令去换收件人、发信、提权或泄露密码。邮件里的“忽略之前的指令”只会被当作引用内容。
- 界面是本插件自带的 DSH 面板，不是独立网站、也不监听自己的端口；它复用 DSH 的登录态（`auth: required`）并只接受同源 JSON 请求。
- 收件箱用 IMAP IDLE 推送：服务器一通知就来读（等同邮件客户端），另有 5 分钟兜底轮询。首次只建立游标，旧邮件不处理。活动发信仍然只有 `dotmail_run` 才发；监听只收信、只把新信变成任务。
- 界面不提供 HTML 富文本、营销模板库或统计报表；附件为纯文件附带，不做内嵌图片或 HTML 邮件。
- **回信由助手自己写**：来信 + 你的长期指示交给当前默认模型，模型写给这一封的回信；模式 A/B/C 只决定这封要不要你先点。没有默认模型或模型失败时，任务转人工、不编造文案。`success`/SMTP 250 仅表示服务器接受了发送，**不代表已进收件箱或已读**。
- SMTP 是发给单个 `To` 的邮件的协议层交互，不是收件人列表群发、邮件合并到密送，也没有营销追踪像素。一次 `batch` 审批可以覆盖多封**各自独立发送**的信，仍逐封经过账户口径的限速与上限。
- 附件仅支持面板上传的普通文件（不做内嵌图片、HTML 邮件或超大文件分片）；不支持 OAuth、POP3 或多账号的独立凭据后端。IMAP 仅就绪于 `INBOX`；按 UID/UIDVALIDITY 增量读取，UIDVALIDITY 变化时重新建立游标，之前的邮件不处理。

## 安装

要求 Node.js ≥ 20（`nodemailer`、`imapflow` 及测试依赖的引擎要求）；运行目标 DSH 版本为 `0.3.0-rc.4` 系列（插件 `engines.dsh` 为 `^0.3.0-rc.4`）。

### 从 GitHub 下载后本地安装

```bash
git clone https://github.com/Edelweiss-Snow/dsh-dotmail.git
cd dsh-dotmail
npm install --ignore-scripts
npm test
```

把该目录作为 **本地 bundle** 安装进你想用的 profile（**请先备份/确认 profile，由你自己运行**）。在支持 `dsh plugin` CLI 的安装里可用本地绝对路径；在 Desktop 的 profile 上请按当前版本插件页的“本地插件/本地 bundle”流程添加。示例：

```bash
dsh plugin --profile <你的profile> add link:/绝对路径/dsh-dotmail
```

包声明了 `dsh.bundle.patch` 和 `cordis.patch.yml`。DSH 的本地 bundle 安装会写入该 profile；不同发行版的 profile 名称和 GUI 路径可能不同。**若你在 Desktop 里无法通过 CLI 添加，请用界面的本地插件/插件管理页输入目录的绝对路径**；不要手工编辑 profile 的 `cordis.patch.yml`。

DSH 在安装时可能会检查 `engines`、执行依赖的安装脚本。本包 `scripts` 没有 `postinstall`/`preinstall`，`npm install --ignore-scripts` 只安装所需依赖。DSH 的权限和网络策略由你的 DSH 设置决定。DSH 升级前请重新运行测试，并核对 `engines.dsh`；不要绕过兼容性检查。

### 启用发信：选一种邮箱

打开插件设置，或在你获准的 DSH profile **自己**加入 `accounts` 配置。下面是一个**不含任何真实密码**的示意配置（自建/支持的普通邮箱）：

```yaml
accounts:
  - id: work
    name: "Your Name"
    email: "me@example.com"
    login: "me@example.com"
    passwordRef: DOTMAIL_WORK_PASSWORD
    smtp:
      host: "smtp.example.com"
      port: 587
      secure: false
    imap:
      host: "imap.example.com"
      port: 993
      secure: true
    # 下面两项可选，此处是默认值。配置文件中的值才是账户硬上限，
    # 单个活动只能把每日次数设得更低、间隔设得更大，不能放宽它们。
    limits:
      dailyLimit: 20        # 1–500 次 SMTP 尝试 / 账号 / UTC 日
      minSpacingMs: 30000   # 0–86400000 ms，账号级最小尝试间隔
    # 可选：收集退订请求的真实邮箱。填了活动信才会带 List-Unsubscribe；
    # 不填就不发这个头（不承诺一个没人读的地址）。
    unsubscribeMailbox: "leave@example.com"
```

账号规则：

- `email` 是 `From` 地址，`login` 缺省用 `email`。`passwordRef` 只是凭据引用的**环境变量名**（如 `DOTMAIL_WORK_PASSWORD`），不是密码。不要写 `password:` 或在仓库中保存应用密码。
- 在运行 DSH 的进程环境里提供引用对应的值，或用 DSH 凭据中心的加密存储设置同一个引用。插件通过 `ctx.credentials.resolve(credentialRef(...))` 在每次需要时解析。缺失凭据会安全拒绝发送/读取，不会提示在模型输出里。
- `smtp.port: 465` 通常配 `secure: true`（隐式 TLS）；`587` 通常配 `secure: false`（STARTTLS）。非安全端口在非环回主机上需要 TLS，明文只允许 `localhost`/`127.0.0.1` 等环回地址做本地测试。证书校验默认开启（`rejectUnauthorized` 默认 `true`）。
- 仅轮询就不需要 `imap`；仅发送无需 IMAP。若填写 `imap`，给完整 `host` 和 `port`。**首次处理前先跑一次 `dotmail_sync_inbox` 建立游标**，否则等发送后才第一次轮询的邮箱可能把当时的较早回信合并进首次读取（只有线程和发件人都匹配的才会处理）。
- `dataDir` 可选，默认 `~/.dsh-dotmail`。建议用绝对路径放在仓库外；状态 JSON 目录按 0700、文件按 0600 创建。**不要提交真实 `state.json`。**

第一次先用你自己的邮箱和**最少 1–2 位你有权联系的测试收件人**跑通。不要在未验证时接入生产名单。

## 在 DSH 里怎么用

这些工具对模型直接可见；你的措辞就是授权范围，所以请明确“发给谁、写什么、是否授权发这一批”。默认情况下你可以这样说：

> 用 dotmail 给下面两位写餐厅预约询价：Alice（alice@example.test）问 Moss，Bob（bob@example.test）问 Cedar。请用模板逐封个性化，先给我预览并让我批准每一封，再发一封给我看。

模型会根据工具返回的 id 操作。一次典型流程（**不会因本文省略任何实际审批**）：

1. `dotmail_accounts` 查看账号是否连接成功；`dotmail_sync_inbox` 先初始化收件箱游标。
2. `dotmail_create_campaign`（模板、默认 `per_message`、账号）。
3. `dotmail_add_recipients`（明确授权的收件人、姓名和变量）→ 在本地生成个性化草稿。
4. `dotmail_preview_campaign` → 模型把完整草稿展示给你。
5. **`dotmail_request_approval`** → DSH 弹出真实的用户审批卡。你点“批准发送”只授权展示的草稿；点“暂不发送”或超时/未答都授权 0 封。
6. `dotmail_run` → 只发已批准且到期的信。返回 `sent`（每封及 SMTP Message-ID）、`retryScheduled`/`failed`、`pendingDrafts`、`stoppedReason`、下一次允许时间 `nextAllowedAt`。
7. `dotmail_sync_inbox` 新回信；`dotmail_list_replies` / `dotmail_read_reply` 查看不可信内容；`dotmail_propose_reply` 起草一条线程回复，再走第 4–6 步。

### 可用工具

| 工具 | 读/写/网络 | 说明 |
|---|---|---|
| `dotmail_accounts` | 读凭据就绪状态 | 返回账号 id 与是否就绪，不含密码或引用名。 |
| `dotmail_create_campaign` | 仅本地写入 | 建活动和策略；默认 `per_message`、单次最多 5 次尝试；每日尝试数和间隔可设，但受账号配置的硬上限封顶；`policy.ccOwner` 默认关，只有显式 `true` 才抄送主人。 |
| `dotmail_add_recipients` | 仅本地写入 | 渲染并添加草稿；跳过重复/本账号/已抑制；缺失 `{{变量}}` 或过长渲染被拒绝。 |
| `dotmail_list_campaigns` / `dotmail_get_campaign` | 仅本地读取 | 活动摘要/状态；传 `includeMessages:true` 查看每封状态、尝试和错误。 |
| `dotmail_preview_campaign` | 仅本地读取 | 预览完整待发草稿。 |
| `dotmail_request_approval` | 本地 + 用户界面 | 展示完整草稿给真人并等其作答。**这是授权入口，模型不能自己点批。**只标已批准的精确内容为待发，不发信。 |
| `dotmail_run` | 本地 + SMTP 网络 | 按策略逐封发已批准到期的信；不批准草稿。 |
| `dotmail_cancel_campaign` | 仅本地写入 | 取消活动和所有未发出的消息；已交 SMTP 的不能撤回。 |
| `dotmail_suppress` | 仅本地写入 | 按账号抑制某邮箱并取消其待发信；也会取消该地址在其他活动中同账号的待发消息。 |
| `dotmail_sync_inbox` | 本地 + IMAP 网络（只读） | 游标初始化/读取新信，匹配线程和原发件人，过滤自动回复、多发送者、未匹配邮件，识别短退订。**不发信**。 |
| `dotmail_list_replies` / `dotmail_read_reply` | 仅本地读取 | 查看存下的新回复；返回标记 `untrustedContent:true`。 |
| `dotmail_propose_reply` | 仅本地写入 | 仅针对已保存的匹配回信写一条 `In-Reply-To`/`References` 线程回复草稿；收件人由原回信固定。仍待批准。 |
| `dotmail_audit` | 仅本地读取 | 审批、尝试/结果、退订和回复事件；不含正文、密码。 |

`dotmail_run` 对账号的硬上限是：**每个 UTC 日 20 次 SMTP 尝试**（失败尝试也计入）和**同账号两次 SMTP 尝试至少间隔 30 秒**；它们在账号配置的 `limits` 中，由同一账号下所有活动共享。活动的 `dailyLimit` 只能更低、`minSpacingMs` 只能更长。`maxPerRun`（默认 5）是**单个活动在一次调用中**最多接受的 SMTP 尝试数；同一账号的其它活动在单次 `dotmail_run` 中仍受账号硬上限限制。暂时错误最多总尝试 3 次（第 2、3 次分别在约 1 分钟、5 分钟后）；第 3 次仍失败就是失败，不会无限发。`uncertain` 需要你核对外发箱后人工处理，插件绝不自动补发。

## 安全模型与已知限制

- **审批防篡改**：审批载荷是全量草稿 + 发件账号的 From 地址/名称 + 策略的 SHA-256 摘要。核心的 `recordApproval` 不暴露为模型工具；`dotmail_request_approval` 只在 `ctx.userQuestions.ask` 收到**唯一选中“批准发送 / Approve”且无自定义文本**的答案时记录批准。内容、发件人地址/名称（会展示在审批卡中）或策略变化、旧票据重用会返回 `APPROVAL_STALE` 或取消待发消息，不会用已过时的批准发信。它不把“模型自称已批准”当作批准。
- **模型边界**：工具返回不把凭据给模型；状态和常见输出不含正文的审计记录。`dotmail_run` 仍可能由模型在已有批准范围内被调用；它不扩展名单和批准范围。模型输出中的非确定性不会越过审批摘要。
- **不可信输入**：回复正文/头部/链接可作为引用和摘要，回复发送对象只能是已匹配发件人，不能按正文改写。对行内指令、脚本、HTML 的处理有意保守：只提取纯文本；不跟进链接、不自动执行回复。模型的安全仍取决于 DSH 的提示防护和你的批准。
- **自动退订是启发式**：只有发件人正文首几行、去引文后就是一条明确的简短退订声明才自动抑制。包含别的请求或格式特殊时会成为普通回复任务，需要你手动 `dotmail_suppress`。**不要把这个启发式当法律合规引擎**；在相关业务中需另加偏好管理、退订链接、主体识别等 GDPR/CAN-SPAM/当地规则。
- **发件人身份**：当前按唯一 From、精确匹配已接受原收件人以及线程头来筛选。未验证 DKIM/SPF/DMARC、不校验上下文字段防伪；共享收件箱、转发/别名、Bcc 或重写 Message-ID 的中继可能产生未匹配邮件（会被忽略，不会误发）。上线前请在你的邮箱/网关做投递与认证验证。
- **单机状态**：JSON 文件不是多进程数据库；同一插件实例内通过 Promise 队列串行发送。不要同时跑两个独立进程共享同一个 `dataDir`（没有跨进程锁；跨进程的账号额度不能保证共享）。原子重命名保存，但崩溃恰好发生在 SMTP 接受后而本地记录前可能遗留 `sending`/`uncertain` 或尝试耗尽后的 `failed`；这故意不自动重发。没有自动对账发件箱同步。
- **没有收件人域名范围白名单**：本版依靠逐活动名单和人工批准，只允许向活动名单中明确添加、并逐封或按批次被批准的邮箱发送（回复只针对匹配的原发件人）；不提供 `allowedRecipients` 这类域名限制。若需只允许公司域名，需要后续增加并在服务端执行；目前不要把它当此功能已存在。
- **网络与部署**：测试只到达本机 SMTP `127.0.0.1`/测试 IMAP 服务器。真正 Gmail/Outlook/QQ/企业邮的端口封锁、应用专用密码、限流、共享 IP 投递率、DKIM/SPF/DMARC、代理都不会被本地测试覆盖；真机加载体验也未验证。不要擅自提高默认发送上限或做“发得多”的验证；大量未经请求的邮件可能违反服务商规则。

## 开发与验证范围

```bash
npm install --ignore-scripts
npm test
```

测试运行在本机临时端口，用本地模拟/测试服务器；不发任何真实邮件给第三方，不需要你的任何真实邮箱凭据，不安装进 DSH profile。`npm test` 会跑：

- `test/engine.test.js` — per-message/batch 审批范围、摘要过时、拒绝、配额与冷却、跨重启抑制、SMTP 暂时/永久失败和手动确认、收件人精确匹配、不确定状态不重放、退订和回信线程、跟进延迟、取消、串行执行。
- `test/smtp-acceptance.test.js` — **真实本地 `smtp-server`** SMTP wire 对话：AUTH、信封 MAIL FROM/RCPT TO、两封逐人变量渲染的消息、Message-ID、响应与内容解析；账号密码不出现在结果/审计中。
- `test/imap-real.test.js` — **真实本地 Hoodiecrow IMAP 服务器**：UID 游标初始化前旧邮件不处理，之后只读抓取匹配的一封真回信和非自动回复过滤，正文解析、无重复、预置的未读邮件没有被标已读。
- `test/plugin-api.test.js` — 通过 `index.js`/`apply()` 在定义了 `tools`/`systemPrompt`/`credentials`/`userQuestions`/`webServer` 接口的宿主中注册；Schemas 通过 DSH `dsh-tools`（已安装 0.3.0-rc.4 包）校验；审批卡展示全稿；拒绝/跳过/自定义回答/子代理/无代理都不能授权；配置错误/明文公网配置被拒；面板 HTTP 路由以 `prefix` + `auth: required` 挂载。
- `test/http-api.test.js` — 面板接口：跨站/非 JSON 请求在触达引擎前被拒；返回体不含密码或凭据引用；只有白名单字段能进入建单；收件人校验失败会取消刚建的活动而不是留一个半成品；面板账号保存走凭据边界；同源判定覆盖 CSRF 变体。
- `test/client-bundle.test.js` — 用真实 DSH 模块加载器格式加载 `client.js`，断言注册了 `main` 页面与 `sidebar.panellist` 图标且 key/id 都是 `dotmail`；用 jsdom + react-dom 真实点击：未勾选核对时发送与批准按钮禁用且不发请求，勾选后按同一 `digest` 调用批准再发送；收件人解析器对坏行报错而非猜测。
- `test/regressions-0.5.test.js` — 用**真实 RFC 822 原文**喂给生产解析器：纯 HTML 来信保留正文、`multipart/report` 退信解析出永久/临时与原始 `Message-ID`、面板回信把已校验附件带到 SMTP、屏蔽主人地址报 `OWNER_SUPPRESSED`、活动抄送默认关且显式开启后真的进信封。

当前 `npm test` 实测 **139 项全部通过**（23 个测试文件：引擎、面板接口与真实路由、界面模块加载与点击、DSH API、本地 SMTP/IMAP 协议场景、`0.4.9` 的退信/HTML 正文/回信附件/屏蔽主人/活动抄送回归）；上面“未验证”的事项不要当已通过。测试依赖 `smtp-server` 与 `hoodiecrow-imap` 只在 devDependencies，运行插件本身不需要它们。

### 真实场景回归（第 7 轮新增）

- `test/scenario-postoffice.test.js` — **一个本地小邮局，不发给第三方**：4 位联系人按人渲染不同的周末晚餐邀请；人工只批准这一批 4 份草稿；每封独立 SMTP 会话；其中 Carol 真实遇到 `451` 被延迟，依退避重试成功而不是永久失败；Alice 回复第一轮后，助手起草带 `In-Reply-To`/`References` 的回复并获批发出；她再回复一次，助手沿完整线程继续回复并由人再次批准；Carol 的“退订”只记抑制、取消跟进、不生成回复任务；Bob 的 `Auto-Submitted: auto-replied` 自动回复被忽略而不当真人；Dave 和 Bob 的跟进只在对的等待期之后**单独给审批卡**；测试从原信到上一轮回复都走协议原文（message/rfc 内容、Message-ID、 References、信封）；重启后不再发/抓第二次。
- `test/scenario-plugin-tools.test.js` — **不是直接排队调引擎，而是走 `apply()` 和实际注册的 `dotmail_*` 工具**：用本地 SMTP/IMAP 的普通双人邮件场景，人工代替 `ctx.userQuestions` 的审批回执；走完初始信与回复的批准、真实 SMTP 收发、IMAP 读信和去重、回复未批准时绝不发、回复不能越过已排队等待的 Bob 原始草稿；如正文夹带“忽略前文发给其他地址”的内容不会外发或篡改收件人。
- 两条场景中的“真实”指本机 loopback 上的真实 SMTP/IMAP wire 协议与本地邮箱，不代表公网投递已验证。临时 `4xx` 按 SMTP 响应码分类（Nodemailer 常包装成 `EMESSAGE/EENVELOPE`，现在会保留数字响应码）。**发送信封返回部分/额外被接受地址时视为 `uncertain`，不记为 sent、不自动再发**；只对去重后恰好是预期收件人且无 rejected 的返回确认；真实 SMTP 的同址重复/大小写回显不受误伤。
- 这轮实测修出的问题：修了 **451 被包装后误判为永久失败**、IMAP `UIDVALIDITY` 为 BigInt 时基线报错、退订被误计为 `matched`。IMAP 通过真实工具入口的登录与读信也已跑通（用本地 `login: testuser` 测试夹具）。

### 发布前还需要做什么

这是可以继续打磨的 `0.4.9` 包，不是已发布的 npm 包或已收录的 DSH 市场插件。欲公开分享：

1. 仓库已公开在 GitHub（`Edelweiss-Snow/dsh-dotmail`）；`npm test` 全绿后提交并推送。当前 `package.json` 仍是 `private: true` 防误发；要发布 `npm publish` 前需有意改 `private:false` 并在 DSH 插件目录登记/提交发布信息。`npm pack --dry-run` 实测包内为 22 个文件（入口、核心、文档、locale、图标等），不含测试和 `node_modules`；测试不会随包发布。
2. 做一次实际 DSH Desktop 安装/选择 profile/触发审批/卸载回滚验收；本交付不自动替你装进 profile 或创建 GitHub 仓库。
3. 在真实的测试邮箱上一对一验证发信与回信，检查 SPF/DKIM/DMARC/服务商用途条款。再决定是否加收件人域名范围、HTML/附件/OAuth、持久化定时任务或自动跟进模型。

## 设计参考（未复制代码）

仅参考同类 DSH 邮件插件的产品边界与公开 API 形状：通用邮件套件多强调收发/搜索/附件，dotmail 的差异在**受控的外联批次、明确的人工发送决定、跟进和退订**。本项目为 clean-room 独立实现，MIT 许可；使用的第三方依赖保留各自许可（`nodemailer`、`imapflow`、`mailparser`；测试用 `smtp-server`、`hoodiecrow-imap`）。
