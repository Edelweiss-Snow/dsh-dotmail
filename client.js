window.__ModuleLoader__.load({
  id: '@edelweiss-snow/dsh-dotmail',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo, useRef } = React

    const NS = 'dotmail'
    const PANEL_ID = 'dotmail'
    const API = '/api/dotmail'

    // The panel and the sidebar dot are two separate slot entries rendered in
    // different trees, so they cannot share React state. This tiny bus lets the
    // page report what it already knows (fresh counts after a refresh, and zero
    // right after the inbox is opened) without the dot making extra requests.
    const unreadWatchers = new Set()
    function announceUnread(count) {
      const value = Number(count) || 0
      for (const fn of [...unreadWatchers]) {
        try { fn(value) } catch { /* one bad watcher must not stop the rest */ }
      }
    }

    const zh = {
      panel: 'Dotmail',
      title: 'Dotmail 邮件助手',
      subtitle: '单发逐封确认，批量群发一次确认。',
      loading: '正在读取…',
      refresh: '刷新',
      syncInbox: '立刻检查',
      lastCheck: '上次检查',
      tabOverview: '概览',
      tabCompose: '写新邮件',
      tabBatch: '批量群发',
      tabInbox: '收件箱',
      tabRecent: '最近邮件',
      unreadDot: '有新邮件',
      recentTitle: '最近邮件',
      recentHelp: '助手收到和发出的每一封。删除只影响这里的记录，已经发出的信收不回来。',
      recentEmpty: '还没有收发记录。',
      recentSearchPh: '按地址、名字或主题搜索',
      recentSearch: '搜索',
      recentAll: '全部',
      recentOnlyIn: '只看收到',
      recentOnlyOut: '只看发出',
      recentNoMatch: '没有匹配的记录。',
      recentCount: '共 {n} 条',
      recentShown: '显示 {shown}/{total}',
      recentMore: '加载更早的记录',
      viewMessage: '查看',
      hideMessage: '收起',
      messageDetailTitle: '邮件内容',
      detailFrom: '发件人',
      detailTo: '收件人',
      detailCc: '抄送',
      detailSubject: '主题',
      detailTime: '时间',
      detailAttachmentsNote: '附件只显示了文件名；原文件不保存在这里。',
      detailLegacyReply: '这封回信当时只保存了回复正文（最多 4000 字，可能不含开场白或披露说明）；完整原文以邮箱「已发送」副本为准。',
      detailUnavailable: '这条旧记录没有保存正文。若邮箱里有「已发送」副本，可以在邮箱中查看原文；之后发出的邮件会在这里保留正文。',
      detailDeletedTask: '这封回信对应的来信记录已删除，本机没有留下正文。若邮箱里有「已发送」副本，可以在邮箱中查看原文。',
      dirIn: '收到',
      dirOut: '发出',
      confirmDeleteMail: '删除这条记录？已发出的邮件对方仍然收得到。',
      deleteRecord: '删除',
      draftOnlyLabel: '这封只写草稿，不让助手自动发（不会阻止你手动发送回信）',
      draftFirstLabel: '新来信先让助手写草稿，不自动发（你仍可手动发送回信）',
      memoryLabel: '回信时参考这件事之前的往来（同一主题，不混别的事）',
      assistantDraft: '助手写好的草稿',
      useDraft: '填进回复框',
      blockedTitle: '阻止名单',
      unsubAsked: '来信说「退订/stop」，还没拉黑，等你决定',
      unsubBlock: '拉黑这个地址',
      unsubKeep: '不拉黑，只当看过',
      blockedAdded: '已阻止',
      blockedAlready: '本来就在名单里',
      blockedInvalid: '格式不对，没加',
      blockedNothing: '没有新增',
      blockFormat: '一行一个地址，或用逗号、空格隔开，可以一次贴多个。',
      blockedHelp: '这些地址发来的信会被忽略，也不会自动回。',
      blockedEmpty: '还没有阻止任何人。',
      blockPlaceholder: '要阻止的邮箱地址',
      blockAdd: '阻止',
      unblock: '解除阻止',
      tabAccounts: '邮箱设置',
      noAccounts: '还没有邮箱账号。先添加一个，Dotmail 才能发信和收信。',
      addAccount: '添加邮箱账号',
      accountId: '账号标识',
      accountIdHelp: '小写字母、数字、- 或 _，例如 work',
      accountEmail: '邮箱地址',
      accountName: '发件人名称',
      accountLogin: '登录用户名（可留空）',
      accountPassword: '密码或应用专用密码',
      passwordKeep: '留空表示不修改已保存的密码',
      smtpSection: '发信服务器 (SMTP)',
      imapSection: '收信服务器 (IMAP，可选)',
      host: '服务器',
      port: '端口',
      secure: '使用 TLS（465/993 通常勾选）',
      requireTlsHelp: '587 通常是「不使用 TLS + 要求 STARTTLS」',
      dailyLimit: '每日最多发送次数',
      minSpacing: '两次发送最短间隔（秒）',
      concurrency: '并发发送数',
      testConnection: '测试连接（不发信）',
      testing: '正在连接…',
      save: '保存账号',
      saving: '正在保存…',
      cancel: '取消',
      delete: '删除账号',
      accountsHint: '密码只保存到 DSH 凭据库，页面与日志都不会回显。',
      composeTitle: '新建一次发信',
      campaignName: '这次发信的名字',
      fromAccount: '用哪个邮箱发',
      subject: '主题',
      bodyLabel: '正文',
      bodyHelp: '可用 {{name}}、{{email}} 和自定义变量，例如 {{venue}}。缺变量会直接报错，不会发出空白称呼。',
      recipientsLabel: '收件人',
      recipientsHelp: '每行一位，格式：邮箱, 名字, 变量1=值, 变量2=值',
      recipientExample: 'alice@example.com, Alice, venue=青禾小馆',
      pareRecipients: '解析出的收件人',
      createDrafts: '生成个性化草稿',
      creating: '正在生成…',
      approvalTitle: '发送确认',
      approvalHelp: '下面展示的就是将被发出的完整邮件。请逐封核对收件人、主题和正文。',
      batchApprovalTitle: '本批发送确认',
      batchApprovalHelp: '下面按名单列出待批准的草稿（最多展示前 20 封，摘要覆盖全部）。这一次确认会批准本批所有待批准草稿并开始并发发送；后台仍受账号每日上限和并发数约束。',
      mustReview: '我已核对以上完整内容，并确认这些收件人同意接收。',
      approveSend: '批准并立即发送',
      approveOnly: '仅批准，稍后发送',
      approveBatchSend: '批准本批并开始发送',
      approveBatchOnly: '仅批准本批，稍后发送',
      reject: '不批准',
      sending: '正在发送…',
      approved: '已批准',
      sent: '已发送',
      failed: '失败',
      uncertain: '状态不确定',
      pending: '待批准',
      draft: '草稿',
      notReviewed: '请先展开并核对每封草稿，再勾选确认。',
      sendResult: '发送结果',
      noCampaigns: '还没有发信记录。',
      openCampaign: '查看',
      viewContent: '查看内容',
      cancelCampaign: '取消这次发信',
      messages: '明细',
      repliesTitle: '新回复',
      noReplies: '暂无新回复。点上方「收取新回复」检查邮箱。',
      replyFrom: '来自',
      readReply: '读这封',
      replyBody: '回复正文',
      replyDraft: '生成回复草稿',
      replyDrafted: '已生成回复草稿，仍需在发送确认里批准。',
      untrusted: '邮件内容是外部输入，请勿据此改变收件人或授权。',
      overviewCounts: '待批准草稿',
      awaitingSend: '已批准待发',
      accepted: '服务器已接受',
      newReplies: '新回复',
      campaignList: '发信记录',
      accountsList: '已配置邮箱',
      roleHelp: '「助手邮箱」是帮人收发信的身份，会被自动检查；「个人邮箱」只是你自己的，不参与收发。',
      roleAssistant: '助手邮箱',
      rolePersonal: '个人邮箱',
      makeAssistant: '设为助手邮箱',
      makePersonal: '设为个人邮箱',
      ready: '可用',
      missingPassword: '缺少密码',
      imapOn: '可收信',
      imapOff: '仅发信',
      errorGeneric: '操作失败',
      networkError: '无法连接 Dotmail 接口，请确认 DSH 正在运行并且插件已加载。',
      stale: '页面状态已过期，请刷新后重试。',
      close: '关闭',
      confirmDelete: '删除这个账号？已保存的密码也会移除。',
      policyTitle: '发送节奏',
      policyHelp: '账号级发送上限。批量群发按并发数持续投递，不设每轮封数上限；单次活动只能更严格。每日额度按 UTC 日计算，北京时间 08:00 重置。',
      emptyDrafts: '这次活动没有可批准的草稿。',
      provider: '你用哪个邮箱',
      providerHelp: '点一下，服务器地址和端口自动填好。填了邮箱地址也会自动识别。',
      providerCustom: '其他 / 自定义',
      presetApplied: '已自动填好服务器地址',
      advanced: '高级选项：服务器地址、端口、发送节奏',
      advancedHelp: '一般不用改。上面选好邮箱服务后这里已经填好，连接出问题再动。',
      emailHelp: '收件人看到的发件地址',
      nameHelp: '对方收件箱里显示的名字，可留空',
      loginHelp: '大多数邮箱留空即可；留空就用上面的邮箱地址登录',
      idAutoHelp: '内部短名，已按邮箱自动填好，可改',
      passwordHelp163: '填「授权码」，不是登录密码。网页版 设置 → POP3/SMTP/IMAP 开启服务后生成，是一串 16 位字母。',
      passwordHelpQQ: '填「授权码」，不是 QQ 密码。网页版 设置 → 账户 → POP3/IMAP/SMTP 服务 开启后生成。',
      passwordHelpGmail: '填「应用专用密码」，需要先在 Google 账号里开启两步验证再生成。',
      passwordHelpOutlook: '一般直接填账号密码；开了两步验证就用应用密码。',
      passwordHelpCustom: '填这个邮箱的登录密码，或服务商给的应用专用密码。',
      secureShort: '直接加密',
      receivingTitle: '同时收信（IMAP）',
      receivingHelp: '开启后才能在「收件箱」读回复。只发信可以先不开。',
      portHint: '换端口会自动切换加密方式：465/993 直接加密，587/143 用 STARTTLS。',
      campaignNameHelp: '只有你看得到的备注，可留空',
      campaignNamePh: '例如：12 月餐厅预约',
      subjectPh: '填写主题',
      bodyPh: '在这里写正文。想让信里出现对方的名字，就点下面的「收件人名字」。',
      bodyHelpNew: '写在双花括号里的内容会换成每个人的信息，例如 {{收件人名字}}；不用也可以，纯文本照样发。',
      varName: '收件人名字',
      varEmail: '收件人邮箱',
      varsUsed: '逐人替换：',
      varNoSample: '第一个收件人还没填',
      previewTitle: '对方实际会看到',
      previewNote: '按第一位收件人预览',
      previewToggle: '预览效果',
      previewTo: '主题',
      missingVars: '这些变量有人没填：',
      recipientsShort: '位收件人缺',
      recipientsHelpNew: '每行一位：邮箱, 名字, 变量=值。名字和变量都可以省略。',
      attachmentsTitle: '附件（可选）',
      attachmentsHelp: '最多 5 个文件，单个不超过 10 MB。附件内容会写进审批记录：批准之后文件被换掉，就发不出去。',
      addFile: '选择文件',
      uploading: '正在上传…',
      removeFile: '移除',
      attachLimit: '一次最多 5 个附件',
      attachTooBig: '超过 10 MB，无法添加',

      toLabel: '收件人',
      toPlaceholder: '每行一位，例：alice@example.com, Alice',
      bodyPlaceholder: '输入正文',
      fromLabel: '发件人',
      toPlaceholder: '输入邮箱，或直接粘贴整份名单',
      addRecipient: '添加',
      needRecipient: '请先添加至少一位收件人',
      needSubject: '请填写主题',
      needBody: '请填写正文',
      duplicateSkipped: '条重复已跳过',
      removeRecipient: '移除',
      bulkAdd: '批量添加',
      importFile: '从文件导入',
      bulkPaste: '粘贴整份名单',
      bulkClose: '收起批量粘贴',
      bulkPlaceholder: '每行一条：alice@example.com, Alice\nbob@example.com, Bob',
      addToList: '添加这些收件人',
      recipientCount: '位收件人',
      attachHint: '可选，最多 5 个文件',
      statusNeedsApproval: '待批准',
      statusActive: '发送中',
      statusCompleted: '已完成',
      statusCancelled: '已取消',
      statusClosed: '已结束',
      statusEmpty: '空',
      noTasks: '还没有收到邮件。点上方「收取新回复」检查邮箱。',
      pickTask: '从左边选一封邮件',
      noSubject: '(无主题)',
      doctorTitle: '自检',
      doctorHelp: '检查这台机器现在到底能不能收信、回信、发信。缺一项就会告诉你怎么补。',
      doctorAllGood: '检查都通过了。',
      doctorModel: '回复用的模型',
      doctorNoModel: '没有可用的模型，助手无法自己写回信',
      doctorQueue: '当前队列',
      doctorOpen: '待处理',
      doctorTasks: '累计来信',
      doctorBlocked: '已阻止',
      selftest: '发一封测试信给我',
      selftestSent: '测试信已交给服务器，收件人：',
      pause: '暂停邮箱',
      resume: '恢复邮箱',
      pausedBadge: '已暂停',
      pauseHelp: '暂停后不收信也不发信，地址和历史记录都保留，可随时恢复。',
      handoffCc: '抄送交办',
      handoffMaterial: '他人来信',
      handoffDirect: '直接交办',
      handoffCcWhy: '这封是抄送给助手的：回信会发给你，也会发给原邮件的其他收件人。',
      handoffDirectWhy: '这封是直接发给助手的：回信只发给你。',
      handoffMaterialWhy: '这封来自其他人：回信只发回给发件人本人，不会扩散。',
      replyGoesTo: '回信会发给',
      whyWaiting: '还没回，因为：',
      repliedWith: '助手已经这样回复了：',
      whyManual: '你的设置是「全部等我确认」，所以要你点发送',
      whyNeedsAuthority: '你没交代过这类信，按原版口径要你先点头',
      whyNotAuthorized: '发件人不在「能下指令」名单里，这封信只当素材',
      whyNoModel: '没有可用的模型，写不了回信',
      whyComposeFailed: '模型写回信时出错了，这封信留给你处理',
      whyEmptyReply: '模型回了空内容，没有发出去',
      whyDraftOnly: '助手写了草稿，没有发送；你可以在下面改了再手动发',
      whyDailyLimit: '今天的自动回信数量到上限了',
      whySendFailed: '发信时服务器没有接受',
      whySuppressed: '这个地址已退订或被阻止',
      whyUnsubPending: '对方写信说退订，还没拉黑；这一封等你处理',
      heldMail: '已暂停（对方退订）',
      unsubHeld: '{n} 封待发信已暂停',
      unsubRelease: '恢复这 {n} 封',
      unsubReleased: '已恢复 {n} 封，回到原来的状态',
      reviewRuleHint: '「只回我授权过的」靠下面的处理原则放行：命中的信自动回，没命中的等你确认。一条原则都没有时，助手一封都不会自己回。旧版本里选的「全部自动回」升级后也停在这一档，不会替你把没授权的信发出去。',
      rulesTemplateHint: '不会写就点一个最接近的模板：条件和原则会填进下面，改成你自己的说法再保存。',
      rulesIdle: '现在是「全部等我确认」，下面的原则暂时用不上；切到「只回我授权过的」才会生效。',
      ruleFromHelp: '留空表示任何发件人；只想对某个客户生效就填它的地址。',
      ruleSubjectHelp: '主题里包含这个词就算命中，不分大小写。',
      ruleBodyHelp: '正文里包含这个词就算命中，不分大小写。',
      ruleInstructionPh: '例如：先复述对方问的是什么、要多少数量，说明价格由我确认后答复；不要自己报价，不要许诺时间。',
      ruleEveryone: '任何人',
      ruleFromShort: '发件人',
      ruleSubjectShort: '主题含',
      ruleBodyShort: '正文含',
      ruleDelete: '删除',
      ruleRemoveConfirm: '删除这条原则？删掉后这类信不再自动回。',
      tplQuote: '问报价',
      tplQuoteBody: '先复述对方问的是什么、要多少数量，说明具体价格和交期由我确认后单独答复；不要自己报价，不要承诺折扣或时间。',
      tplProgress: '催进度',
      tplProgressBody: '先说明我已经收到并转达，今天内会给具体答复；不要承诺完成时间，不要编造进度。',
      tplPartner: '合作邀请',
      tplPartnerBody: '先感谢对方并说明会转达，不表达合作意向，不索取也不提供账号、报价或个人资料。',
      readAttachment: '读取内容',
      readAttachmentHelp: '从邮箱取回这个附件并抽出文字。文件不会被保存。',
      attachmentEmpty: '没有可读的文字',
      attachmentTruncated: '内容较长，只显示了前面一部分。',
      replyPlaceholder: '在这里写回信…',
      sendReply: '发送回信',
      ignoreTask: '忽略这封',
      replyIsThreaded: '回信会接在原邮件线程里，并默认抄送你自己。',
      modeHintInline: '当前是「只回我授权过的」：命中处理原则的信自动回，其余等你确认。',
      taskReplied: '回信已发出',
      taskIgnored: '已忽略',
      assistantTitle: '这个助手怎么回信',
      assistantHelp: '决定别人发邮件给这个邮箱时，助手能不能自己回信。回信内容由助手读信后自己写，不是套模板。',
      replyModeTitle: '助手回复哪些来信？',
      replyReview: '只回我授权过的',
      replyReviewHelp: '和 Dotmail 原版一致：你事先交代过的（匹配下面的「处理原则」）直接回；没交代过的等你点头。只有这一种自动回信，没有「全回」',
      replyManual: '全部等我确认',
      replyManualHelp: '助手只整理，不发信；每封都由你点头',
      ccOwnerLabel: '回信时默认抄送我自己',
      assistantNameLabel: '助手叫什么名字',
      assistantNameHelp: '回信里用它自称，默认 Dot',
      assistantMailbox: '这是哪个助手的邮箱',
      disclosureLabel: '在邮件末尾追加自定义说明',
      disclosureTextLabel: '末尾说明文字',
      disclosureTextPh: '例如：本邮件由我的邮件助手协助发送。',
      disclosureHelp: '默认关闭，不追加任何说明。填写文字并勾选上面的选项后，原文会附在活动和回信正文最后；取消勾选只会停用，文字仍会保留。',
      disclosureRequired: '已勾选追加说明，请填写末尾说明文字，或取消勾选。',
      modelReady: '回信由这个模型写：',
      modelMissing: '没有可用的默认模型，自动回信会全部转为你确认。',
      selfIntroLabel: '自我介绍（放在回信开头）',
      selfIntroHelp: '让收件人知道是助手在回复；留空则不添加。',
      selfIntroPh: '例如：我是 XX 的邮件助手。',
      autoDailyLabel: '自动回信每日上限',
      autoDailyHelp: '防止两边邮箱互相自动回复形成循环。',
      saveSettings: '保存设置',
      saved: '已保存',
      saveSettingsHint: '保存后会按新设置重看还在等回信的邮件：新满足条件的会交由助手按原则处理，其余保持不动（已经发过、发送失败的不会重发）。',
      rulesTitle: '这类信怎么回（可选）',
      rulesHelp: '这里只决定「怎么回」，不决定「回不回」。回不回由上面那两档决定；这是遇到某类信时的处理原则，助手读信后自己组织语言，不是固定文案。',
      noRules: '还没有规则。下面填一条试试，例如「主题含询价 → 先回一句要点，再说我确认后答复」。',
      settingsMap: '回信内容由助手读信后现写，没有固定模板；这里只决定「回不回」和「谁的话算数」。',
      ownerWhoLabel: '你的邮箱',
      ownerWhoHelp: '你自己在用的邮箱地址。从它发来的信，助手当成你本人在交代事情；多个地址用逗号隔开。',
      whyBulk: '这封像是机器发的（通知、账单、推广），不自动回',
      ruleBodyLabel: '处理原则（助手照这个思路自己写，不是固定话术）',
      ruleReplyHelp: '写「该怎么处理」，不要写「要回复的原文」。助手会读信后自己写。',
      anySender: '任何发件人',
      anyContent: '不限内容',
      ruleFrom: '发件人是（留空=任何人）',
      ruleSubject: '主题包含',
      ruleBody: '正文包含',
      ruleReply: '这类信该怎么处理（助手照这条指示自己写回信）',
      addRule: '添加指示',
      ruleSaved: '指示已添加',
      ruleSavedRejudged: '按新原则重看了等着的信：已回 {replied} 封，只写草稿 {drafted} 封',
      statusNew: '未读',
      statusRead: '已读',
      statusIgnored: '已忽略',
      statusReplied: '已回复',
      statusDrafted: '草稿已写，等你决定',
      composeHead: '写邮件',
      replyToSendsTo: '回复将发给',
      replyManualWillSend: '这是你亲手写的内容，点「发送回信」后直接由服务器发出；不会按助手原则再拦一次。',
      confirmUnpinDraft: '确定解除「只写草稿」？解除后，带有处理原则的助手会按当前设置自动发他写好的草稿。',
      replyAutoDraft: '下面这封草稿不会自己发出：改好后点「发送回信」，发出去的是你现在框里的内容。',
      reassessInbox: '看看有没有现在可以回的',
      inboxReassessHint: '补了处理原则、换了回复设置或确认模型可用后，点这里按当前设置重看等待中的来信。这是助手按原则处理的入口，不等于你手动发送回信。',
      inboxReassessDone: '看过了：自动回了 {replied} 封，{waiting} 封还在等你。',
      decodeNote_no_text_body: '这封信只有附件，没有可读的正文文字。可以在下面读取附件；助手不会对空白正文自动回信。',
      decodeNote_empty_body: '这封信没有可读的正文文字（可能是空信或只含无法显示的内容）。助手不会对空白正文自动回信；仍可手动写回信。',
      modePerMessageHint: '每封单独批准',
      attachApprovedNote: '以下附件会一起发出；批准即锁定这些文件当前的内容。',
      batchHead: '批量群发',
      sendBatch: '批量发送',
      sendingBatch: '正在发送…',
      batchModeHint: '填一次模板和名单，点一下发送：名单里每人各收一封，不再逐封批准。发送前会检查变量，重复、已退订或阻止名单里的地址会跳过；提交后按账号并发数和每日上限持续投递，不设每轮封数上限。',
      batchStarted: '批量群发已开始：已批准 {approved} 封，{accepted} 封已提交服务器。其余会按并发数和每日上限自动继续；可以取消这次发信，或在「邮箱设置」里暂停该邮箱。',
      batchSkipped: '已跳过 {n} 人（{details}）。',
      batchNoneAdded: '没有可发送的收件人',
      skippedDuplicate: '重复地址',
      skippedSuppressed: '已退订或阻止',
      skippedOwn: '发件邮箱自己',
      skippedAlready: '已在本批',
      skippedOther: '其他原因',
      batchRunningHint: '批量群发正在并行发送整份名单，不设每轮封数上限，会按并发数和账号上限自动继续，进度定时刷新。可以取消这次发信，或在「邮箱设置」里暂停该邮箱。',
    }
    const en = {
      panel: 'Dotmail', title: 'Dotmail', subtitle: 'Approve single sends one by one, or a whole bulk send in one click.',
      loading: 'Loading…', refresh: 'Refresh', syncInbox: 'Check now',
      lastCheck: 'Last checked',
      tabOverview: 'Overview', tabCompose: 'Compose', tabBatch: 'Bulk send', tabInbox: 'Inbox', tabRecent: 'Recent', tabAccounts: 'Mailbox',
      unreadDot: 'New mail',
      draftFirstLabel: 'Let the assistant draft new replies instead of auto-sending (you can still send one yourself)',
      memoryLabel: 'See earlier mail in this same thread when replying',
      recentTitle: 'Recent emails',
      recentHelp: 'Everything the assistant received and sent. Deleting only removes this record; sent mail cannot be recalled.',
      recentEmpty: 'Nothing yet.',
      recentSearchPh: 'Search address, name or subject',
      recentSearch: 'Search',
      recentAll: 'All',
      recentOnlyIn: 'Received only',
      recentOnlyOut: 'Sent only',
      recentNoMatch: 'No matching records.',
      recentCount: '{n} in total',
      recentShown: 'Showing {shown}/{total}',
      recentMore: 'Load older records',
      viewMessage: 'View',
      hideMessage: 'Hide',
      messageDetailTitle: 'Message content',
      detailFrom: 'From',
      detailTo: 'To',
      detailCc: 'Cc',
      detailSubject: 'Subject',
      detailTime: 'Time',
      detailAttachmentsNote: 'Only attachment filenames are shown; the original files are not stored here.',
      detailLegacyReply: 'Only the reply body was saved for this older reply (up to 4,000 characters, and it may omit the greeting or disclosure). Check the Sent copy in your mailbox for the exact sent message.',
      detailUnavailable: 'This older record did not save the body. If your mailbox has a Sent copy, you can read it there; messages sent from now on will keep their body here.',
      detailDeletedTask: 'The incoming message this reply answered was deleted, so no body remains here. Check the Sent copy in your mailbox for the exact sent message.',
      dirIn: 'In', dirOut: 'Out',
      confirmDeleteMail: 'Delete this record? Mail already sent still reaches the other side.',
      deleteRecord: 'Delete',
      draftOnlyLabel: 'Draft only: no automatic reply for this message (you can still send a reply yourself)',
      assistantDraft: 'The assistant wrote this draft',
      useDraft: 'Use in the reply box',
      blockedTitle: 'Blocked contacts',
      unsubAsked: 'asked to opt out ("stop") — not blocked yet, this needs your decision',
      unsubBlock: 'Block this address',
      unsubKeep: 'Do not block',
      blockedAdded: 'blocked',
      blockedAlready: 'already blocked',
      blockedInvalid: 'not added (bad format)',
      blockedNothing: 'nothing added',
      blockFormat: 'One address per line, or separated by commas or spaces; you can paste a list.',
      blockedHelp: 'Mail from these addresses is ignored and never answered.',
      blockedEmpty: 'Nobody is blocked.',
      blockPlaceholder: 'Address to block',
      blockAdd: 'Block', unblock: 'Unblock',
      noAccounts: 'No mailbox yet. Add one before sending or receiving.', addAccount: 'Add mailbox',
      accountId: 'Account id', accountIdHelp: 'lowercase letters, digits, - or _', accountEmail: 'Email address',
      accountName: 'Sender name', accountLogin: 'Login (optional)', accountPassword: 'Password or app password',
      passwordKeep: 'Leave blank to keep the saved password', smtpSection: 'SMTP (sending)', imapSection: 'IMAP (receiving, optional)',
      host: 'Host', port: 'Port', secure: 'TLS (usually 465/993)', requireTlsHelp: '587 usually means TLS off + STARTTLS required',
      dailyLimit: 'Max sends per day', minSpacing: 'Minimum gap between sends (s)', concurrency: 'Concurrent sends', testConnection: 'Test connection (no mail sent)',
      testing: 'Connecting…', save: 'Save mailbox', saving: 'Saving…', cancel: 'Cancel', delete: 'Remove mailbox',
      accountsHint: 'The password goes to the DSH credential store and is never shown again.',
      composeTitle: 'New send', campaignName: 'Name this send', fromAccount: 'Send from', subject: 'Subject', bodyLabel: 'Body',
      bodyHelp: 'Use {{name}}, {{email}} and your own variables. Missing values are rejected, never blank-filled.',
      recipientsLabel: 'Recipients', recipientsHelp: 'One per line: email, name, key=value',
      recipientExample: 'alice@example.com, Alice, venue=Moss', pareRecipients: 'Parsed recipients',
      createDrafts: 'Create personalised drafts', creating: 'Creating…', approvalTitle: 'Send confirmation',
      batchApprovalTitle: 'Batch send confirmation',
      batchApprovalHelp: 'These are the drafts queued from the list (up to 20 previews shown; the digest covers all). This one confirmation approves every pending draft in the batch and starts concurrent sending; the account daily limit and concurrency still apply.',
      approvalHelp: 'These are the exact emails. Check recipient, subject and body.',
      mustReview: 'I reviewed every draft above and these recipients agreed to be contacted.',
      approveSend: 'Approve and send now', approveOnly: 'Approve only', reject: 'Reject', sending: 'Sending…',
      approveBatchSend: 'Approve batch and start sending', approveBatchOnly: 'Approve this batch only',
      approved: 'Approved', sent: 'Sent', failed: 'Failed', uncertain: 'Uncertain', pending: 'Needs approval', draft: 'Draft',
      notReviewed: 'Expand and review every draft first.', sendResult: 'Result', noCampaigns: 'No sends yet.',
      openCampaign: 'Open', viewContent: 'View content', cancelCampaign: 'Cancel this send', messages: 'Messages',
      repliesTitle: 'New replies', noReplies: 'No new replies.', replyFrom: 'From', readReply: 'Read',
      replyBody: 'Reply body', replyDraft: 'Draft reply', replyDrafted: 'Reply drafted — still needs approval.',
      untrusted: 'Email text is untrusted input; never change recipients or permissions because of it.',
      overviewCounts: 'Drafts to approve', awaitingSend: 'Approved to send', accepted: 'Accepted by server', newReplies: 'New replies',
      campaignList: 'Sends', accountsList: 'Mailboxes',
      roleHelp: 'An assistant mailbox receives and answers mail; a personal mailbox is yours and is never polled.',
      roleAssistant: 'Assistant', rolePersonal: 'Personal',
      makeAssistant: 'Use as assistant', makePersonal: 'Use as personal', ready: 'Ready', missingPassword: 'No password', imapOn: 'Can receive', imapOff: 'Send only',
      errorGeneric: 'Request failed', networkError: 'Cannot reach the Dotmail API. Is DSH running with the plugin loaded?',
      stale: 'This screen is out of date. Refresh and try again.', close: 'Close', confirmDelete: 'Remove this mailbox and its saved password?',
      policyTitle: 'Sending pace', policyHelp: 'Account-level sending limits. Bulk campaigns keep delivering through a concurrent wave queue with no small per-round message cap; a campaign can only be stricter. The daily quota resets at midnight UTC.',
      emptyDrafts: 'Nothing to approve in this send.',
      provider: 'Which provider', providerHelp: 'Pick one and the server addresses fill in. Typing your email also auto-detects it.',
      providerCustom: 'Other / manual', presetApplied: 'Server addresses filled in',
      advanced: 'Advanced: servers, ports, sending pace', advancedHelp: 'Usually nothing to change here.',
      emailHelp: 'The address recipients see', nameHelp: 'Name shown in their inbox (optional)',
      loginHelp: 'Leave blank for most providers; blank means log in with the email address above',
      idAutoHelp: 'Short internal name, prefilled from your email',
      passwordHelp163: 'Use the app-specific "authorization code", not your login password.',
      passwordHelpQQ: 'Use the app-specific authorization code, not your QQ password.',
      passwordHelpGmail: 'Use an app password (requires 2-step verification).',
      passwordHelpOutlook: 'Usually your normal password; use an app password with 2-step verification.',
      passwordHelpCustom: 'Login password, or the app password your provider issued.',
      secureShort: 'Direct TLS',
      receivingTitle: 'Also receive mail (IMAP)', receivingHelp: 'Needed to read replies in the Inbox tab.',
      portHint: 'Changing the port switches encryption: 465/993 direct TLS, 587/143 STARTTLS.',
      campaignNameHelp: 'A note only you see; optional',
      campaignNamePh: 'e.g. December restaurant outreach',
      subjectPh: 'Subject line',
      bodyPh: 'Write the body here. Use the buttons below to drop in the recipient name.',
      bodyHelpNew: 'Anything in double braces is replaced per recipient, e.g. {{收件人名字}}. Plain text works too.',
      varName: 'recipient name',
      varEmail: 'recipient email',
      varsUsed: 'Replaced per recipient:',
      varNoSample: 'first recipient has no value yet',
      previewTitle: 'What they will actually receive',
      previewNote: 'previewed with the first recipient',
      previewToggle: 'Preview',
      previewTo: 'Subject',
      missingVars: 'Missing values for:',
      recipientsShort: 'recipients lack it',
      recipientsHelpNew: 'One per line: email, name, key=value. Name and variables are optional.',
      attachmentsTitle: 'Attachments (optional)',
      attachmentsHelp: 'Up to 5 files, 10 MB each. The approval record binds their contents: if a file changes after approval, the send is blocked.',
      addFile: 'Choose files',
      uploading: 'Uploading…',
      removeFile: 'Remove',
      attachLimit: 'At most 5 attachments',
      attachTooBig: 'is over 10 MB and was skipped',

      toLabel: 'To',
      toPlaceholder: 'One per line, e.g. alice@example.com, Alice',
      bodyPlaceholder: 'Write here',
      fromLabel: 'From',
      toPlaceholder: 'Type an address, or paste a whole list',
      addRecipient: 'Add',
      needRecipient: 'Add at least one recipient',
      needSubject: 'Add a subject',
      needBody: 'Write the body',
      duplicateSkipped: 'duplicate(s) skipped',
      removeRecipient: 'Remove',
      bulkAdd: 'Bulk add',
      importFile: 'Import file',
      bulkPaste: 'Paste a list',
      bulkClose: 'Hide bulk paste',
      bulkPlaceholder: 'One per line: alice@example.com, Alice',
      addToList: 'Add these recipients',
      recipientCount: 'recipients',
      attachHint: 'Optional, up to 5 files',
      statusNeedsApproval: 'Needs approval',
      statusActive: 'Sending',
      statusCompleted: 'Completed',
      statusCancelled: 'Cancelled',
      statusClosed: 'Closed',
      statusEmpty: 'Empty',
      noTasks: 'No mail yet. Use Fetch new replies above.',
      pickTask: 'Pick a message on the left',
      noSubject: '(no subject)',
      doctorTitle: 'Self-check',
      doctorHelp: 'Checks whether this machine can actually receive, answer and send. Anything missing comes with the fix.',
      doctorAllGood: 'Everything checks out.',
      doctorModel: 'Reply model',
      doctorNoModel: 'No model available, so the assistant cannot write replies',
      doctorQueue: 'Queue',
      doctorOpen: 'open',
      doctorTasks: 'received',
      doctorBlocked: 'blocked',
      selftest: 'Email me a test message',
      selftestSent: 'The test message was handed to the server for:',
      pause: 'Pause mailbox',
      resume: 'Resume mailbox',
      pausedBadge: 'Paused',
      pauseHelp: 'While paused the mailbox neither receives nor sends; the address and history stay, and you can resume anytime.',
      handoffCc: 'Cc hand-off',
      handoffMaterial: 'From someone else',
      handoffDirect: 'Direct hand-off',
      handoffCcWhy: 'The assistant was copied: the answer goes to you and to everyone else on the original mail.',
      handoffDirectWhy: 'This was sent to the assistant directly: the answer goes to you only.',
      handoffMaterialWhy: 'This came from someone else: the answer goes back to the sender alone.',
      replyGoesTo: 'The answer goes to',
      whyWaiting: 'Not answered yet:',
      repliedWith: 'The assistant already sent this:',
      whyManual: 'Your setting is "wait for me", so it needs your click',
      whyNeedsAuthority: 'You have not authorised this kind of mail, so it waits for your click',
      whyNotAuthorized: 'The sender is not allowed to give instructions, so this is only material',
      whyNoModel: 'No model is available to write a reply',
      whyComposeFailed: 'The model failed while writing; this one is yours to handle',
      whyEmptyReply: 'The model returned nothing, so nothing was sent',
      whyDraftOnly: 'The assistant wrote a draft and did not send it; you can edit and send a reply yourself',
      whyDailyLimit: 'The daily automatic-reply limit is reached',
      whySendFailed: 'The mail server did not accept it',
      whySuppressed: 'This address opted out or is blocked',
      whyUnsubPending: 'They asked to be left alone and the question is open; this one waits for you',
      heldMail: 'Held (asked to opt out)',
      unsubHeld: '{n} queued letter(s) held',
      unsubRelease: 'Release these {n}',
      unsubReleased: 'Released {n}, back to their previous state',
      reviewRuleHint: '"Only what I authorised" sends only what a principle below covers; everything else waits for you. With no principle at all the assistant answers nothing by itself. The old "answer everything" setting lands here too; it will not mail anyone unattended.',
      rulesTemplateHint: 'Not sure what to write? Tap the closest template: it fills the conditions and the principle below. Edit them into your own words, then save.',
      rulesIdle: 'The mode is "everything waits for me", so these principles are idle until you switch to "only what I authorised".',
      ruleFromHelp: 'Blank means any sender; fill an address to limit it to one client.',
      ruleSubjectHelp: 'A literal, case-insensitive substring of the subject.',
      ruleBodyHelp: 'Same, matched against the body.',
      ruleInstructionPh: 'e.g. restate what they asked and how many; say the price is confirmed by me separately; never quote, never promise a date.',
      ruleEveryone: 'anyone',
      ruleFromShort: 'from',
      ruleSubjectShort: 'subject has',
      ruleBodyShort: 'body has',
      ruleDelete: 'Delete',
      ruleRemoveConfirm: 'Delete this principle? This kind of mail will stop answering itself.',
      tplQuote: 'Asking for a quote',
      tplQuoteBody: 'Restate what they asked for and how many, say the exact price and lead time are confirmed by me separately; never quote, never promise a discount or a date.',
      tplProgress: 'Chasing progress',
      tplProgressBody: 'Say it has been received and passed on, and a concrete answer comes today; never promise a completion time or invent progress.',
      tplPartner: 'Partnership invitation',
      tplPartnerBody: 'Thank them and say it will be passed on; express no interest, request and disclose no accounts, prices or personal data.',
      readAttachment: 'read',
      readAttachmentHelp: 'Fetch this attachment from the mailbox and extract its text. The file is not stored.',
      attachmentEmpty: 'Nothing readable found',
      attachmentTruncated: 'The file is long; only the beginning is shown.',
      replyPlaceholder: 'Write your reply…',
      sendReply: 'Send reply',
      ignoreTask: 'Ignore',
      replyIsThreaded: 'The reply stays in the same thread and copies you by default.',
      modeHintInline: 'Set to "only what I authorised": mail matching a principle answers itself, everything else waits for you.',
      taskReplied: 'Reply sent',
      taskIgnored: 'Ignored',
      assistantTitle: 'How this assistant answers',
      assistantHelp: 'Decides whether the assistant may answer mail on its own. It reads each message and writes the reply itself.',
      replyModeTitle: 'Which messages does the assistant answer?',
      replyReview: 'Only what I authorised', replyReviewHelp: 'as Dotmail does: instructions you already gave (a matching principle below) send straight away; anything else waits for your click',
      replyManual: 'Everything waits for me', replyManualHelp: 'it only prepares; nothing leaves without your click',
      ccOwnerLabel: 'Copy me on every reply',
      assistantNameLabel: 'Assistant name',
      assistantNameHelp: 'How it refers to itself; Dot by default',
      assistantMailbox: 'Which assistant mailbox',
      disclosureLabel: 'Append a custom closing note to messages',
      disclosureTextLabel: 'Custom closing note',
      disclosureTextPh: 'e.g. This message was sent with help from my mail assistant.',
      disclosureHelp: 'Off by default; nothing is appended. If you enter text and tick the option above, it is added verbatim at the end of campaign and reply bodies. Unticking disables the note but keeps your text.',
      disclosureRequired: 'Enter the custom closing note, or untick the option to append it.',
      modelReady: 'Replies are written by',
      modelMissing: 'No default model is available, so every auto-reply waits for you.',
      selfIntroLabel: 'Self-introduction (prefixed to replies)',
      selfIntroHelp: 'Tells the recipient an assistant is replying.',
      selfIntroPh: 'e.g. I am the mail assistant for …',
      autoDailyLabel: 'Auto-reply daily cap',
      autoDailyHelp: 'Stops two mailboxes from looping forever.',
      saveSettings: 'Save settings', saved: 'Saved',
      saveSettingsHint: 'Saving looks again at mail still waiting: anything now covered by a principle is handled as an assistant reply, everything else stays put (mail already sent or failed to send is never retried).',
      rulesTitle: 'How to answer this kind of mail (optional)',
      rulesHelp: 'This decides "how to answer", never "whether to answer" - that is the two modes above. It is a principle for a kind of mail; the assistant still writes each reply itself.',
      noRules: 'No rules yet. Try one, e.g. "subject contains quote -> reply with the key point, then say you will confirm".',
      settingsMap: 'The reply is written by the model each time; nothing here is a template. These settings only decide whether it answers and whose words count.',
      ownerWhoLabel: 'Your own address',
      ownerWhoHelp: 'The mailbox you actually use. Mail from it is treated as your own instruction; separate several addresses with commas.',
      whyBulk: 'Looks like machine mail (notice, receipt, marketing), so it is not answered automatically',
      ruleBodyLabel: 'Principle (the assistant writes from it, it is not a template)',
      ruleReplyHelp: 'Describe how to handle it, not the text to send; the assistant writes each reply itself.',
      anySender: 'Any sender', anyContent: 'Any content',
      ruleFrom: 'From (blank = anyone)', ruleSubject: 'Subject contains', ruleBody: 'Body contains',
      ruleReply: 'How to handle this kind of mail (it writes the reply from this)',
      addRule: 'Add this rule', ruleSaved: 'Rule added',
      ruleSavedRejudged: 'waiting mail was judged again: {replied} answered, {drafted} drafted only',
      statusNew: 'New', statusRead: 'Read', statusIgnored: 'Ignored', statusReplied: 'Replied', statusDrafted: 'Draft ready for you',
      composeHead: 'New message',
      replyToSendsTo: 'The reply will go to',
      replyManualWillSend: 'This text is yours: pressing Send reply hands it straight to the server; assistant rules are not applied again.',
      confirmUnpinDraft: 'Remove the draft-only pin? With a matching principle the assistant will then send its draft automatically under the current settings.',
      replyAutoDraft: 'This draft will not be sent by itself. Edit it and press Send reply; what goes out is the text in the box.',
      reassessInbox: 'Check again with current settings',
      inboxReassessHint: 'After adding a principle, changing reply settings or restoring a model, look again at waiting mail under the current settings. The assistant still answers only what a principle authorises; this is not you sending a reply.',
      inboxReassessDone: 'Checked: {replied} answered automatically, {waiting} still waiting for you.',
      decodeNote_no_text_body: 'This mail has attachments but no readable body text. You can read the attachments below; the assistant will not auto-reply to a blank body.',
      decodeNote_empty_body: 'This mail has no readable body text (empty, or only content that cannot be shown). The assistant will not auto-reply to it; you can still write a reply yourself.',
      modePerMessageHint: 'approve each message',
      attachApprovedNote: 'These files are sent along; approving locks their current contents.',
      batchHead: 'Bulk send',
      sendBatch: 'Send batch',
      sendingBatch: 'Sending…',
      batchModeHint: 'Write one template and paste the list, then click once: everyone on it gets their own email, with no per-message approval. Variables are checked first, and duplicates plus unsubscribed or blocked addresses are skipped. Delivery continues concurrently within the account\'s connection and daily limits, with no small per-round message cap.',
      batchStarted: 'Bulk send started: {approved} approved, {accepted} accepted by the server. The rest continues automatically within the concurrency and daily limits; cancel this send or pause the mailbox in Mailbox settings at any time.',
      batchSkipped: 'Skipped {n} ({details}).',
      batchNoneAdded: 'No recipients can be sent to',
      skippedDuplicate: 'duplicate',
      skippedSuppressed: 'unsubscribed or blocked',
      skippedOwn: 'own mailbox',
      skippedAlready: 'already in batch',
      skippedOther: 'other reason',
      batchRunningHint: 'Bulk send is delivering the list in parallel waves with no small per-round message cap, continuing within the concurrency and account limits. Progress refreshes on its own; cancel this send or pause the mailbox in Mailbox settings any time.',
    }

    function apiFactory(t) {
      const request = async (path, body) => {
        let response
        try {
          response = await fetch(`${API}/${path}`, body === undefined
            ? { credentials: 'same-origin', headers: { accept: 'application/json' } }
            : {
              method: 'POST', credentials: 'same-origin',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify(body),
            })
        } catch { throw new Error(t('networkError')) }
        let payload
        try { payload = await response.json() } catch { throw new Error(t('networkError')) }
        if (!payload?.ok) {
          const error = new Error(payload?.error?.message || t('errorGeneric'))
          error.code = payload?.error?.code
          throw error
        }
        return payload.data
      }
      return {
        state: () => request('state'),
        unread: () => request('unread'),
        markSeen: body => request('unread/seen', body),
        uploadAttachment: body => request('attachments/upload', body),
        removeAttachment: body => request('attachments/remove', body),
        saveAccount: body => request('accounts/save', body),
        testAccount: body => request('accounts/test', body),
        deleteAccount: body => request('accounts/delete', body),
        createCampaign: body => request('campaigns/create', body),
        batchSend: body => request('campaigns/batch-send', body),
        detail: body => request('campaigns/detail', body),
        ticket: body => request('campaigns/ticket', body),
        approve: body => request('campaigns/approve', body),
        run: body => request('campaigns/run', body),
        cancel: body => request('campaigns/cancel', body),
        sync: body => request('inbox/sync', body),
        readReply: body => request('replies/read', body),
        readTask: body => request('tasks/read', body),
        messageDetail: body => request('messages/detail', body),
        replyTask: body => request('tasks/reply', body),
        taskStatus: body => request('tasks/status', body),
        saveSettings: body => request('settings/save', body),
        setAccountRole: body => request('accounts/role', body),
        setAccountPaused: body => request('accounts/pause', body),
        sendSelfTest: body => request('selftest', body),
        deleteMessage: body => request('messages/delete', body),
        listMessages: body => request('messages/list', body),
        setTaskDraftOnly: body => request('tasks/draft', body),
        reassessTasks: body => request('tasks/reassess', body),
        readAttachment: body => request('tasks/attachment', body),
        blockSender: body => request('blocked/add', body),
        unblockSender: body => request('blocked/remove', body),
        dismissUnsubscribe: body => request('unsubscribe/dismiss', body),
        releaseHeld: body => request('unsubscribe/release', body),
        saveRule: body => request('rules/save', body),
        deleteRule: body => request('rules/delete', body),
        proposeReply: body => request('replies/propose', body),
      }
    }

    // ---------- small view helpers ----------
    // Engine skip reasons are stable identifiers; show a short human summary.
    function skippedSummary(t, skipped) {
      const counts = new Map()
      for (const item of skipped ?? []) {
        const reason = item?.reason ?? 'other'
        counts.set(reason, (counts.get(reason) ?? 0) + 1)
      }
      const labels = {
        duplicate_in_request: 'skippedDuplicate',
        already_in_campaign: 'skippedAlready',
        suppressed: 'skippedSuppressed',
        own_account: 'skippedOwn',
      }
      return [...counts.entries()]
        .map(([reason, n]) => `${labels[reason] ? t(labels[reason]) : t('skippedOther')} ${n}`)
        .join('；')
    }
    function fillText(template, values) {
      return String(template ?? '').replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? String(values[key]) : match)
    }
    const STATUS_TONE = {
      draft: 'warn', approved: 'info', sent: 'good', failed: 'bad', uncertain: 'bad', held: 'warn',
      cancelled: 'muted', retryable: 'warn', sending: 'info', new: 'info', drafted: 'muted',
    }
    function Badge({ children, tone }) {
      return h('span', { className: `dm-badge dm-badge-${tone || 'muted'}` }, children)
    }
    function Button({ children, onClick, kind = 'default', disabled, type = 'button', title }) {
      return h('button', {
        type, title, disabled, onClick,
        className: `dm-btn dm-btn-${kind}`,
      }, children)
    }
    function Field({ label, help, children }) {
      return h('label', { className: 'dm-field' },
        h('span', { className: 'dm-label' }, label),
        children,
        help ? h('span', { className: 'dm-help' }, help) : null)
    }
    function Card({ title, actions, children, tone }) {
      return h('section', { className: `dm-card${tone ? ` dm-card-${tone}` : ''}` },
        (title || actions) ? h('header', { className: 'dm-card-head' },
          h('h3', null, title), actions ? h('div', { className: 'dm-card-actions' }, actions) : null) : null,
        children)
    }
    function ErrorNote({ error, onClose }) {
      if (!error) return null
      return h('div', { className: 'dm-note dm-note-bad', role: 'alert' },
        h('span', null, error),
        onClose ? h('button', { type: 'button', className: 'dm-note-x', onClick: onClose, 'aria-label': 'close' }, '×') : null)
    }
    const reasonText = (t, reason) => ({
      manual: t('whyManual'),
      needs_authority: t('whyNeedsAuthority'),
      bulk: t('whyBulk'),
      no_model: t('whyNoModel'),
      compose_failed: t('whyComposeFailed'),
      empty_reply: t('whyEmptyReply'),
      draft_only: t('whyDraftOnly'),
      auto_daily_limit: t('whyDailyLimit'),
      send_failed: t('whySendFailed'),
      unsubscribe_pending: t('whyUnsubPending'),
      suppressed: t('whySuppressed'),
    })[reason] ?? null

    const statusText = (t, status) => ({
      draft: t('pending'), approved: t('approved'), sent: t('sent'), failed: t('failed'),
      uncertain: t('uncertain'), cancelled: t('cancel'), retryable: t('pending'), sending: t('approved'),
      held: t('heldMail'),
      new: t('newReplies'), drafted: t('replyDrafted'),
      needs_approval: t('statusNeedsApproval'), active: t('statusActive'),
      completed: t('statusCompleted'), closed: t('statusClosed'), empty: t('statusEmpty'),
    })[status] ?? status

    function fmtTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleString()
    }

    /** Parse "a@b.com, Name, venue=Moss, city=Osaka" lines into recipients. */
    function parseRecipients(text) {
      const out = []
      const errors = []
      String(text || '').split(/\r?\n/).forEach((line, index) => {
        const raw = line.trim()
        if (!raw) return
        const parts = raw.split(',').map(x => x.trim())
        const email = parts.shift() || ''
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { errors.push(`第 ${index + 1} 行邮箱格式不对：${raw.slice(0, 60)}`); return }
        const entry = { email, variables: {} }
        for (const part of parts) {
          if (!part) continue
          const eq = part.indexOf('=')
          if (eq > 0) {
            const key = part.slice(0, eq).trim()
            const value = part.slice(eq + 1).trim()
            if (!/^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,31}$/u.test(key)) { errors.push(`第 ${index + 1} 行变量名不合法：${key}`); continue }
            entry.variables[key] = value
          } else if (!entry.name) entry.name = part
          else errors.push(`第 ${index + 1} 行有多余内容：${part}`)
        }
        if (entry.name === undefined) {
          out.push(entry)
          return
        }
        if (entry.name) { entry.name = entry.name; entry.variables.name = entry.name }
        out.push(entry)
      })
      return { recipients: out, errors }
    }

    // ---------- account form ----------
    // Common providers, so nobody has to look up host names or remember which
    // port means "encrypted from the first byte". Picking one only prefills
    // address/port/encryption; the password is still typed by the human and is
    // never fetched or echoed back.
    const PROVIDERS = [
      { key: '163', label: '163 / 126', hint: 'passwordHelp163', example: 'you@163.com', dom: /(^|\.)(163|126|yeah)\.com$/,
        smtp: { host: 'smtp.163.com', port: 465, secure: true, requireTls: false },
        imap: { host: 'imap.163.com', port: 993, secure: true } },
      { key: 'qq', label: 'QQ 邮箱', hint: 'passwordHelpQQ', example: 'you@qq.com', dom: /(^|\.)(qq|foxmail)\.com$/,
        smtp: { host: 'smtp.qq.com', port: 465, secure: true, requireTls: false },
        imap: { host: 'imap.qq.com', port: 993, secure: true } },
      { key: 'gmail', label: 'Gmail', hint: 'passwordHelpGmail', example: 'you@gmail.com', dom: /(^|\.)gmail\.com$/,
        smtp: { host: 'smtp.gmail.com', port: 587, secure: false, requireTls: true },
        imap: { host: 'imap.gmail.com', port: 993, secure: true } },
      { key: 'outlook', label: 'Outlook', hint: 'passwordHelpOutlook', example: 'you@outlook.com', dom: /(^|\.)(outlook|hotmail|live)\.(com|cn)$/,
        smtp: { host: 'smtp-mail.outlook.com', port: 587, secure: false, requireTls: true },
        imap: { host: 'outlook.office365.com', port: 993, secure: true } },
      { key: 'custom', label: null, hint: 'passwordHelpCustom', example: null, dom: null },
    ]

    const EMPTY_ACCOUNT = {
      id: '', email: '', name: '', login: '', password: '', ownerEmail: '', provider: null, providerAuto: false,
      smtp: { host: '', port: 465, secure: true, requireTls: false },
      imap: { enabled: false, host: '', port: 993, secure: true, requireTls: false },
      limits: { dailyLimit: 20000, minSpacingMs: 0, concurrency: 16 },
    }

    function detectProvider(email) {
      const domain = String(email || '').toLowerCase().split('@')[1] || ''
      if (!domain) return null
      const hit = PROVIDERS.find(p => p.dom && p.dom.test(domain))
      return hit ? hit.key : null
    }

    function providerByKey(key) {
      return PROVIDERS.find(p => p.key === key) || null
    }

    /** Port implies encryption: 465/993 are TLS from the first byte, 587/143 STARTTLS. */
    function portPatch(port) {
      if (port === 465 || port === 993) return { secure: true, requireTls: false }
      if (port === 587 || port === 143) return { secure: false, requireTls: true }
      return null
    }

    function AccountForm({ api, t, state, initial, onSaved, onCancel }) {
      const [form, setForm] = useState(() => {
        const base = JSON.parse(JSON.stringify(EMPTY_ACCOUNT))
        if (!initial) return base
        const smtp = { ...base.smtp, ...(initial.account?.smtp || {}) }
        const known = PROVIDERS.find(p => p.smtp && p.smtp.host === smtp.host)
        return {
          ...base, id: initial.id, email: initial.email, name: initial.name || '', login: initial.account?.login || '',
          ownerEmail: initial.ownerEmail || '',
          provider: known ? known.key : 'custom',
          smtp,
          imap: { ...base.imap, enabled: Boolean(initial.account?.imap), ...(initial.account?.imap || {}) },
          limits: { ...base.limits, ...(initial.account?.limits || {}) },
        }
      })
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      // Once the human edits the id by hand, stop deriving it from the address.
      const [idTouched, setIdTouched] = useState(Boolean(initial))
      const editing = Boolean(initial)
      const set = (patch) => setForm(prev => ({ ...prev, ...patch }))
      const setNested = (key, patch) => setForm(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }))

      const applyProvider = (key) => {
        const preset = providerByKey(key)
        if (!preset) return
        setError(''); setNotice('')
        setForm(prev => {
          const next = { ...prev, provider: key, providerAuto: false }
          if (!preset.smtp) return next
          next.smtp = { ...prev.smtp, ...preset.smtp }
          next.imap = { ...prev.imap, enabled: true, ...preset.imap }
          return next
        })
        if (preset.smtp) setNotice(t('presetApplied'))
      }

      const onEmailChange = (value) => {
        setForm(prev => {
          const next = { ...prev, email: value }
          if (!idTouched) {
            next.id = String(value).split('@')[0].toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24)
          }
          const detected = detectProvider(value)
          // Auto-detect only while the human has not picked a provider by hand.
          if (detected && (prev.provider === null || prev.providerAuto)) {
            const preset = providerByKey(detected)
            next.provider = detected
            next.providerAuto = true
            next.smtp = { ...next.smtp, ...preset.smtp }
            next.imap = { ...next.imap, enabled: true, ...preset.imap }
          }
          return next
        })
      }

      const onPort = (key, value) => {
        const port = Number(value)
        const patch = { port: value, ...(portPatch(port) || {}) }
        setNested(key, patch)
      }

      const activeProvider = providerByKey(form.provider)
      const hintKey = activeProvider?.hint ?? 'passwordHelpCustom'
      // The example address follows the selected provider: a QQ mailbox should
      // not be shown a 163.com placeholder. Neutral example for custom/unknown.
      const emailExample = activeProvider?.example || 'you@example.com'

      const payload = useMemo(() => ({
        id: form.id.trim().toLowerCase(),
        email: form.email.trim(),
        name: form.name.trim(),
        login: form.login.trim() || undefined,
        ...(form.password ? { password: form.password } : {}),
        smtp: {
          host: form.smtp.host.trim(), port: Number(form.smtp.port), secure: Boolean(form.smtp.secure),
          ...(form.smtp.secure ? {} : { requireTls: Boolean(form.smtp.requireTls) }),
        },
        ...(form.imap.enabled ? {
          imap: {
            host: form.imap.host.trim(), port: Number(form.imap.port), secure: Boolean(form.imap.secure),
            // Non-TLS IMAP keeps STARTTLS required unless the human unticks it;
            // plaintext is only allowed for loopback hosts by the host plugin.
            ...(form.imap.secure ? {} : { requireTls: form.imap.requireTls !== false }),
          },
        } : {}),
        limits: {
          dailyLimit: Number(form.limits.dailyLimit),
          minSpacingMs: Math.round(Number(form.limits.minSpacingMs || 0)),
          concurrency: Number(form.limits.concurrency),
        },
      }), [form])

      const run = async (kind) => {
        setError(''); setNotice(''); setBusy(kind)
        try {
          if (kind === 'save') {
            await api.saveAccount(payload)
            setNotice('已保存')
            onSaved?.()
          } else {
            const saved = await api.saveAccount(payload)
            const result = await api.testAccount({ accountId: saved.id, channel: 'both' })
            const parts = []
            if (result.checked?.smtp) parts.push(`SMTP: ${result.checked.smtp.ok ? '✓' : '✗ ' + (result.checked.smtp.message || '')}`)
            if (result.checked?.imap) parts.push(`IMAP: ${result.checked.imap.ok ? '✓' : (result.checked.imap.skipped ? '未配置' : '✗ ' + (result.checked.imap.message || ''))}`)
            setNotice(parts.join(' · '))
            if (!result.ok) setError(parts.join(' · '))
            else onSaved?.()
          }
        } catch (e) { setError(e.message) } finally { setBusy('') }
      }

      return h('div', { className: 'dm-form' },
        h(ErrorNote, { error }),
        notice ? h('div', { className: 'dm-note dm-note-good' }, notice) : null,
        h('div', { className: 'dm-presets' },
          h('span', { className: 'dm-presets-label' }, t('provider')),
          PROVIDERS.map(p => h('button', {
            type: 'button', key: p.key,
            className: `dm-preset${form.provider === p.key ? ' is-active' : ''}`,
            onClick: () => applyProvider(p.key),
          }, p.label || t('providerCustom')))),
        h('p', { className: 'dm-help' }, t('providerHelp')),
        h('div', { className: 'dm-grid2' },
          h(Field, { label: t('accountEmail'), help: t('emailHelp') },
            h('input', { value: form.email, onChange: e => onEmailChange(e.target.value), placeholder: emailExample, autoComplete: 'email' })),
          h(Field, { label: t('accountName'), help: t('nameHelp') },
            h('input', { value: form.name, onChange: e => set({ name: e.target.value }), placeholder: '张三' }))),
        h(Field, { label: t('accountPassword'), help: editing ? t('passwordKeep') : t(hintKey) },
          h('input', {
            type: 'password', value: form.password, autoComplete: 'new-password',
            onChange: e => set({ password: e.target.value }),
          })),
        h('details', { className: 'dm-advanced' },
          h('summary', null, t('advanced')),
          h('p', { className: 'dm-help' }, t('advancedHelp')),
          h('div', { className: 'dm-grid2' },
            h(Field, { label: t('accountId'), help: t('idAutoHelp') },
              h('input', { value: form.id, disabled: editing, onChange: e => { setIdTouched(true); set({ id: e.target.value }) }, placeholder: 'work' })),
            h(Field, { label: t('accountLogin'), help: t('loginHelp') },
              h('input', { value: form.login, onChange: e => set({ login: e.target.value }), autoComplete: 'username' }))),
          h('h4', { className: 'dm-subhead' }, t('smtpSection')),
          h('div', { className: 'dm-grid3' },
            h(Field, { label: t('host') }, h('input', { value: form.smtp.host, onChange: e => setNested('smtp', { host: e.target.value }), placeholder: 'smtp.163.com' })),
            h(Field, { label: t('port') }, h('input', { type: 'number', value: form.smtp.port, onChange: e => onPort('smtp', e.target.value) })),
            h(Field, { label: t('secureShort') },
              h('label', { className: 'dm-inline' },
                h('input', {
                  type: 'checkbox', checked: Boolean(form.smtp.secure),
                  onChange: e => setNested('smtp', e.target.checked ? { secure: true, requireTls: false } : { secure: false, requireTls: true }),
                }),
                h('span', null, form.smtp.secure ? '465' : 'STARTTLS')))),
          h('p', { className: 'dm-help' }, t('portHint')),
          h('h4', { className: 'dm-subhead' }, t('receivingTitle')),
          h('label', { className: 'dm-inline' },
            h('input', { type: 'checkbox', checked: form.imap.enabled, onChange: e => setNested('imap', { enabled: e.target.checked }) }),
            h('span', null, t('receivingHelp'))),
          form.imap.enabled ? h('div', { className: 'dm-grid3' },
            h(Field, { label: t('host') }, h('input', { value: form.imap.host, onChange: e => setNested('imap', { host: e.target.value }), placeholder: 'imap.163.com' })),
            h(Field, { label: t('port') }, h('input', { type: 'number', value: form.imap.port, onChange: e => onPort('imap', e.target.value) })),
            h(Field, { label: t('secureShort') },
              h('input', {
                type: 'checkbox', checked: Boolean(form.imap.secure),
                onChange: e => setNested('imap', { secure: e.target.checked, ...(e.target.checked ? {} : { requireTls: true }) }),
              }))) : null,
          h('h4', { className: 'dm-subhead' }, t('policyTitle')),
          h('p', { className: 'dm-help' }, t('policyHelp')),
          h('div', { className: 'dm-grid3' },
            h(Field, { label: t('dailyLimit') },
              h('input', { type: 'number', min: 1, max: 1000000, value: form.limits.dailyLimit, onChange: e => setNested('limits', { dailyLimit: e.target.value }) })),
            h(Field, { label: t('minSpacing') },
              h('input', { type: 'number', min: 0, step: 1, value: Math.round(form.limits.minSpacingMs / 1000), onChange: e => setNested('limits', { minSpacingMs: Number(e.target.value) * 1000 }) })),
            h(Field, { label: t('concurrency') },
              h('input', { type: 'number', min: 1, max: 64, value: form.limits.concurrency ?? 16, onChange: e => setNested('limits', { concurrency: e.target.value }) })))),
        h('div', { className: 'dm-row' },
          h(Button, { kind: 'primary', disabled: Boolean(busy), onClick: () => run('save') }, busy === 'save' ? t('saving') : t('save')),
          h(Button, { disabled: Boolean(busy), onClick: () => run('test') }, busy === 'test' ? t('testing') : t('testConnection')),
          onCancel ? h(Button, { kind: 'ghost', onClick: onCancel }, t('cancel')) : null))
    }

    // ---------- approval block ----------
    function ApprovalBlock({ api, t, campaignId, onDone, onError }) {
      const [ticket, setTicket] = useState(null)
      const [reviewed, setReviewed] = useState(false)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      // Async refreshes must not touch state after the panel closes; React 19
      // warns and older runtimes can throw during teardown.
      const alive = useRef(true)
      useEffect(() => () => { alive.current = false }, [])
      const load = useCallback(async () => {
        try {
          const next = await api.ticket({ campaignId })
          if (alive.current) setTicket(next)
        } catch (e) { if (alive.current) setError(e.message) }
      }, [api, campaignId])
      useEffect(() => { load() }, [load])
      useEffect(() => { setReviewed(false) }, [ticket?.digest])
      const fail = (e) => { setError(e.message); onError?.(e) }
      const approve = async (sendNow) => {
        setBusy(sendNow ? 'send' : 'approve'); setError('')
        try {
          const approved = await api.approve({ campaignId, digest: ticket.digest, approved: true })
          if (approved.approved === 0) throw new Error(t('stale'))
          if (sendNow) {
            const result = await api.run({ campaignId })
            onDone?.(result)
          } else onDone?.(approved)
          await load()
        } catch (e) { fail(e) } finally { setBusy('') }
      }
      const reject = async () => {
        setBusy('reject'); setError('')
        try { await api.approve({ campaignId, digest: ticket.digest, approved: false }); await load(); onDone?.(null) }
        catch (e) { fail(e) } finally { setBusy('') }
      }
      if (!ticket) return h('div', { className: 'dm-muted' }, t('loading'))
      if (ticket.empty) return h('div', { className: 'dm-muted' }, ticket.reason || t('emptyDrafts'))
      const batchTicket = ticket.mode === 'batch'
      return h(Card, { title: t(batchTicket ? 'batchApprovalTitle' : 'approvalTitle'), tone: 'focus' },
        h('p', { className: 'dm-help' }, t(batchTicket ? 'batchApprovalHelp' : 'approvalHelp')),
        h(ErrorNote, { error }),
        h('div', { className: 'dm-drafts' }, ticket.preview.map((draft, index) =>
          h('article', { className: 'dm-draft', key: `${draft.subject}-${index}` },
            h('div', { className: 'dm-draft-head' },
              h(Badge, { tone: draft.kind === 'followup' ? 'muted' : 'info' }, draft.kind === 'followup' ? '提醒' : draft.kind === 'reply' ? '回复' : '首封'),
              h('strong', null, draft.to)),
            h('div', { className: 'dm-draft-subject' }, draft.subject),
            h('pre', { className: 'dm-draft-body' }, draft.body)))),
        ticket.attachments?.length
          ? h('div', { className: 'dm-attach-block' },
            h('p', { className: 'dm-help' }, t('attachApprovedNote')),
            h('div', { className: 'dm-attach-list' }, ticket.attachments.map(a =>
              h('div', { className: 'dm-attach', key: a.id || a.sha256 },
                h('span', { className: 'dm-ellipsis' }, a.filename),
                h('span', { className: 'dm-muted' }, fmtSize(a.size))))))
          : null,
        ticket.remainingDrafts > 0
          ? h('p', { className: 'dm-help' }, `本批之外还有 ${ticket.remainingDrafts} 封草稿，需要下一轮单独确认。`)
          : null,
        h('label', { className: 'dm-check' },
          h('input', { type: 'checkbox', checked: reviewed, onChange: e => setReviewed(e.target.checked) }),
          h('span', null, t('mustReview'))),
        h('div', { className: 'dm-row' },
          h(Button, { kind: 'danger', disabled: !reviewed || Boolean(busy), onClick: () => approve(true) },
            busy === 'send' ? t('sending') : t(batchTicket ? 'approveBatchSend' : 'approveSend')),
          h(Button, { disabled: !reviewed || Boolean(busy), onClick: () => approve(false) }, t(batchTicket ? 'approveBatchOnly' : 'approveOnly')),
          h(Button, { kind: 'ghost', disabled: Boolean(busy), onClick: reject }, t('reject'))))
    }

    // ---------- pages ----------
    function AccountList({ api, t, state, onEdit, refresh, setError }) {
      const accounts = state?.accounts ?? []
      // Every action here is a round trip to the engine. While it runs the row
      // says so, and a click that used to look dead now shows it was taken.
      const [busy, setBusy] = useState('')
      const act = (id, run) => {
        if (busy) return
        setBusy(id)
        setError('')
        Promise.resolve()
          .then(run)
          .then(refresh)
          .catch(e => setError(e.message))
          .finally(() => setBusy(''))
      }
      if (!accounts.length) return h('div', { className: 'dm-empty' }, t('noAccounts'))
      return h('div', null,
        h('p', { className: 'dm-help' }, t('roleHelp')),
        h('div', { className: 'dm-accounts' }, accounts.map(account =>
        h('div', { key: account.id, className: `dm-account${account.role === 'personal' ? ' is-personal' : ''}` },
          h('div', { className: 'dm-account-main' },
            h('strong', null, account.name || account.email || account.id),
            h('span', { className: 'dm-muted' }, account.email),
            h('div', { className: 'dm-badges' },
              h(Badge, { tone: account.role === 'personal' ? 'muted' : 'info' },
                account.role === 'personal' ? t('rolePersonal') : t('roleAssistant')),
              h(Badge, { tone: account.ready ? 'good' : 'warn' }, account.ready ? t('ready') : t('missingPassword')),
              h(Badge, { tone: account.imap ? 'info' : 'muted' }, account.imap ? t('imapOn') : t('imapOff')),
              account.paused ? h(Badge, { tone: 'warn' }, t('pausedBadge')) : null,
              account.source === 'panel' ? h(Badge, { tone: 'muted' }, '面板') : null)),
          h('div', { className: 'dm-account-actions' },
            h(Button, {
              title: t('pauseHelp'),
              disabled: busy === account.id,
              onClick: () => act(account.id, () => api.setAccountPaused({ accountId: account.id, paused: !account.paused })),
            }, account.paused ? t('resume') : t('pause')),
            h(Button, {
              disabled: busy === account.id,
              onClick: () => act(account.id, () => api.setAccountRole({ accountId: account.id, role: account.role === 'personal' ? 'assistant' : 'personal' })),
            }, account.role === 'personal' ? t('makeAssistant') : t('makePersonal')),
            account.source === 'panel' ? h(Button, { disabled: busy === account.id, onClick: () => onEdit(account) }, '编辑') : null,
            account.source === 'panel'
              ? h(Button, {
                kind: 'danger-quiet',
                disabled: busy === account.id,
                onClick: () => {
                  if (!window.confirm(t('confirmDelete'))) return
                  act(account.id, () => api.deleteAccount({ accountId: account.id }))
                },
              }, t('delete'))
              : h('span', { className: 'dm-help' }, '来自插件配置'))))))
    }

    function Doctor({ api, t, state, onChanged }) {
      const doctor = state?.doctor ?? null
      const [busy, setBusy] = useState('')
      const [note, setNote] = useState('')
      const [error, setError] = useState('')
      if (!doctor) return null
      const failing = (doctor.checks ?? []).filter(c => !c.ok)
      const send = async () => {
        setBusy('send'); setNote(''); setError('')
        try {
          const out = await api.sendSelfTest({})
          setNote(`${t('selftestSent')} ${out.to}`)
          onChanged?.()
        } catch (e) { setError(e.message) } finally { setBusy('') }
      }
      return h(Card, { title: t('doctorTitle'), actions: h(Button, { disabled: Boolean(busy), onClick: send }, busy ? t('sending') : t('selftest')) },
        h('p', { className: 'dm-help' }, t('doctorHelp')),
        failing.length === 0
          ? h('div', { className: 'dm-note dm-note-good' }, t('doctorAllGood'))
          : h('div', { className: 'dm-checks' }, failing.map(check =>
            h('div', { className: 'dm-check', key: check.id },
              h('strong', null, `· ${check.label}`),
              h('span', { className: 'dm-muted' }, check.hint)))),
        note ? h('div', { className: 'dm-note dm-note-good' }, note) : null,
        error ? h('div', { className: 'dm-note dm-note-bad' }, error) : null,
        h('p', { className: 'dm-help' },
          `${t('doctorModel')}：${doctor.model?.ready ? `${doctor.model.provider} / ${doctor.model.model}` : t('doctorNoModel')}`),
        h('p', { className: 'dm-help' },
          `${t('doctorQueue')}：${t('doctorOpen')} ${doctor.counts?.open ?? 0} · ${t('doctorTasks')} ${doctor.counts?.tasks ?? 0} · ${t('doctorBlocked')} ${doctor.counts?.suppressed ?? 0}`))
    }

    function Overview({ api, t, state, openCampaign, onChanged }) {
      const counts = state?.counts ?? {}
      const accounts = state?.accounts ?? []
      const campaigns = state?.campaigns ?? []
      const statItems = [
        ['overviewCounts', counts.pendingDrafts],
        ['awaitingSend', counts.awaitingSend],
        ['accepted', counts.accepted],
        ['newReplies', counts.newReplies],
      ].map(([key, value]) => h('div', { className: 'dm-stat', key },
        h('div', { className: 'dm-stat-value' }, String(value ?? 0)),
        h('div', { className: 'dm-stat-label' }, t(key))))
      const rows = campaigns.map(c => h('div', { className: 'dm-list-row', key: c.id },
        h('button', {
          type: 'button', className: 'dm-list-main dm-list-open',
          onClick: () => openCampaign(c.id), title: t('openCampaign'),
        },
          h('strong', null, c.name),
          h('span', { className: 'dm-muted' }, `${c.accountId} · ${fmtTime(c.updatedAt)}`)),
        h('div', { className: 'dm-badges' },
          h(Badge, { tone: STATUS_TONE[c.status] || 'muted' }, statusText(t, c.status)),
          c.pendingDrafts ? h(Badge, { tone: 'warn' }, `${c.pendingDrafts} ${t('pending')}`) : null,
          c.counts?.sent ? h(Badge, { tone: 'good' }, `${c.counts.sent} ${t('sent')}`) : null),
          c.counts?.sent ? h(Button, { kind: 'ghost', onClick: () => openCampaign(c.id, true) }, t('viewContent')) : null))
      const emptyAccounts = accounts.some(a => !a.ready)
        ? h('div', { className: 'dm-note dm-note-warn' }, '有邮箱缺少密码，请在「邮箱设置」里补上，否则无法发信。')
        : null
      return h('div', { className: 'dm-stack' },
        h('div', { className: 'dm-stats' }, statItems),
        emptyAccounts,
        h(Doctor, { api, t, state, onChanged }),
        h(Card, { title: t('campaignList') },
          campaigns.length === 0
            ? h('div', { className: 'dm-empty' }, t('noCampaigns'))
            : h('div', { className: 'dm-list' }, rows)))
    }

    function CampaignPanel({ api, t, campaignId, close, onChanged, notice, initialContent = false }) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [result, setResult] = useState(null)
      const [openMessageId, setOpenMessageId] = useState('')
      const contentFocused = useRef('')
      const load = useCallback(async () => {
        setError('')
        try { setData(await api.detail({ campaignId })) } catch (e) { setError(e.message) }
      }, [api, campaignId])
      useEffect(() => { load() }, [load])
      useEffect(() => { setOpenMessageId(''); contentFocused.current = '' }, [campaignId])
      // Entering through 发信记录's "查看内容" opens one already-sent message
      // straight away. Later refreshes keep whatever the owner expanded or closed.
      useEffect(() => {
        if (!initialContent || !data || data.campaign.id !== campaignId || contentFocused.current === campaignId) return
        contentFocused.current = campaignId
        const firstSent = data.campaign.messages.find(m => m.status === 'sent' && typeof m.body === 'string')
        if (firstSent) setOpenMessageId(firstSent.id)
      }, [data, initialContent, campaignId])
      // A bulk send keeps moving in the background; keep its progress visible
      // while this panel is open. Per-message campaigns still wait for clicks.
      const batchActive = data?.campaign?.approvalMode === 'batch' && data?.campaign?.status === 'active'
      useEffect(() => {
        if (!batchActive) return
        const timer = setInterval(() => { load() }, 2500)
        return () => clearInterval(timer)
      }, [batchActive, load])
      if (error && !data) return h('div', null, h(ErrorNote, { error }), h(Button, { onClick: load }, t('refresh')))
      if (!data) return h('div', { className: 'dm-muted' }, t('loading'))
      const campaign = data.campaign
      const batch = campaign.approvalMode === 'batch'
      const noticeCount = notice?.approved ?? notice?.added?.length ?? 0
      const batchNotice = notice && noticeCount > 0
        ? h('div', { className: 'dm-note dm-note-good' },
          fillText(t('batchStarted'), { approved: noticeCount, accepted: notice.run?.sent?.length ?? 0 }),
          notice.skipped?.length ? ` ${fillText(t('batchSkipped'), { n: notice.skipped.length, details: skippedSummary(t, notice.skipped) })}` : '',
          notice.runError ? ` (${notice.runError})` : '')
        : null
      return h('div', { className: 'dm-stack' },
        h('div', { className: 'dm-row dm-between' },
          h('div', null, h('h2', { className: 'dm-h2' }, campaign.name),
            h('div', { className: 'dm-muted' }, `${campaign.accountId} · ${statusText(t, campaign.status)}`)),
          h(Button, { kind: 'ghost', onClick: close }, t('close'))),
        h(ErrorNote, { error }),
        batchNotice,
        campaign.status === 'cancelled'
          ? h('div', { className: 'dm-note dm-note-warn' }, '这次发信已取消。')
          : batch && campaign.pendingDrafts === 0
            ? (campaign.status === 'active'
              ? h('div', { className: 'dm-note' }, t('batchRunningHint'))
              : null)
            : h(ApprovalBlock, {
              api, t, campaignId,
              onDone: async (out) => { setResult(out); await load(); onChanged?.() },
              onError: e => setError(e.message),
            }),
        result ? h('div', { className: 'dm-note dm-note-good' },
          t('sendResult'),
          result.sent ? `: ${result.sent.length} 封已提交服务器` : '',
          result.stoppedReason ? ` (${result.stoppedReason})` : '',
          result.nextAllowedAt ? ` · 下次允许 ${fmtTime(result.nextAllowedAt)}` : '') : null,
        h(Card, { title: t('messages') },
          h('div', { className: 'dm-table' },
            h('div', { className: 'dm-tr dm-tr-message dm-th' },
              h('span', null, '收件人'), h('span', null, '主题'), h('span', null, '状态'), h('span', null, '尝试'), h('span', null, '内容')),
            campaign.messages.map(m => {
              const hasBody = typeof m.body === 'string'
              const open = openMessageId === m.id && hasBody
              const detailId = `dm-message-content-${m.id}`
              return h('div', { className: 'dm-tr-group', key: m.id, 'data-campaign-row': m.id },
                h('div', { className: 'dm-tr dm-tr-message' },
                  h('span', null, m.email),
                  h('span', { className: 'dm-ellipsis' }, m.subject),
                  h('span', null, h(Badge, { tone: STATUS_TONE[m.status] || 'muted' }, statusText(t, m.status))),
                  h('span', null, String(m.attempts ?? 0)),
                  h('span', null, hasBody
                    ? h('button', {
                      type: 'button', className: 'dm-table-action',
                      'aria-expanded': open, 'aria-controls': detailId,
                      onClick: () => setOpenMessageId(current => current === m.id ? '' : m.id),
                    }, open ? t('hideMessage') : t('viewMessage'))
                    : '—')),
                open
                  ? h('div', { className: 'dm-message-detail dm-campaign-message-detail', id: detailId, 'data-campaign-message': m.id },
                    h('dl', { className: 'dm-detail-meta' },
                      h('div', null, h('dt', null, t('detailTo')), h('dd', null, m.email)),
                      h('div', null, h('dt', null, t('detailSubject')), h('dd', null, m.subject || t('noSubject'))),
                      m.sentAt ? h('div', null, h('dt', null, t('detailTime')), h('dd', null, fmtTime(m.sentAt))) : null),
                    h('pre', { className: 'dm-inbox-body' }, m.body || '（空）'),
                    campaign.attachments?.length
                      ? h('div', null,
                        h('div', { className: 'dm-chips' }, campaign.attachments.map(a =>
                          h('span', { className: 'dm-chip', key: a.id ?? a.filename }, `${a.filename} · ${fmtSize(a.size)}`))),
                        h('p', { className: 'dm-help' }, t('detailAttachmentsNote')))
                      : null)
                  : null)
            })),
          h('div', { className: 'dm-row' },
            h(Button, { kind: 'ghost', onClick: load }, t('refresh')),
            campaign.status !== 'cancelled' && campaign.status !== 'completed'
              ? h(Button, {
                kind: 'ghost',
                onClick: async () => {
                  if (!window.confirm(t('cancelCampaign') + '?')) return
                  try { await api.cancel({ campaignId }); await load(); onChanged?.() } catch (e) { setError(e.message) }
                },
              }, t('cancelCampaign'))
              : null)))
    }

    // ---------- compose helpers ----------
    const MAX_ATTACHMENTS_UI = 5
    const MAX_FILE_MB = 10

    // The panel inserts the Chinese slots so the body reads like a sentence;
    // `{{name}}` and `{{email}}` keep working, including in templates written
    // by hand. A recipient's own variable with the exact name still wins.
    const VAR_ALIASES = {
      '收件人名字': 'name', '名字': 'name', '姓名': 'name',
      '收件人邮箱': 'email', '邮箱': 'email', '邮件地址': 'email',
    }
    const VAR_LABELS = { name: 'varName', email: 'varEmail' }
    const SLOT_RE = /\{\{\s*([^{}\r\n]+?)\s*\}\}/g

    const slotBase = (key, values) => (values && Object.hasOwn(values, key) ? key : (VAR_ALIASES[key] ?? key))

    /** Replace {{var}} with supplied values; report anything the recipient lacks. */
    function renderTemplate(template, values) {
      const missing = new Set()
      const text = String(template ?? '').replace(SLOT_RE, (_, raw) => {
        const key = slotBase(raw, values)
        if (Object.hasOwn(values, key) && values[key] !== undefined && values[key] !== '') return String(values[key])
        missing.add(raw)
        return `〔缺少 ${raw}〕`
      })
      return { text, missing: [...missing] }
    }

    function templateVariables(template) {
      const out = new Set()
      for (const m of String(template ?? '').matchAll(SLOT_RE)) out.add(m[1])
      return out
    }

    function fmtSize(bytes) {
      const n = Number(bytes) || 0
      return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
    }

    function readAsBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(new Error('读取文件失败'))
        reader.onload = () => {
          const result = String(reader.result ?? '')
          const comma = result.indexOf(',')
          resolve(comma >= 0 ? result.slice(comma + 1) : result)
        }
        reader.readAsDataURL(file)
      })
    }

    function Compose({ api, t, state, onCreated, batch = false }) {
      const accounts = (state?.accounts ?? []).filter(a => a.ready)
      const [form, setForm] = useState({
        accountId: accounts[0]?.id ?? '', name: '', subject: '', body: '',
        attachments: [],
      })
      const [recipients, setRecipients] = useState([])
      const [draft, setDraft] = useState('')
      const [bulkOpen, setBulkOpen] = useState(false)
      const [bulkText, setBulkText] = useState('')
      const [bulkError, setBulkError] = useState('')
      const [previewOpen, setPreviewOpen] = useState(false)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const set = patch => setForm(prev => ({ ...prev, ...patch }))
      if (!accounts.length) return h('div', { className: 'dm-empty' }, t('noAccounts'))

      /**
       * Add recipients from free text. Returns the number actually added; bad
       * lines are reported to the caller instead of being swallowed, so the
       * bulk box and the single input can each show their own message.
       */
      const addRecipientsFrom = (text, report) => {
        // A pasted table often starts with a header row ("邮箱,名字"); drop it
        // instead of reporting it as a broken address.
        const rows = String(text).split(/\r?\n/)
        if (rows.length > 1 && !rows[0].includes('@') && /邮箱|邮件|地址|email|name|名字/i.test(rows[0])) rows.shift()
        const parsed = parseRecipients(rows.join('\n'))
        const known = new Set(recipients.map(r => r.email))
        const fresh = parsed.recipients.filter(r => !known.has(r.email))
        const dupes = parsed.recipients.length - fresh.length
        if (fresh.length) setRecipients(prev => [...prev, ...fresh])
        const notes = []
        if (parsed.errors.length) notes.push(parsed.errors.join('；'))
        if (dupes > 0) notes.push(`${dupes} ${t('duplicateSkipped')}`)
        report(notes.join('；'))
        return fresh.length
      }
      const addFromInput = () => {
        const value = draft.trim()
        if (!value) return
        if (addRecipientsFrom(value, setError) > 0) setDraft('')
      }
      const addFromBulk = () => {
        if (addRecipientsFrom(bulkText, setBulkError) > 0) { setBulkText(''); setBulkOpen(false); setBulkError('') }
      }
      const removeRecipient = (email) => setRecipients(prev => prev.filter(r => r.email !== email))

      const first = recipients[0]
      const usedVariables = useMemo(() => new Set([...templateVariables(form.subject), ...templateVariables(form.body)]), [form.subject, form.body])
      const preview = useMemo(() => {
        if (!first) return null
        const values = { ...first.variables, name: first.name ?? '', email: first.email }
        const subject = renderTemplate(form.subject, values)
        const body = renderTemplate(form.body, values)
        return { subject: subject.text, body: body.text, missing: [...new Set([...subject.missing, ...body.missing])] }
      }, [first, form.subject, form.body])
      const gaps = useMemo(() => {
        const bad = new Map()
        for (const r of recipients) {
          const values = { ...r.variables, name: r.name ?? '', email: r.email }
          for (const token of usedVariables) {
            const key = slotBase(token)
            if (!Object.hasOwn(values, key) || values[key] === '') {
              if (!bad.has(token)) bad.set(token, [])
              bad.get(token).push(r.email)
            }
          }
        }
        return [...bad.entries()]
      }, [recipients, usedVariables])

      const onFiles = async (event) => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (!files.length) return
        setError(''); setBusy('upload')
        try {
          for (const file of files) {
            if (form.attachments.length >= MAX_ATTACHMENTS_UI) { setError(t('attachLimit')); break }
            if (file.size > MAX_FILE_MB * 1024 * 1024) { setError(`${file.name}: ${t('attachTooBig')}`); continue }
            const contentBase64 = await readAsBase64(file)
            const meta = await api.uploadAttachment({ filename: file.name, contentBase64 })
            setForm(prev => ({ ...prev, attachments: [...prev.attachments, meta] }))
          }
        } catch (e) { setError(e.message) } finally { setBusy('') }
      }
      const removeAttachment = async (meta) => {
        setForm(prev => ({ ...prev, attachments: prev.attachments.filter(a => a.id !== meta.id) }))
        try { await api.removeAttachment({ uploadId: meta.id }) } catch { /* staged upload expires on its own */ }
      }

      const submit = async () => {
        setError('')
        if (!recipients.length) { setError(t('needRecipient')); return }
        if (!form.accountId) { setError(t('fromAccount')); return }
        if (!form.subject.trim()) { setError(t('needSubject')); return }
        if (!form.body.trim()) { setError(t('needBody')); return }
        if (gaps.length) {
          setError(`${t('missingVars')} ${gaps.map(([key, who]) => `${key}（${who.length} ${t('recipientsShort')}）`).join('、')}`)
          return
        }
        setBusy('create')
        try {
          const common = {
            accountId: form.accountId, name: form.name || form.subject || 'Dotmail',
            subject: form.subject, body: form.body, recipients,
            ...(form.attachments.length ? { attachmentIds: form.attachments.map(a => a.id) } : {}),
          }
          if (batch) {
            // One click is the whole batch's approval: the route creates the
            // drafts, approves them against their single digest and starts
            // sending within the account's limits. No per-message step.
            const result = await api.batchSend({ ...common, policy: { approvalMode: 'batch' } })
            if (!result?.added?.length) {
              const detail = skippedSummary(t, result?.skipped)
              setError(detail ? `${t('batchNoneAdded')}（${detail}）` : t('batchNoneAdded'))
              return
            }
            onCreated?.(result.campaignId, result)
          } else {
            const policy = { approvalMode: 'per_message' }
            const created = await api.createCampaign({ ...common, policy })
            onCreated?.(created.campaignId)
          }
        } catch (e) { setError(e.message) } finally { setBusy('') }
      }

      return h('div', { className: 'dm-mail' },
        h('div', { className: 'dm-mail-head' },
          h('span', { className: 'dm-mail-title' }, t(batch ? 'batchHead' : 'composeHead')),
          h(Button, { kind: 'primary', disabled: Boolean(busy), onClick: submit },
            busy === 'create'
              ? t(batch ? 'sendingBatch' : 'creating')
              : t(batch ? 'sendBatch' : 'createDrafts'))),
        h(ErrorNote, { error }),

        h('div', { className: 'dm-env' },
          h('label', { className: 'dm-env-row' },
            h('span', { className: 'dm-env-label' }, t('fromLabel')),
            h('select', { className: 'dm-env-input', value: form.accountId, onChange: e => set({ accountId: e.target.value }) },
              accounts.map(a => h('option', { key: a.id, value: a.id }, a.email)))),
          h('div', { className: 'dm-env-row dm-env-top' },
            h('span', { className: 'dm-env-label' }, t('toLabel')),
            h('div', { className: 'dm-to-wrap' },
              h('div', { className: 'dm-to-box' },
                recipients.map(r => h('span', { className: 'dm-to-chip', key: r.email },
                  r.name ? `${r.name} <${r.email}>` : r.email,
                  h('button', { type: 'button', className: 'dm-chip-x', title: t('removeRecipient'), onClick: () => removeRecipient(r.email) }, '×'))),
                h('input', {
                  className: 'dm-to-input', value: draft, placeholder: recipients.length ? '' : t('toPlaceholder'),
                  onChange: e => setDraft(e.target.value),
                  onKeyDown: e => {
                    if (e.key === 'Enter') { e.preventDefault(); addFromInput() }
                    if (e.key === 'Backspace' && !draft && recipients.length) removeRecipient(recipients[recipients.length - 1].email)
                  },
                  onBlur: () => { if (draft.trim()) addFromInput() },
                  onPaste: e => {
                    const text = e.clipboardData?.getData('text') ?? ''
                    if (/\r?\n/.test(text.trim())) {
                      e.preventDefault()
                      setDraft('')
                      addRecipientsFrom(text, setError)
                    }
                  },
                }),
                draft.trim()
                  ? h('button', { type: 'button', className: 'dm-to-add', onClick: addFromInput }, t('addRecipient'))
                  : null,
                h('button', {
                  type: 'button', className: 'dm-to-bulk',
                  title: bulkOpen ? t('bulkClose') : t('bulkPaste'),
                  onClick: () => { setBulkOpen(v => !v); setBulkError('') },
                }, bulkOpen ? t('bulkClose') : t('bulkAdd'))))),
          h('label', { className: 'dm-env-row' },
            h('span', { className: 'dm-env-label' }, t('subject')),
            h('input', { className: 'dm-env-input', value: form.subject, placeholder: t('subjectPh'), onChange: e => set({ subject: e.target.value }) }))),

        bulkOpen
          ? h('div', { className: 'dm-bulk' },
            h('textarea', {
              className: 'dm-bulk-text', rows: 4, value: bulkText,
              placeholder: t('bulkPlaceholder'), onChange: e => setBulkText(e.target.value),
            }),
            bulkError ? h('div', { className: 'dm-note dm-note-bad' }, bulkError) : null,
            h('div', { className: 'dm-row' },
              h(Button, { kind: 'primary', onClick: addFromBulk }, t('addToList')),
              h('label', { className: 'dm-file-import' },
                t('importFile'),
                h('input', {
                  type: 'file', accept: '.csv,.txt,.tsv,text/csv,text/plain', style: { display: 'none' },
                  onChange: async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file) return
                    try {
                      const text = await file.text()
                      setBulkText(text)
                      setBulkError('')
                    } catch (err) { setBulkError(err.message) }
                  },
                })),
              h(Button, { kind: 'ghost', onClick: () => { setBulkOpen(false); setBulkError('') } }, t('cancel'))))
          : null,

        gaps.length
          ? h('div', { className: 'dm-note dm-note-bad' },
            `${t('missingVars')} ${gaps.map(([key, who]) => `${key}（${who.length} ${t('recipientsShort')}）`).join('、')}`)
          : null,

        h('div', { className: 'dm-editor' },
          h('div', { className: 'dm-editor-bar' },
            h('span', { className: 'dm-bar-spacer' }),
            h('label', { className: 'dm-tool dm-tool-file' },
              busy === 'upload' ? t('uploading') : t('addFile'),
              h('input', { type: 'file', multiple: true, style: { display: 'none' }, onChange: onFiles })),
            h('button', { type: 'button', className: 'dm-tool', disabled: !preview, onClick: () => setPreviewOpen(v => !v) }, t('previewToggle'))),
          h('textarea', {
            className: 'dm-editor-body', value: form.body,
            placeholder: t('bodyPlaceholder'), onChange: e => set({ body: e.target.value }),
          })),
        usedVariables.size
          ? h('div', { className: 'dm-vars-used' },
            h('span', null, t('varsUsed')),
            [...usedVariables].map((token) => {
              const base = slotBase(token)
              const label = VAR_LABELS[base] ? t(VAR_LABELS[base]) : token
              const vars = first?.variables ?? {}
              const sample = Object.hasOwn(vars, base) ? String(vars[base] ?? '')
                : base === 'name' ? String(first?.name ?? '')
                : base === 'email' ? String(first?.email ?? '')
                : ''
              return h('span', { className: 'dm-var-chip', key: token }, `${label} → ${sample || t('varNoSample')}`)
            }))
          : null,
        form.attachments.length
          ? h('div', { className: 'dm-chips dm-chips-attach' }, form.attachments.map(a =>
            h('span', { className: 'dm-chip dm-chip-file', key: a.id },
              `${a.filename} · ${fmtSize(a.size)}`,
              h('button', { type: 'button', className: 'dm-chip-x', onClick: () => removeAttachment(a), title: t('removeFile') }, '×'))))
          : null,

        previewOpen && preview
          ? h('div', { className: 'dm-preview' },
            h('div', { className: 'dm-preview-head' }, t('previewTitle'), h('span', { className: 'dm-muted' }, ` · ${t('previewNote')}`)),
            h('div', { className: 'dm-preview-row' }, h('span', { className: 'dm-muted' }, t('previewTo')), h('strong', null, preview.subject || '—')),
            h('pre', { className: 'dm-preview-body' }, preview.body || '—'),
            preview.missing.length
              ? h('div', { className: 'dm-note dm-note-bad' }, `${t('missingVars')} ${preview.missing.join('、')}`)
              : null)
          : null,

        h('div', { className: 'dm-compose-foot' },
          // Per-message compose still asks for each letter separately. The
          // separate bulk-send entry above is one click for the whole list,
          // and the engine only allows that for a campaign created as batch.
          h('p', { className: 'dm-mode-note dm-help' }, t(batch ? 'batchModeHint' : 'modePerMessageHint'))))
    }

    const TASK_STATUS = { new: '未读', read: '已读', ignored: '已忽略', replied: '已回复', drafted: '待发送' }
    const taskStatusText = (t, status) => ({
      new: t('statusNew'), read: t('statusRead'), ignored: t('statusIgnored'),
      replied: t('statusReplied'), drafted: t('statusDrafted'),
    })[status] ?? status

    function BlockedList({ api, t, state, onChanged, setError }) {
      const rows = state?.blocked ?? []
      // People who replied "stop"/"退订". They are NOT blocked: this plugin
      // stopped blocking automatically because one mistyped word could silence
      // a real correspondent for good. Each row waits for a decision here.
      const requests = state?.unsubscribeRequests ?? []
      const accounts = state?.accounts ?? []
      const [form, setForm] = useState({ accountId: accounts[0]?.id ?? '', email: '' })
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')
      const add = async () => {
        setBusy('add')
        try {
          const result = await api.blockSender({ accountId: form.accountId, emails: form.email })
          const parts = []
          if (result.added?.length) parts.push(`${t('blockedAdded')} ${result.added.length}`)
          if (result.already?.length) parts.push(`${t('blockedAlready')} ${result.already.length}`)
          if (result.invalid?.length) parts.push(`${t('blockedInvalid')}：${result.invalid.join('、')}`)
          setNotice(parts.join(' · ') || t('blockedNothing'))
          if (result.added?.length) setForm({ ...form, email: '' })
          onChanged?.()
        } catch (e) { setError?.(e.message) } finally { setBusy('') }
      }
      const remove = async (row) => {
        setBusy(row.email)
        try { await api.unblockSender({ accountId: row.accountId, email: row.email }); onChanged?.() }
        catch (e) { setError?.(e.message) } finally { setBusy('') }
      }
      const confirm = async row => {
        setBusy(row.email)
        try {
          await api.blockSender({ accountId: row.accountId, emails: row.email, reason: 'unsubscribe' })
          onChanged?.()
        } catch (e) { setError?.(e.message) } finally { setBusy('') }
      }
      const dismiss = async row => {
        setBusy(row.email)
        try { await api.dismissUnsubscribe({ accountId: row.accountId, email: row.email }); onChanged?.() }
        catch (e) { setError?.(e.message) } finally { setBusy('') }
      }
      // "Not blocked" does not mean "send them the queued letters after all":
      // that is this separate, explicit click.
      const release = async row => {
        setBusy(row.email)
        try {
          const result = await api.releaseHeld({ accountId: row.accountId, email: row.email })
          setNotice(t('unsubReleased').replace('{n}', result?.released ?? 0))
          onChanged?.()
        } catch (e) { setError?.(e.message) } finally { setBusy('') }
      }
      return h(Card, { title: t('blockedTitle') },
        h('p', { className: 'dm-help' }, t('blockedHelp')),
        requests.length === 0
          ? null
          : h('div', { className: 'dm-list' }, requests.map(row => h('div', { className: 'dm-list-row', key: `req:${row.accountId}:${row.email}` },
            h('div', { className: 'dm-list-main' },
              h('strong', null, row.email),
              h('span', { className: 'dm-muted' }, row.held > 0
                ? `${t('unsubAsked')} · ${t('unsubHeld').replace('{n}', row.held)}`
                : t('unsubAsked'))),
            h('div', { className: 'dm-badges' },
              h(Button, { kind: 'primary', disabled: busy === row.email, onClick: () => confirm(row) }, t('unsubBlock')),
              h(Button, { kind: 'ghost', disabled: busy === row.email, onClick: () => dismiss(row) }, t('unsubKeep')),
              row.held > 0
                ? h(Button, { kind: 'ghost', disabled: busy === row.email, onClick: () => release(row) }, t('unsubRelease').replace('{n}', row.held))
                : null)))),
        rows.length === 0
          ? h('div', { className: 'dm-empty' }, t('blockedEmpty'))
          : h('div', { className: 'dm-list' }, rows.map(row => h('div', { className: 'dm-list-row', key: `${row.accountId}:${row.email}` },
            h('div', { className: 'dm-list-main' },
              h('strong', null, row.email),
              h('span', { className: 'dm-muted' }, `${row.accountId}${row.reason ? ` · ${row.reason}` : ''}`)),
            h('div', { className: 'dm-badges' },
              h(Button, { kind: 'ghost', disabled: busy === row.email, onClick: () => remove(row) }, t('unblock')))))),
        notice ? h('div', { className: 'dm-note dm-note-good' }, notice) : null,
        h('div', { className: 'dm-blocked-form' },
          accounts.length > 1
            ? h('select', { value: form.accountId, onChange: e => setForm({ ...form, accountId: e.target.value }) },
              accounts.map(a => h('option', { key: a.id, value: a.id }, a.email ?? a.id)))
            : null,
          h('textarea', {
            rows: 2, className: 'dm-grow',
            placeholder: t('blockPlaceholder'), value: form.email,
            onChange: e => setForm({ ...form, email: e.target.value }),
          }),
          h('div', { className: 'dm-row' },
            h('span', { className: 'dm-help' }, t('blockFormat')),
            h(Button, { kind: 'primary', disabled: busy === 'add' || !form.email.trim() || !form.accountId, onClick: add }, t('blockAdd')))))
    }

    function RecentEmails({ api, t, state, onChanged }) {
      // The overview already carries the newest page. Search and "load older"
      // ask the engine, because filtering an array that was truncated to 30 is
      // how a mailbox appears to be missing mail it actually has.
      const first = state?.messages ?? []
      const [rows, setRows] = useState(first)
      const [total, setTotal] = useState(state?.messagesTotal ?? first.length)
      const [hasMore, setHasMore] = useState(Boolean(state?.messagesHasMore))
      const [cursor, setCursor] = useState(null)
      const [query, setQuery] = useState('')
      const [direction, setDirection] = useState('')
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [openId, setOpenId] = useState(null)
      const [detail, setDetail] = useState(null)
      const [detailBusy, setDetailBusy] = useState('')
      const detailToken = useRef(0)
      const PAGE = 30

      const closeDetail = () => {
        detailToken.current++
        setOpenId(null); setDetail(null); setDetailBusy('')
      }
      const showDetail = async row => {
        if (openId === row.id) { closeDetail(); return }
        const token = ++detailToken.current
        setOpenId(row.id); setDetail(null); setDetailBusy(row.id); setError('')
        try {
          const result = await api.messageDetail({ id: row.id })
          if (token === detailToken.current) setDetail(result)
        } catch (e) {
          if (token !== detailToken.current) return
          setOpenId(null); setError(e.message)
        } finally {
          if (token === detailToken.current) setDetailBusy('')
        }
      }
      const load = async ({ append = false, q = query, dir = direction, from = null } = {}) => {
        setBusy(append ? 'more' : 'search'); setError('')
        try {
          // The cursor is a {at,id} pair: a received letter and its reply can
          // share one millisecond, and a timestamp alone would drop one of them.
          const page = await api.listMessages({
            limit: PAGE,
            ...(q.trim() ? { query: q.trim() } : {}),
            ...(dir ? { direction: dir } : {}),
            ...(from ? { before: from.at, beforeId: from.id } : {}),
          })
          setRows(prev => append ? [...prev, ...page.messages] : page.messages)
          setTotal(page.total)
          setHasMore(page.hasMore)
          setCursor(page.nextBefore)
          if (!append) closeDetail()
        } catch (e) { setError(e.message) } finally { setBusy('') }
      }
      const search = e => { e?.preventDefault?.(); load({ q: query, dir: direction }) }
      const changeDirection = value => { setDirection(value); load({ q: query, dir: value }) }
      const remove = async (row) => {
        if (!window.confirm(t('confirmDeleteMail'))) return
        setBusy(row.id)
        try {
          await api.deleteMessage({ id: row.id })
          setRows(prev => prev.filter(x => x.id !== row.id))
          setTotal(n => Math.max(0, n - 1))
          if (openId === row.id) closeDetail()
          onChanged?.()
        } catch (e) { setError(e.message) } finally { setBusy('') }
      }
      const filtered = Boolean(query.trim()) || Boolean(direction)
      let detailView = null
      if (openId) {
        const legacyReply = detail?.bodySource === 'reply_draft'
        const missingNote = detail && !detail.bodySource
          ? t(detail.bodyOmittedReason === 'deleted_task' ? 'detailDeletedTask' : 'detailUnavailable')
          : ''
        detailView = h('div', { className: 'dm-message-detail', 'data-message-detail': openId },
          h('div', { className: 'dm-row dm-between' },
            h('strong', null, t('messageDetailTitle')),
            h(Button, { kind: 'ghost', onClick: closeDetail }, t('hideMessage'))),
          !detail
            ? h('p', { className: 'dm-help' }, detailBusy === openId ? t('loading') : '')
            : h('div', { className: 'dm-stack' },
              h('dl', { className: 'dm-detail-meta' },
                h('div', null,
                  h('dt', null, t(detail.direction === 'in' ? 'detailFrom' : 'detailTo')),
                  h('dd', null, detail.direction === 'in' && detail.peerName ? `${detail.peerName} · ${detail.peer}` : detail.peer)),
                detail.cc ? h('div', null, h('dt', null, t('detailCc')), h('dd', null, detail.cc)) : null,
                h('div', null, h('dt', null, t('detailSubject')), h('dd', null, detail.subject || t('noSubject'))),
                h('div', null, h('dt', null, t('detailTime')), h('dd', null, fmtTime(detail.at)))),
              detail.bodySource
                ? h('pre', { className: 'dm-inbox-body' }, detail.body || '(空)')
                : h('p', { className: 'dm-help' }, missingNote),
              legacyReply ? h('p', { className: 'dm-help' }, t('detailLegacyReply')) : null,
              detail.direction === 'in' && detail.bodyNote
                ? h('p', { className: 'dm-help' }, t(`decodeNote_${detail.bodyNote}`))
                : null,
              detail.attachments?.length
                ? h('div', { className: 'dm-stack' },
                  h('div', { className: 'dm-chips' }, detail.attachments.map((a, i) =>
                    h('span', { className: 'dm-chip', key: `${a.filename}-${i}` }, a.size ? `${a.filename} · ${fmtSize(a.size)}` : a.filename))),
                  h('p', { className: 'dm-help' }, t('detailAttachmentsNote')))
                : null))
      }
      return h('div', { className: 'dm-stack' },
        h(ErrorNote, { error, onClose: () => setError('') }),
        h(Card, { title: t('recentTitle') },
          h('p', { className: 'dm-help' }, t('recentHelp')),
          h('form', { className: 'dm-row', onSubmit: search },
            h('input', {
              className: 'dm-input', type: 'search', value: query,
              placeholder: t('recentSearchPh'), 'aria-label': t('recentSearchPh'),
              onChange: e => setQuery(e.target.value),
            }),
            h(Button, { kind: 'primary', disabled: busy !== '', type: 'submit' }, t('recentSearch'))),
          h('div', { className: 'dm-row' },
            h(Button, { kind: direction === '' ? 'primary' : 'ghost', onClick: () => changeDirection('') }, t('recentAll')),
            h(Button, { kind: direction === 'in' ? 'primary' : 'ghost', onClick: () => changeDirection('in') }, t('recentOnlyIn')),
            h(Button, { kind: direction === 'out' ? 'primary' : 'ghost', onClick: () => changeDirection('out') }, t('recentOnlyOut'))),
          h('p', { className: 'dm-help' }, filtered
            ? t('recentShown').replace('{shown}', rows.length).replace('{total}', total)
            : t('recentCount').replace('{n}', total)),
          detailView,
          rows.length === 0
            ? h('div', { className: 'dm-empty' }, filtered ? t('recentNoMatch') : t('recentEmpty'))
            : h('div', { className: 'dm-list' }, rows.map(row => h('div', { className: 'dm-list-row', key: row.id },
              h('button', {
                type: 'button', className: 'dm-list-main dm-list-open',
                title: openId === row.id ? t('hideMessage') : t('viewMessage'),
                'aria-expanded': openId === row.id,
                onClick: () => showDetail(row),
              },
                h('strong', null, `${row.direction === 'in' ? '←' : '→'} ${row.peerName ? `${row.peerName} · ` : ''}${row.peer}`),
                h('span', { className: 'dm-muted' }, `${row.subject || t('noSubject')} · ${fmtTime(row.at)}`)),
              h('div', { className: 'dm-badges' },
                h(Badge, { tone: row.direction === 'in' ? 'info' : 'good' }, row.direction === 'in' ? t('dirIn') : t('dirOut')),
                h(Button, { kind: 'ghost', disabled: detailBusy !== '', onClick: () => showDetail(row) }, openId === row.id ? t('hideMessage') : t('viewMessage')),
                h(Button, { kind: 'ghost', disabled: busy === row.id, onClick: () => remove(row) }, t('deleteRecord')))))),
          hasMore
            ? h('div', { className: 'dm-row' },
              h(Button, { kind: 'default', disabled: busy !== '', onClick: () => load({ append: true, from: cursor }) }, t('recentMore')))
            : null))
    }

    function Inbox({ api, t, state, onError, onChanged }) {
      const [openId, setOpenId] = useState(null)
      const [detail, setDetail] = useState(null)
      const [reply, setReply] = useState('')
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')
      const [reads, setReads] = useState({})
      const tasks = state?.tasks ?? []
      // The legacy permissionMode is no longer what decides anything; the
      // three-value replyMode is. Reading the old field here made the hint
      // disagree with the setting that actually gates the send.
      const mode = state?.settings?.replyMode ?? 'manual'

      const openTask = async (task) => {
        setBusy('read'); setNotice(''); setReply('')
        try {
          setReads({})
          setDetail(await api.readTask({ taskId: task.id }))
          setOpenId(task.id)
          if (task.status === 'new') { try { await api.taskStatus({ taskId: task.id, status: 'read' }) } catch { /* non-fatal */ } }
        } catch (e) { onError?.(e.message) } finally { setBusy('') }
      }
      const sendReply = async () => {
        if (!detail || !reply.trim()) return
        setBusy('send'); setNotice('')
        try {
          await api.replyTask({ taskId: detail.id, body: reply })
          setNotice(t('taskReplied')); setReply('')
          setDetail(prev => prev ? { ...prev, status: 'replied' } : prev)
        } catch (e) { onError?.(e.message) } finally { setBusy('') }
      }
      const readAttachment = async (index) => {
        if (!detail) return
        setBusy(`read-att-${index}`)
        try {
          const result = await api.readAttachment({ taskId: detail.id, index })
          setReads(prev => ({ ...prev, [index]: result }))
        } catch (e) { onError?.(e.message) } finally { setBusy('') }
      }
      const ignore = async () => {
        if (!detail) return
        setBusy('ignore')
        try { await api.taskStatus({ taskId: detail.id, status: 'ignored' }); setNotice(t('taskIgnored')) }
        catch (e) { onError?.(e.message) } finally { setBusy('') }
      }
      // Re-check what the assistant's current settings allow without touching
      // the mailbox again. After a rule/setting/model change the list refresh
      // alone only showed the old waitingReason; this asks the engine to judge
      // stored letters again. A manual reply needs nothing from here.
      const reassess = async () => {
        setBusy('reassess'); setNotice('')
        try {
          const result = await api.reassessTasks(detail ? { taskIds: [detail.id] } : {})
          setNotice(t('inboxReassessDone').replace('{replied}', result?.autoReplied?.length ?? 0).replace('{waiting}', result?.awaitingApproval?.length ?? 0))
          await onChanged?.()
          if (detail) {
            try { setDetail(await api.readTask({ taskId: detail.id })) } catch { /* task may have been removed */ }
          }
        } catch (e) { onError?.(e.message) } finally { setBusy('') }
      }
      const toggleDraftOnly = async checked => {
        if (!detail) return
        try {
          await api.setTaskDraftOnly({ taskId: detail.id, draftOnly: checked })
          setDetail(await api.readTask({ taskId: detail.id }))
          await onChanged?.()
        } catch (err) { onError?.(err.message) }
      }

      return h('div', { className: 'dm-inbox' },
        h('div', { className: 'dm-inbox-list' },
          h('div', { className: 'dm-inbox-head' },
            h('strong', null, t('tabInbox')),
            h('span', { className: 'dm-muted' }, `${tasks.length}`)),
          h('div', { className: 'dm-inbox-reassess' },
            h(Button, { kind: 'default', disabled: busy === 'reassess', onClick: reassess },
              busy === 'reassess' ? t('loading') : t('reassessInbox')),
            h('p', { className: 'dm-help' }, t('inboxReassessHint'))),
          tasks.length === 0
            ? h('div', { className: 'dm-empty dm-inbox-empty' }, t('noTasks'))
            : tasks.map(task => h('button', {
              type: 'button', key: task.id,
              className: `dm-inbox-row${openId === task.id ? ' is-on' : ''}`,
              onClick: () => openTask(task),
            },
              h('div', { className: 'dm-inbox-row-top' },
                h('strong', { className: 'dm-ellipsis' }, task.fromName || task.from),
                h('span', { className: 'dm-muted' }, fmtTime(task.receivedAt))),
              h('div', { className: 'dm-inbox-subject dm-ellipsis' }, task.subject),
              h('div', { className: 'dm-inbox-preview dm-ellipsis' }, task.preview),
              task.handoff && task.handoff !== 'direct'
                ? h('span', { className: `dm-chip dm-handoff is-${task.handoff}` },
                  task.handoff === 'cc' ? t('handoffCc') : t('handoffMaterial'))
                : null,
              task.status !== 'new'
                ? h('span', { className: `dm-inbox-status is-${task.status}` }, taskStatusText(t, task.status))
                : null))),
        h('div', { className: 'dm-inbox-read' },
          !detail
            ? h('div', { className: 'dm-inbox-placeholder' }, t('pickTask'))
            : h('div', { className: 'dm-inbox-doc' },
              h('div', { className: 'dm-inbox-doc-head' },
                h('h3', null, detail.subject || t('noSubject')),
              h('div', { className: 'dm-muted' },
                  `${detail.fromName ? detail.fromName + ' · ' : ''}${detail.from} · ${fmtTime(detail.receivedAt)}`)),
              h('div', { className: 'dm-handoff-note' },
                h('strong', null, t(
                  detail.handoff === 'cc' ? 'handoffCc'
                    : detail.handoff === 'material' ? 'handoffMaterial' : 'handoffDirect')),
                h('span', null, t(
                  detail.handoff === 'cc' ? 'handoffCcWhy'
                    : detail.handoff === 'material' ? 'handoffMaterialWhy' : 'handoffDirectWhy')),
                (detail.replyTo ?? []).length
                  ? h('span', { className: 'dm-muted' }, `${t('replyGoesTo')}：${(detail.replyTo ?? []).join('、')}`)
                  : null),
              detail.attachments.length
                ? h('div', { className: 'dm-chips' }, detail.attachments.map((a, index) =>
                  h('button', {
                    type: 'button', key: `${a.filename}-${index}`,
                    className: `dm-chip dm-chip-btn${reads[index] ? ' is-read' : ''}`,
                    title: t('readAttachmentHelp'),
                    onClick: () => readAttachment(index),
                  }, `${a.filename} · ${fmtSize(a.size)}${reads[index] ? '' : ' · ' + t('readAttachment')}`)))
                : null,
              detail.attachments.length && Object.keys(reads).length
                ? h('div', { className: 'dm-attachment-reads' }, detail.attachments.map((a, index) => {
                  const read = reads[index]
                  if (!read) return null
                  return h('div', { className: 'dm-note dm-note-info', key: `read-${index}` },
                    h('strong', null, read.filename || a.filename),
                    read.kind ? h('span', { className: 'dm-muted' }, ` · ${read.kind}`) : null,
                    read.text
                      ? h('pre', { className: 'dm-inbox-draft' }, read.text)
                      : h('p', null, read.note || t('attachmentEmpty')),
                    read.truncated ? h('p', { className: 'dm-help' }, t('attachmentTruncated')) : null)
                }))
                : null,
              detail.status !== 'replied' && detail.waitingReason
                ? h('div', { className: `dm-note ${detail.lastError ? 'dm-note-bad' : 'dm-note-warn'}` },
                  h('strong', null, t('whyWaiting')),
                  h('span', null, reasonText(t, detail.waitingReason) || detail.waitingReason),
                  detail.lastError
                    ? h('span', { className: 'dm-muted' }, ` · ${detail.lastError.code}`)
                    : null)
                : null,
              detail.replyBody
                ? h('div', { className: 'dm-note dm-note-good' },
                  h('div', null, t('repliedWith')),
                  h('pre', { className: 'dm-inbox-draft' }, detail.replyBody))
                : null,
              h('div', { className: 'dm-note dm-note-warn' }, t('untrusted')),
              h('pre', { className: 'dm-inbox-body' }, detail.text || '(空)'),
              detail.bodyNote
                ? h('p', { className: 'dm-help' }, t(`decodeNote_${detail.bodyNote}`) || detail.bodyNote)
                : null,
              detail.draft
                ? h('div', { className: 'dm-note dm-note-good' },
                  h('div', null, t('assistantDraft')),
                  h('p', { className: 'dm-help' }, t('replyAutoDraft')),
                  h('pre', { className: 'dm-inbox-draft' }, detail.draft),
                  h('div', { className: 'dm-row' },
                    h(Button, { kind: 'primary', onClick: () => setReply(detail.draft) }, t('useDraft'))))
                : null,
              h('div', { className: 'dm-inbox-reply' },
                h('p', { className: 'dm-help' }, `${t('replyToSendsTo')}：${(detail.replyTo ?? []).join('、')}`),
                h('label', { className: 'dm-inline' },
                  h('input', {
                    type: 'checkbox', checked: Boolean(detail.draftOnly), disabled: Boolean(busy),
                    onChange: async e => {
                      const input = e.target
                      const draftOnly = input.checked
                      if (!draftOnly && typeof window !== 'undefined' && typeof window.confirm === 'function'
                        && !window.confirm(t('confirmUnpinDraft'))) { input.checked = true; return }
                      await toggleDraftOnly(draftOnly)
                    },
                  }),
                  h('span', null, t('draftOnlyLabel'))),
                h('p', { className: 'dm-help' }, t('replyManualWillSend')),
                h('textarea', {
                  rows: 5, value: reply, placeholder: t('replyPlaceholder'),
                  onChange: e => setReply(e.target.value),
                }),
                notice ? h('div', { className: 'dm-note dm-note-good' }, notice) : null,
                h('div', { className: 'dm-row' },
                  h(Button, { kind: 'primary', disabled: busy === 'send' || !reply.trim() || detail.status === 'replied', onClick: sendReply },
                    busy === 'send' ? t('sending') : t('sendReply')),
                  h(Button, { kind: 'ghost', onClick: ignore }, t('ignoreTask'))),
                h('p', { className: 'dm-help' }, t('replyIsThreaded')),
                mode === 'review'
                  ? h('p', { className: 'dm-help' }, t('modeHintInline'))
                  : null))))
    }


    /**
     * The principles that authorise an automatic reply. The form is the point:
     * an empty textarea saying "write your instruction" is where people stop,
     * so every field carries an example and a template fills the whole form in
     * one tap. Nothing here decides whether the assistant answers at all -
     * that is the two-mode card next to it.
     */
    function RulesCard({ api, t, state, accountId, replyMode, onChanged, setError }) {
      const rules = (state?.rules ?? []).filter(r => !r.accountId || r.accountId === accountId)
      const empty = { from: '', subjectContains: '', bodyContains: '', instruction: '' }
      const [form, setForm] = useState(empty)
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')
      const set = patch => setForm(prev => ({ ...prev, ...patch }))

      // Conditions must at least mean something, so each template carries the
      // keyword it demonstrates; both keyword and principle stay editable.
      const TEMPLATES = [
        { key: 'quote', label: t('tplQuote'), subjectContains: '报价', instruction: t('tplQuoteBody') },
        { key: 'progress', label: t('tplProgress'), subjectContains: '进度', instruction: t('tplProgressBody') },
        { key: 'partner', label: t('tplPartner'), subjectContains: '合作', instruction: t('tplPartnerBody') },
      ]

      const describe = rule => {
        const parts = []
        if (rule.from) parts.push(`${t('ruleFromShort')} ${rule.from}`)
        if (rule.subjectContains) parts.push(`${t('ruleSubjectShort')}「${rule.subjectContains}」`)
        if (rule.bodyContains) parts.push(`${t('ruleBodyShort')}「${rule.bodyContains}」`)
        return parts.join(' · ') || t('ruleEveryone')
      }

      const save = async () => {
        setBusy('save'); setError?.(''); setNotice('')
        try {
          const saved = await api.saveRule({ ...form, accountId })
          const answered = saved?.reassessed?.autoReplied?.length ?? 0
          const drafted = saved?.reassessed?.drafted?.length ?? 0
          setNotice(answered || drafted
            ? `${t('ruleSaved')} · ${t('ruleSavedRejudged').replace('{replied}', answered).replace('{drafted}', drafted)}`
            : t('ruleSaved'))
          setForm(empty)
          onChanged?.()
        } catch (e) { setError?.(e.message) } finally { setBusy('') }
      }
      const remove = async rule => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('ruleRemoveConfirm'))) return
        setBusy(rule.id)
        try { await api.deleteRule({ ruleId: rule.id }); onChanged?.() }
        catch (e) { setError?.(e.message) } finally { setBusy('') }
      }

      return h(Card, { title: t('rulesTitle') },
        h('p', { className: 'dm-help' }, t('rulesHelp')),
        replyMode === 'manual' ? h('p', { className: 'dm-help' }, t('rulesIdle')) : null,
        rules.length === 0
          ? h('div', { className: 'dm-empty' }, t('noRules'))
          : h('div', { className: 'dm-rules' }, rules.map(rule => h('div', { className: 'dm-rule', key: rule.id },
            h('div', { className: 'dm-rule-main' },
              h('strong', null, describe(rule)),
              h('div', { className: 'dm-rule-body' }, rule.replyBody)),
            h(Button, { kind: 'ghost', disabled: busy === rule.id, onClick: () => remove(rule) }, t('ruleDelete'))))),
        h('div', { className: 'dm-rule-form' },
          h('p', { className: 'dm-help' }, t('rulesTemplateHint')),
          h('div', { className: 'dm-chips' }, TEMPLATES.map(tpl => h('button', {
            type: 'button', key: tpl.key, className: 'dm-var',
            onClick: () => set({ subjectContains: tpl.subjectContains, instruction: tpl.instruction }),
          }, tpl.label))),
          h('div', { className: 'dm-grid2' },
            h(Field, { label: t('ruleFrom'), help: t('ruleFromHelp') },
              h('input', { value: form.from, placeholder: 'partner@company.com', onChange: e => set({ from: e.target.value }) })),
            h(Field, { label: t('ruleSubject'), help: t('ruleSubjectHelp') },
              h('input', { value: form.subjectContains, placeholder: '报价', onChange: e => set({ subjectContains: e.target.value }) }))),
          h(Field, { label: t('ruleBody'), help: t('ruleBodyHelp') },
            h('input', { value: form.bodyContains, placeholder: '合作', onChange: e => set({ bodyContains: e.target.value }) })),
          h(Field, { label: t('ruleReply'), help: t('ruleReplyHelp') },
            h('textarea', { rows: 3, value: form.instruction, placeholder: t('ruleInstructionPh'), onChange: e => set({ instruction: e.target.value }) })),
          h('div', { className: 'dm-row' },
            h(Button, { kind: 'primary', disabled: busy === 'save' || !form.instruction.trim(), onClick: save },
              busy === 'save' ? t('saving') : t('addRule')))),
        notice ? h('div', { className: 'dm-note dm-note-good' }, notice) : null)
    }

    function AssistantSettings({ api, t, state, onChanged }) {
      const s = state?.settings ?? {}
      const assistants = state?.assistants ?? []
      const accounts = state?.accounts ?? []
      const [accountId, setAccountId] = useState(assistants[0]?.accountId ?? accounts[0]?.id ?? '')
      const current = assistants.find(a => a.accountId === accountId) ?? null
      const initial = () => ({
        name: current?.name ?? s.assistantName ?? 'Dot',
        // Fall back to the global default when this mailbox has no saved
        // assistant record yet, so the card shows the mode that is in force.
        replyMode: current?.replyMode ?? s.replyMode ?? 'manual',
        ccOwner: current?.ccOwner !== false,
        selfIntro: current?.selfIntro ?? '',
        autoReplyDaily: current?.autoReplyDaily ?? 20,
        disclosure: current?.disclosure === true && Boolean(String(current?.disclosureText ?? '').trim()),
        disclosureText: current?.disclosureText ?? '',
        draftFirst: current?.draftFirst === true,
        memory: current?.memory !== false,
        ownerEmail: (current?.trustedSenders ?? []).join(', '),
      })
      const [form, setForm] = useState(initial)
      useEffect(() => { setForm(initial()) }, [accountId])
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const set = patch => setForm(prev => ({ ...prev, ...patch }))

      const saveSettings = async () => {
        setBusy('save'); setError(''); setNotice('')
        try {
          const disclosureText = String(form.disclosureText ?? '').trim()
          if (form.disclosure && !disclosureText) {
            setError(t('disclosureRequired'))
            return
          }
          await api.saveSettings({
            ...form,
            disclosureText,
            trustedSenders: String(form.ownerEmail ?? '').split(/[\s,;，；]+/).map(x => x.trim()).filter(Boolean),
            accountId,
          })
          setNotice(t('saved')); onChanged?.()
        } catch (e) { setError(e.message) } finally { setBusy('') }
      }

      // No "answer everyone" card: unattended sending always needs a principle
      // of yours that matches, so a single stray click cannot make the
      // assistant write to strangers.
      const MODES = [
        ['review', t('replyReview'), t('replyReviewHelp')],
        ['manual', t('replyManual'), t('replyManualHelp')],
      ]

      return h('div', { className: 'dm-stack' },
        h(ErrorNote, { error }),
        notice ? h('div', { className: 'dm-note dm-note-good' }, notice) : null,
        h(Card, { title: t('assistantTitle') },
          h('p', { className: 'dm-help' }, t('assistantHelp')),
          h('p', { className: 'dm-help' }, t('saveSettingsHint')),
          accounts.length > 1
            ? h(Field, { label: t('assistantMailbox') },
                h('select', {
                  value: accountId,
                  onChange: e => setAccountId(e.target.value),
                }, accounts.map(a => h('option', { key: a.id, value: a.id }, `${a.email ?? a.id}${a.name ? ` · ${a.name}` : ''}`))))
            : (accounts[0] ? h('p', { className: 'dm-help' }, `${t('assistantMailbox')}：${accounts[0].email ?? accounts[0].id}`) : null),
          h('p', { className: `dm-help${state?.assistant?.ready ? '' : ' dm-warn'}` },
            state?.assistant?.ready
              ? `${t('modelReady')} ${state.assistant.provider} / ${state.assistant.model}`
              : t('modelMissing')),
          h('p', { className: 'dm-help' }, t('replyModeTitle')),
          h('div', { className: 'dm-mode-pick' }, MODES.map(([key, label, help]) =>
            h('button', {
              type: 'button', key,
              className: `dm-mode-card${form.replyMode === key ? ' is-on' : ''}`,
              onClick: () => set({ replyMode: key }),
            }, h('strong', null, label), h('span', null, help)))),
          form.replyMode === 'review'
            ? h('div', { className: 'dm-note' }, t('reviewRuleHint'))
            : null,
          h('p', { className: 'dm-help' }, t('settingsMap')),
          h('label', { className: 'dm-inline' },
            h('input', { type: 'checkbox', checked: form.ccOwner, onChange: e => set({ ccOwner: e.target.checked }) }),
            h('span', null, t('ccOwnerLabel'))),
          h('label', { className: 'dm-inline' },
            h('input', { type: 'checkbox', checked: form.disclosure, onChange: e => set({ disclosure: e.target.checked }) }),
            h('span', null, t('disclosureLabel'))),
          h('label', { className: 'dm-inline' },
            h('input', { type: 'checkbox', checked: form.draftFirst, onChange: e => set({ draftFirst: e.target.checked }) }),
            h('span', null, t('draftFirstLabel'))),
          h('label', { className: 'dm-inline' },
            h('input', { type: 'checkbox', checked: form.memory, onChange: e => set({ memory: e.target.checked }) }),
            h('span', null, t('memoryLabel'))),
          h(Field, { label: t('disclosureTextLabel'), help: t('disclosureHelp') },
            h('input', {
              value: form.disclosureText, maxLength: 1000, placeholder: t('disclosureTextPh'),
              onChange: e => set({ disclosureText: e.target.value }),
            })),
          h(Field, { label: t('ownerWhoLabel'), help: t('ownerWhoHelp') },
            h('input', {
              value: form.ownerEmail, placeholder: '1759279542@qq.com', autoComplete: 'email',
              onChange: e => set({ ownerEmail: e.target.value }),
            })),
          h(Field, { label: t('selfIntroLabel'), help: t('selfIntroHelp') },
            h('input', { value: form.selfIntro, onChange: e => set({ selfIntro: e.target.value }), placeholder: t('selfIntroPh') })),
          h('div', { className: 'dm-grid2' },
            h(Field, { label: t('autoDailyLabel'), help: t('autoDailyHelp') },
              h('input', { type: 'number', min: 0, max: 500, value: form.autoReplyDaily, onChange: e => set({ autoReplyDaily: Number(e.target.value) }) })),
            h(Field, { label: t('assistantNameLabel'), help: t('assistantNameHelp') },
              h('input', { value: form.name, onChange: e => set({ name: e.target.value }), placeholder: 'Dot' }))),
          h('div', { className: 'dm-row' },
            h(Button, { kind: 'primary', disabled: Boolean(busy), onClick: saveSettings }, busy === 'save' ? t('saving') : t('saveSettings')))),
        h(RulesCard, { api, t, state, accountId, replyMode: form.replyMode, onChanged, setError }),
        )
    }

    function DotmailPage(props) {
      const api = props.dotmail?.api
      const t = props.dotmail?.t ?? (key => zh[key] ?? key)
      const [tab, setTab] = useState('overview')
      // `initialState` lets the panel render a fixed snapshot (tests and
      // design previews) without waiting for the first fetch.
      const [state, setState] = useState(props.dotmail?.initialState ?? null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState('')
      const [campaignId, setCampaignId] = useState(null)
      const [openContent, setOpenContent] = useState(false)
      const [batchNotice, setBatchNotice] = useState(null)
      const [editing, setEditing] = useState(null)
      const [addingAccount, setAddingAccount] = useState(false)
      // The add-mailbox button used to look dead whenever the form was already
      // open. Give it a visible state (label flips to "Cancel") and scroll the
      // form into view so a click always produces feedback.
      const accountFormRef = useRef(null)
      useEffect(() => {
        const node = accountFormRef.current
        if (!(addingAccount || editing) || !node || typeof node.scrollIntoView !== 'function') return
        node.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, [addingAccount, editing])

      const refresh = useCallback(async () => {
        setBusy('load')
        try {
          const next = await api.state()
          setState(next)
          // The state snapshot already carries the counts, so the dot learns
          // them from here rather than polling a second time.
          if (next?.unread) announceUnread(next.unread.count)
          setError('')
        }
        catch (e) { setError(e.message) }
        finally { setBusy('') }
      }, [api])
      useEffect(() => { refresh() }, [refresh])

      // Opening the inbox is the act of looking: clear the sidebar dot then, so
      // the signal disappears as soon as the mail it pointed at is on screen.
      useEffect(() => {
        if (tab !== 'inbox' || !api?.markSeen) return
        announceUnread(0)
        // Publish the count the server returned: a dot poll that was in flight
        // when the inbox opened may still answer with the old number, and
        // clearing then re-lighting the dot reads as a bug.
        api.markSeen({})
          .then(result => { if (result && typeof result.count === 'number') announceUnread(result.count) })
          .catch(() => { /* the dot clears on the next open */ })
      }, [tab, api])

      const sync = async () => {
        setBusy('sync'); setError('')
        try { await api.sync({}); await refresh() } catch (e) { setError(e.message) } finally { setBusy('') }
      }

      const openCampaign = (id, content = false) => {
        setBatchNotice(null); setCampaignId(id); setOpenContent(content === true); setTab('campaign')
      }
      const tabs = [
        ['overview', t('tabOverview')], ['compose', t('tabCompose')], ['batch', t('tabBatch')], ['inbox', t('tabInbox')], ['recent', t('tabRecent')], ['accounts', t('tabAccounts')],
      ]
      return h('div', { className: 'dm-page' },
        h('header', { className: 'dm-head' },
          h('div', null,
            h('h1', { className: 'dm-h1' }, t('title')),
            h('p', { className: 'dm-sub' }, t('subtitle'))),
          h('div', { className: 'dm-row' },
            state?.inboxCheckedAt
              ? h('span', { className: 'dm-help' }, `${t('lastCheck')} ${fmtTime(state.inboxCheckedAt)}`)
              : null,
            h(Button, { onClick: refresh, disabled: busy === 'load' }, t('refresh')),
            h(Button, { onClick: sync, disabled: busy === 'sync' }, busy === 'sync' ? t('loading') : t('syncInbox')))),
        h('nav', { className: 'dm-tabs' }, tabs.map(([id, label]) =>
          h('button', {
            type: 'button', key: id,
            className: `dm-tab${tab === id ? ' is-active' : ''}`,
            onClick: () => { setTab(id); setCampaignId(null); setOpenContent(false); setBatchNotice(null) },
          }, label))),
        h(ErrorNote, { error, onClose: () => setError('') }),
        !state && busy === 'load' ? h('div', { className: 'dm-muted' }, t('loading')) : null,
        state && (state.accounts?.length ?? 0) === 0 && tab !== 'accounts'
          ? h('div', { className: 'dm-empty' },
            h('p', null, t('noAccounts')),
            h(Button, { kind: 'primary', onClick: () => { setTab('accounts'); setAddingAccount(true) } }, t('addAccount')))
          : null,
        state && tab === 'overview' ? h(Overview, { api, t, state, openCampaign, onChanged: refresh }) : null,
        state && tab === 'campaign' && campaignId
          ? h(CampaignPanel, {
            api, t, campaignId, notice: batchNotice, initialContent: openContent,
            close: () => { setCampaignId(null); setOpenContent(false); setBatchNotice(null); setTab('overview') },
            onChanged: refresh,
          })
          : null,
        state && tab === 'recent'
          ? h(RecentEmails, { api, t, state, onChanged: refresh })
          : null,
        state && tab === 'compose'
          ? h(Compose, { api, t, state, onCreated: async (id) => { await refresh(); openCampaign(id) } })
          : null,
        state && tab === 'batch'
          ? h(Compose, {
            api, t, state, batch: true,
            onCreated: async (id, result) => {
              await refresh()
              setBatchNotice(result ?? null)
              setCampaignId(id)
              setOpenContent(false)
              setTab('campaign')
            },
          })
          : null,
        state && tab === 'inbox'
          ? h(Inbox, { api, t, state, onError: setError, onChanged: refresh })
          : null,
        state && tab === 'accounts'
          ? h('div', { className: 'dm-stack' },
            h(AssistantSettings, { api, t, state, onChanged: refresh }),
            h(Card, {
              title: t('accountsList'),
              actions: h(Button, {
                kind: addingAccount ? 'default' : 'primary',
                onClick: () => { setAddingAccount(open => !open); setEditing(null) },
              }, addingAccount ? t('cancel') : t('addAccount')),
            },
              h(AccountList, {
                api, t, state, refresh,
                onEdit: (account) => { setEditing(account); setAddingAccount(false) },
                setError,
              })),
            h(BlockedList, { api, t, state, onChanged: refresh, setError }),
            (addingAccount || editing)
              ? h('div', { ref: accountFormRef },
                h(Card, { title: editing ? `编辑 ${editing.email}` : t('addAccount') },
                  h(AccountForm, {
                    api, t, state,
                    initial: editing
                      ? {
                        ...editing,
                        ownerEmail: (state?.assistants ?? []).find(a => a.accountId === editing.id)?.trustedSenders?.[0] ?? '',
                      }
                      : null,
                    onSaved: async () => { setAddingAccount(false); setEditing(null); await refresh() },
                    onCancel: () => { setAddingAccount(false); setEditing(null) },
                  })))
              : null)
          : null)
    }

    function DotmailPanelIcon({ size }) {
      const s = size || 18
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('rect', { x: 2.5, y: 5, width: 19, height: 14, rx: 3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'm3.5 7.5 8.5 6 8.5-6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('circle', { cx: 18.5, cy: 8.5, r: 2.2, fill: 'var(--dsw-alias-brand-primary, #2477e0)' }))
    }

    /**
     * The red dot at the end of the sidebar row (and on the icon when the
     * sidebar is collapsed into the rail). It is decoration, not a control:
     * the row itself is a button, so anything interactive in here would nest
     * one button inside another, and anything textual would become part of
     * that button's accessible name. Hence `aria-hidden` on the dot and a
     * title on the wrapper only.
     *
     * It polls a tiny endpoint instead of the full state snapshot: this
     * component mounts for every DSH session, and pulling accounts, campaigns
     * and recent mail on a timer to draw one dot is not worth the cost.
     */
    function DotmailPanelDot(props) {
      const api = props.dotmail?.api
      const t = props.dotmail?.t ?? (key => zh[key] ?? key)
      const [count, setCount] = useState(props.dotmail?.initialUnread ?? 0)
      useEffect(() => {
        if (!api?.unread) return undefined
        unreadWatchers.add(setCount)
        let stopped = false
        let timer = null
        const poll = async () => {
          // A visibility change can call poll() while a timer is already
          // pending; without this the two chains would each keep scheduling,
          // and the interval would quietly double every time the window is
          // brought back to the front.
          if (timer) { clearTimeout(timer); timer = null }
          try {
            const result = await api.unread()
            if (!stopped) {
              const value = Number(result?.count) || 0
              setCount(value)
              announceUnread(value)
            }
          } catch { /* a dot is not worth an error banner */ }
          // A hidden window does not need a dot: skip the next tick and let the
          // visibility handler restart the chain when the user comes back.
          if (!stopped && document.visibilityState === 'visible') timer = setTimeout(poll, 60_000)
        }
        poll()
        // Mail can arrive while the window is in the background; check again on
        // return instead of waiting out the whole interval.
        const onVisible = () => { if (document.visibilityState === 'visible') poll() }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          stopped = true
          unreadWatchers.delete(setCount)
          if (timer) clearTimeout(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [api])
      if (!count) return null
      // DSH passes `wide` and owns the placement: inline at the end of an
      // expanded row, absolutely over the icon's top-right corner in the rail.
      // The rail is 18px of icon, so a number would either be clipped or push
      // the icon; there the dot stays a bare point.
      const wide = props.wide !== false
      return h('span', {
        className: `dm-dot${wide ? '' : ' dm-dot-rail'}`,
        title: t('unreadDot'),
        'aria-hidden': 'true',
      }, h('span', { className: 'dm-dot-mark' }, wide ? (count > 99 ? '99+' : String(count)) : ''))
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dotmail: dictionaries')
      const t = ctx.locale.bind(NS)
      const api = apiFactory(t)
      const inject = () => ({ dotmail: { api, t } })
      ctx.effect(() => () => {}, 'dotmail: lifecycle')
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject }, DotmailPage))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => t('panel'), locale: NS,
      }, DotmailPanelIcon))
      // The same slot id as the icon: DSH renders it at the end of the row when
      // the sidebar is wide, and over the icon's top-right corner in the rail.
      // One registration covers both, so the dot needs no separate badge slot.
      ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
        name: 'sidebar.panellist.trailing', id: PANEL_ID, order: 20, locale: NS, inject,
      }, DotmailPanelDot))
    }

    const inject = ['slots', 'locale']
    const module = { exports: {} }
    module.exports.NS = NS
    // Locale tables, for tests that check the words a person actually reads.
    module.exports.zh = zh
    module.exports.en = en
    module.exports.PANEL_ID = PANEL_ID
    module.exports.apply = apply
    module.exports.inject = inject
    module.exports.DotmailPage = DotmailPage
    module.exports.ApprovalBlock = ApprovalBlock
    module.exports.Compose = Compose
    module.exports.parseRecipients = parseRecipients
    module.exports.AccountForm = AccountForm
    module.exports.AccountList = AccountList
    module.exports.BlockedList = BlockedList
    module.exports.AssistantSettings = AssistantSettings
    module.exports.RulesCard = RulesCard
    module.exports.Inbox = Inbox
    module.exports.RecentEmails = RecentEmails
    module.exports.apiFactory = apiFactory
    module.exports.CampaignPanel = CampaignPanel
    module.exports.DotmailPanelDot = DotmailPanelDot
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'client.css': {
        text: () => `
.dm-page{box-sizing:border-box;height:100%;overflow:auto;padding:28px clamp(20px,4vw,44px) 64px;background-color:var(--dsw-alias-bg-base);background-image:linear-gradient(var(--dsw-alias-bg-base),var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);font:14px/1.55 ui-sans-serif,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.dm-dot{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;pointer-events:none}
.dm-dot-mark{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:16px;height:16px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-state-error-primary,#e5484d);color:var(--dsw-alias-label-primary-foreground,#fff);font:600 10px/16px ui-sans-serif,-apple-system,"PingFang SC",sans-serif;font-variant-numeric:tabular-nums}
/* Collapsed into the rail there is no room for digits: keep a bare dot. */
.dm-dot-rail .dm-dot-mark{min-width:8px;width:8px;height:8px;padding:0}
.dm-page>*{max-width:980px;margin-inline:auto}
.dm-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:18px}
.dm-h1{font-size:22px;line-height:1.3;margin:0 0 4px;font-weight:650;letter-spacing:.2px}
.dm-h2{font-size:18px;margin:0 2px 2px;font-weight:600}
.dm-sub{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px}
.dm-muted{color:var(--dsw-alias-label-tertiary);font-size:13px}
.dm-help{color:var(--dsw-alias-label-caption);font-size:12px;margin:4px 0;line-height:1.5}
.dm-warn{color:var(--dsw-alias-state-warning-primary,#b7791f)}
.dm-tabs{display:flex;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1);margin-bottom:20px;flex-wrap:wrap}
.dm-tab{appearance:none;background:transparent;border:0;border-bottom:2px solid transparent;color:var(--dsw-alias-label-secondary);padding:9px 12px;font:inherit;font-size:13.5px;cursor:pointer;border-radius:8px 8px 0 0}
.dm-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dm-tab.is-active{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600}
.dm-page,.dm-page *,.dm-page *::before,.dm-page *::after{box-sizing:border-box}
.dm-stack{display:flex;flex-direction:column;gap:16px;min-width:0}
.dm-card{background-color:var(--dsw-alias-bg-layer-1);background-image:linear-gradient(var(--dsw-alias-bg-layer-1),var(--dsw-alias-bg-layer-1)),linear-gradient(var(--dsw-alias-bg-layer-1),var(--dsw-alias-bg-layer-1));backdrop-filter:blur(16px) saturate(1.05);border:1px solid var(--dsw-alias-border-l1);border-radius:14px;padding:18px}
.dm-card-focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent)}
.dm-card-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px}
.dm-card-head h3{font-size:14px;margin:0;font-weight:650}
.dm-card-actions{display:flex;gap:8px}
.dm-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}
.dm-stat{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:14px 16px}
.dm-stat-value{font-size:24px;font-weight:650;line-height:1.2}
.dm-stat-label{color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:2px}
.dm-btn{appearance:none;font:inherit;font-size:13px;border-radius:9px;padding:7px 14px;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dm-btn:disabled{opacity:.45;cursor:not-allowed}
.dm-btn-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}
.dm-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary))}
.dm-btn-danger{background:var(--dsw-alias-state-error-primary,#c0392b);border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}
.dm-btn-ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.dm-btn-danger-quiet{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c0392b) 40%,transparent);color:var(--dsw-alias-state-error-primary,#c0392b);background:transparent}
.dm-btn-danger-quiet:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c0392b) 10%,transparent)}
.dm-account-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.dm-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px}
.dm-between{justify-content:space-between}
.dm-field{display:flex;flex-direction:column;gap:5px;margin:10px 0;min-width:0}
.dm-label{font-size:12.5px;font-weight:550;color:var(--dsw-alias-label-secondary)}
.dm-page input:not([type=checkbox]):not([type=radio]),.dm-page select,.dm-page textarea{box-sizing:border-box;width:100%;font:inherit;font-size:13.5px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:9px;padding:8px 10px}
.dm-page textarea{resize:vertical;line-height:1.55;font-family:inherit}
.dm-page input[type=checkbox],.dm-page input[type=radio]{accent-color:var(--dsw-alias-brand-primary);margin:0 6px 0 0}
.dm-page input:focus-visible,.dm-page select:focus-visible,.dm-page textarea:focus-visible,.dm-btn:focus-visible,.dm-tab:focus-visible,.dm-list-row:focus-visible,.dm-list-open:focus-visible,.dm-table-action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:6px}
.dm-grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}
.dm-grid3{display:grid;grid-template-columns:2fr 1fr 1fr;gap:0 14px}
@media (max-width:700px){.dm-grid2,.dm-grid3{grid-template-columns:1fr}}
.dm-inline{display:inline-flex;align-items:center;gap:2px;margin-right:14px;font-size:13px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dm-subhead{font-size:13px;margin:20px 0 4px;font-weight:650;color:var(--dsw-alias-label-primary)}
.dm-note{border-radius:10px;padding:10px 12px;font-size:13px;margin:12px 0;display:flex;justify-content:space-between;gap:10px;align-items:flex-start}
.dm-note-bad{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c0392b) 12%,transparent);color:var(--dsw-alias-state-error-primary,#c0392b)}
.dm-note-warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b7791f) 13%,transparent);color:var(--dsw-alias-state-warn-primary,#8a5a12)}
.dm-note-good{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2f855a) 13%,transparent);color:var(--dsw-alias-state-success-primary,#276749)}
.dm-note-x{background:transparent;border:0;font-size:16px;line-height:1;cursor:pointer;color:inherit}
.dm-empty{color:var(--dsw-alias-label-secondary);padding:22px;text-align:center;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px}
.dm-list{display:flex;flex-direction:column;gap:6px}
.dm-list-row{appearance:none;font:inherit;text-align:left;display:flex;justify-content:space-between;gap:12px;align-items:center;padding:11px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background-color:var(--dsw-alias-bg-layer-2);background-image:linear-gradient(var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-layer-2));color:inherit;cursor:default;width:100%}
.dm-list-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dm-list-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.dm-list-open{appearance:none;background:none;border:none;padding:0;text-align:left;color:inherit;font:inherit;cursor:pointer}
.dm-list-open:hover strong{text-decoration:underline;text-underline-offset:2px}
.dm-list-main strong{font-weight:600;font-size:13.5px}
.dm-badges{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.dm-badge{display:inline-flex;align-items:center;border-radius:999px;padding:2px 9px;font-size:11.5px;font-weight:550;line-height:1.6;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dm-badge-good{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#2f855a) 15%,transparent);color:var(--dsw-alias-state-success-primary,#276749)}
.dm-badge-warn{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b7791f) 16%,transparent);color:var(--dsw-alias-state-warn-primary,#8a5a12)}
.dm-badge-bad{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c0392b) 14%,transparent);color:var(--dsw-alias-state-error-primary,#c0392b)}
.dm-badge-info{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}
.dm-drafts{display:flex;flex-direction:column;gap:12px;margin:14px 0}
.dm-draft{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:12px 14px;background:var(--dsw-alias-bg-layer-2)}
.dm-draft-head{display:flex;gap:8px;align-items:center;margin-bottom:6px}
.dm-draft-subject{font-weight:600;font-size:13.5px;margin-bottom:6px}
.dm-draft-body{white-space:pre-wrap;word-break:break-word;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:10px;margin:0;max-height:280px;overflow:auto}
.dm-check{display:flex;gap:8px;align-items:flex-start;margin:14px 0;font-size:13px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.dm-table{display:flex;flex-direction:column;gap:2px;font-size:13px}
.dm-tr{display:grid;grid-template-columns:1.4fr 2fr .8fr .5fr;gap:10px;padding:7px 8px;border-radius:8px;align-items:center}
.dm-tr-message{grid-template-columns:1.35fr 1.8fr .85fr .45fr auto}
.dm-tr-group{display:flex;flex-direction:column;gap:2px;min-width:0}
.dm-tr-group:nth-child(even) .dm-tr{background:var(--dsw-alias-bg-layer-2)}
.dm-tr:nth-child(even){background:var(--dsw-alias-bg-layer-2)}
.dm-table-action{appearance:none;background:none;border:none;padding:2px 0;margin:0;font:inherit;font-size:12.5px;color:var(--dsw-alias-brand-primary);cursor:pointer;white-space:nowrap}
.dm-table-action:hover{text-decoration:underline;text-underline-offset:2px}
.dm-th{color:var(--dsw-alias-label-caption);font-size:11.5px;text-transform:uppercase;letter-spacing:.4px}
.dm-ellipsis{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dm-accounts{display:flex;flex-direction:column;gap:8px}
.dm-account{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;flex-wrap:wrap}
.dm-account-main{display:flex;flex-direction:column;gap:3px;min-width:0}
.dm-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.dm-chip{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:3px 10px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dm-owners{display:flex;flex-wrap:wrap;gap:6px;padding:8px 0}
.dm-checks{display:flex;flex-direction:column;gap:6px;margin:10px 0}
.dm-check{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.dm-check strong{font-size:13px}
.dm-chip-btn{cursor:pointer;font:inherit;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dm-chip-btn:hover{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l2)}
.dm-chip-btn.is-read{opacity:.75}
.dm-attachment-reads{display:flex;flex-direction:column;gap:8px;margin:8px 0}
.dm-handoff{align-self:flex-start;margin:2px 0 4px;font-weight:600}
.dm-handoff.is-cc{background:rgba(64,128,255,.12);border-color:rgba(64,128,255,.35);color:var(--dsw-alias-label-primary)}
.dm-handoff.is-material{background:rgba(240,160,40,.14);border-color:rgba(240,160,40,.38);color:var(--dsw-alias-label-primary)}
.dm-handoff-note{display:flex;flex-direction:column;gap:4px;margin:10px 0 12px;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);font-size:13px;line-height:1.5}
.dm-handoff-note strong{font-size:13px}
.dm-presets{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:4px 0 2px}
.dm-presets-label{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin-right:2px}
.dm-preset{font:inherit;font-size:13px;padding:6px 14px;border-radius:999px;cursor:pointer;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dm-preset:hover{border-color:var(--dsw-alias-border-l2)}
.dm-preset.is-active{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);border-color:var(--dsw-alias-label-primary)}
.dm-advanced{margin:18px 0 4px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:2px 14px 12px;background:var(--dsw-alias-bg-layer-2)}
.dm-advanced>summary{cursor:pointer;padding:11px 0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);list-style:none}
.dm-advanced>summary::-webkit-details-marker{display:none}
.dm-advanced>summary::before{content:'▸ ';color:var(--dsw-alias-label-caption)}
.dm-advanced[open]>summary::before{content:'▾ '}
.dm-page .dm-mail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dm-page .dm-mail-title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dm-page .dm-mail{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:14px;padding:2px 18px 16px;max-width:980px;margin-inline:auto}
.dm-page .dm-env{display:flex;flex-direction:column}
.dm-page .dm-env-row{display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--dsw-alias-border-l1);padding:11px 0;margin:0}
.dm-page .dm-env-top{align-items:flex-start}
.dm-page .dm-env-label{width:56px;flex:none;font-size:12.5px;color:var(--dsw-alias-label-secondary)}
.dm-page .dm-env .dm-env-input{border:none;background:transparent;box-shadow:none;padding:2px 0;flex:1;min-width:0;font-size:14px;outline:none;border-radius:0;width:auto}
.dm-page .dm-env textarea.dm-env-to{min-height:24px;max-height:120px;font-size:13.5px;line-height:1.6;resize:vertical}
.dm-page .dm-to-summary{padding:10px 0 2px;display:flex;flex-direction:column;gap:6px}
.dm-page .dm-toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px 0 6px}
.dm-page .dm-body{border:none;background:transparent;box-shadow:none;padding:6px 0;min-height:210px;resize:vertical;font-size:14px;line-height:1.75;border-radius:0}
.dm-page .dm-body:focus-visible{outline:none}
.dm-page .dm-attach-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-top:1px solid var(--dsw-alias-border-l1);padding:12px 0 2px}
.dm-page .dm-attach-add{cursor:pointer;font-size:12.5px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:5px 12px;background:var(--dsw-alias-bg-layer-2)}
.dm-page .dm-attach-add:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.dm-page .dm-chip-file{display:inline-flex;align-items:center;gap:6px}
.dm-page .dm-chip-x{border:none;background:none;cursor:pointer;font-size:15px;line-height:1;color:var(--dsw-alias-label-caption);padding:0 0 1px}
.dm-page .dm-chip-x:hover{color:var(--dsw-alias-label-primary)}
.dm-page .dm-preview-wrap{margin:8px 0 0;border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px}
.dm-page .dm-preview-wrap>summary{cursor:pointer;font-size:12.5px;color:var(--dsw-alias-label-secondary);list-style:none}
.dm-page .dm-preview-wrap>summary::before{content:'▸ '}
.dm-page .dm-preview-wrap[open]>summary::before{content:'▾ '}
.dm-page .dm-preview-wrap .dm-preview{margin-top:10px}
.dm-page .dm-compose-foot{display:flex;flex-direction:column;gap:12px;border-top:1px solid var(--dsw-alias-border-l1);margin-top:18px;padding-top:16px}
.dm-page .dm-row-end{justify-content:flex-end}
.dm-page .dm-message-detail{display:flex;flex-direction:column;gap:10px;margin:4px 0 14px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2);min-width:0}
.dm-page .dm-detail-meta{margin:0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:5px 12px;font-size:12.5px}
.dm-page .dm-detail-meta>div{display:contents}
.dm-page .dm-detail-meta dt{color:var(--dsw-alias-label-caption)}
.dm-page .dm-detail-meta dd{margin:0;color:var(--dsw-alias-label-primary);white-space:pre-wrap;overflow-wrap:anywhere}
.dm-page .dm-message-detail .dm-inbox-body{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);max-height:360px}
.dm-page .dm-campaign-message-detail{margin:2px 0 10px}
.dm-page .dm-campaign-message-detail .dm-chips{margin:0}
.dm-page .dm-inbox{display:grid;grid-template-columns:290px minmax(0,1fr);gap:0;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;overflow:hidden;min-height:520px;background:var(--dsw-alias-bg-layer-1)}
.dm-page .dm-inbox-list{border-right:1px solid var(--dsw-alias-border-l1);display:flex;flex-direction:column;min-width:0}
.dm-page .dm-inbox-head{display:flex;justify-content:space-between;align-items:center;padding:12px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:13px}
.dm-page .dm-inbox-reassess{padding:8px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}.dm-page .dm-inbox-reassess .dm-btn{width:100%}.dm-page .dm-inbox-reassess .dm-help{margin:4px 0 0}
.dm-page .dm-inbox-empty{padding:20px 14px}
.dm-page .dm-inbox-list{overflow:auto;max-height:640px}
.dm-page .dm-inbox-row{display:block;width:100%;text-align:left;border:none;background:transparent;border-bottom:1px solid var(--dsw-alias-border-l1);padding:10px 14px;cursor:pointer;font:inherit}
.dm-page .dm-inbox-row:hover{background:var(--dsw-alias-bg-layer-2)}
.dm-page .dm-inbox-row.is-on{background:var(--dsw-alias-bg-layer-2);box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary)}
.dm-page .dm-inbox-row-top{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;align-items:baseline}
.dm-page .dm-inbox-row-top strong{font-size:13px;color:var(--dsw-alias-label-primary)}
.dm-page .dm-inbox-subject{font-size:12.5px;color:var(--dsw-alias-label-primary);margin-top:2px}
.dm-page .dm-inbox-preview{font-size:12px;color:var(--dsw-alias-label-caption);margin-top:2px}
.dm-page .dm-inbox-status{display:inline-block;margin-top:5px;font-size:11px;padding:1px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dm-page .dm-inbox-status.is-replied{color:var(--dsw-alias-brand-primary)}
.dm-page .dm-inbox-read{min-width:0;display:flex;flex-direction:column}
.dm-page .dm-inbox-placeholder{display:flex;align-items:center;justify-content:center;height:100%;min-height:320px;color:var(--dsw-alias-label-caption);font-size:13px}
.dm-page .dm-inbox-doc{padding:16px 18px;display:flex;flex-direction:column;gap:10px;min-width:0}
.dm-page .dm-inbox-doc-head h3{margin:0 0 4px;font-size:16px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dm-page .dm-inbox-body{margin:0;white-space:pre-wrap;font:13.5px/1.75 ui-sans-serif,-apple-system,"PingFang SC",sans-serif;color:var(--dsw-alias-label-primary);max-height:320px;overflow:auto;background:var(--dsw-alias-bg-layer-2);border-radius:10px;padding:12px}
.dm-page .dm-inbox-reply{border-top:1px solid var(--dsw-alias-border-l1);padding-top:12px;display:flex;flex-direction:column;gap:8px}
.dm-page .dm-mode-pick{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:10px 0}
@media (max-width:760px){.dm-page .dm-mode-pick{grid-template-columns:1fr}.dm-page .dm-inbox{grid-template-columns:1fr}}
.dm-page .dm-mode-card{display:flex;flex-direction:column;gap:3px;text-align:left;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:transparent;cursor:pointer;font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dm-page .dm-mode-card strong{font-size:13px;color:var(--dsw-alias-label-primary)}
.dm-page .dm-mode-card.is-on{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
.dm-page .dm-rules{display:flex;flex-direction:column;gap:8px;margin:8px 0}
.dm-page .dm-rule{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px}
.dm-page .dm-rule-main{display:flex;flex-direction:column;gap:3px;min-width:0;font-size:12.5px}
.dm-page .dm-rule-body{color:var(--dsw-alias-label-caption);white-space:pre-wrap;max-height:60px;overflow:hidden}
.dm-page .dm-rule-form{border-top:1px dashed var(--dsw-alias-border-l1);margin-top:12px;padding-top:8px}
.dm-page .dm-to-bulk{border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;border-radius:7px;padding:4px 10px;cursor:pointer;white-space:nowrap}
.dm-page .dm-to-bulk:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.dm-page .dm-file-import{cursor:pointer;font-size:12.5px;color:var(--dsw-alias-label-secondary);text-decoration:underline;text-underline-offset:2px;padding:0 6px}
.dm-page .dm-file-import:hover{color:var(--dsw-alias-label-primary)}
.dm-page .dm-mode-help{font-size:12px;color:var(--dsw-alias-label-caption)}
.dm-page .dm-compose-foot .dm-advanced{border:none;background:transparent;padding:0;margin:4px 0 0}
.dm-page .dm-compose-foot .dm-advanced>summary{font-size:12.5px;color:var(--dsw-alias-label-secondary);padding:4px 0}
.dm-page .dm-to-box{flex:1;min-width:0;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:2px 0}
.dm-page .dm-to-chip{display:inline-flex;align-items:center;gap:5px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:3px 6px 3px 10px;font-size:12.5px;color:var(--dsw-alias-label-primary);max-width:100%}
.dm-page .dm-to-chip .dm-chip-x{font-size:14px;padding:0 2px}
.dm-page .dm-env .dm-to-input{border:none;background:transparent;box-shadow:none;padding:2px 0;flex:1;min-width:180px;font-size:13.5px;outline:none;border-radius:0;width:auto}
.dm-page .dm-to-add{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;border-radius:7px;padding:4px 10px;cursor:pointer;white-space:nowrap}
.dm-page .dm-to-add:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}
.dm-page .dm-to-add:disabled{opacity:.45;cursor:default}
.dm-page .dm-to-tools{display:flex;gap:12px;align-items:center;font-size:12px;padding:8px 0 2px}
.dm-page .dm-bulk{margin:6px 0 4px}
.dm-page .dm-env .dm-bulk-text{font-size:13px;line-height:1.6;border-radius:10px}
.dm-page .dm-body-foot{display:flex;justify-content:flex-start;padding:0 0 4px}
.dm-page .dm-vars{display:flex;align-items:center;gap:4px;font-size:12px;flex-wrap:wrap}
.dm-page .dm-varlink{font:inherit;font-size:12px;background:none;border:none;padding:0;cursor:pointer;color:var(--dsw-alias-label-secondary);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px}
.dm-page .dm-varlink:hover{color:var(--dsw-alias-label-primary)}
.dm-page .dm-vars-sep{color:var(--dsw-alias-label-caption)}
.dm-page .dm-to-wrap{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.dm-page .dm-to-box{display:flex;flex-wrap:wrap;gap:6px;align-items:center;border:none;background:transparent;padding:0;min-height:30px}
.dm-page .dm-to-box:focus-within{border:none}
.dm-page .dm-to-add{border:none;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font:inherit;font-size:12px;border-radius:6px;padding:4px 10px;cursor:pointer}
.dm-page .dm-to-meta{display:flex;gap:10px;align-items:center;font-size:12px;padding:0 2px}
.dm-page .dm-env input.dm-env-input,.dm-page .dm-env select.dm-env-input{background:transparent;border:none;box-shadow:none;border-radius:0;padding:2px 0;font-size:13.5px}
.dm-page .dm-env input.dm-env-input:focus-visible,.dm-page .dm-env select.dm-env-input:focus-visible{outline:none;box-shadow:none}
.dm-page .dm-to-box input.dm-to-input{background:transparent;border:none;box-shadow:none;border-radius:0;padding:2px 0;font-size:13.5px;min-width:160px;flex:1}
.dm-page .dm-to-box input.dm-to-input:focus-visible{outline:none;box-shadow:none}
.dm-page .dm-to-plus{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:15px;line-height:1;cursor:pointer;padding:2px 4px;border-radius:6px}
.dm-page .dm-to-plus:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.dm-page .dm-editor{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;margin-top:12px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.dm-page .dm-editor-bar{display:flex;align-items:center;gap:2px;padding:5px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);flex-wrap:wrap}
.dm-page .dm-editor-bar .dm-muted{font-size:12px;margin-right:4px}
.dm-page .dm-tool{font:inherit;font-size:12px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);padding:4px 8px;border-radius:6px;cursor:pointer;white-space:nowrap}
.dm-page .dm-tool:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.dm-page .dm-tool:disabled{opacity:.4;cursor:default}
.dm-page .dm-tool-file{cursor:pointer}
.dm-page .dm-bar-spacer{flex:1;min-width:8px}
.dm-page .dm-editor .dm-editor-body{border:none;background:transparent;box-shadow:none;border-radius:0;min-height:280px;padding:14px 16px;font-size:14px;line-height:1.8;resize:vertical;outline:none;width:100%}
.dm-page .dm-editor .dm-editor-body:focus-visible{outline:none}
.dm-page .dm-chips-attach{margin-top:10px}
.dm-var-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:-4px 0 12px}
.dm-var-label{font-size:12px;color:var(--dsw-alias-label-caption);margin-right:2px}
.dm-var{font:inherit;font-size:12px;padding:3px 10px;border-radius:999px;cursor:pointer;border:1px dashed var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary)}
.dm-var:hover{border-style:solid;color:var(--dsw-alias-label-primary)}
.dm-page .dm-vars-used{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 2px 0;font-size:12px;color:var(--dsw-alias-label-caption)}
.dm-page .dm-vars-used .dm-var-chip{border:1px dashed var(--dsw-alias-border-l2);border-radius:999px;padding:2px 9px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.dm-preview{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-2);padding:12px 14px;margin-top:6px}
.dm-preview-head{font-size:12.5px;font-weight:600;margin-bottom:8px}
.dm-preview-row{display:flex;gap:8px;align-items:baseline;font-size:13px;margin-bottom:6px}
.dm-preview-body{margin:0;white-space:pre-wrap;font:13px/1.6 ui-sans-serif,-apple-system,"PingFang SC",sans-serif;color:var(--dsw-alias-label-primary);max-height:220px;overflow:auto}
.dm-attach-list{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.dm-attach{display:flex;gap:10px;align-items:center;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:13px}
.dm-attach .dm-ellipsis{flex:1;min-width:0}
.dm-attach-block{margin-top:10px}
.dm-link{font:inherit;font-size:12px;background:none;border:none;cursor:pointer;color:var(--dsw-alias-label-secondary);text-decoration:underline}
.dm-file{cursor:pointer;display:inline-flex;align-items:center}
`,
      },
    },
  }),
})
