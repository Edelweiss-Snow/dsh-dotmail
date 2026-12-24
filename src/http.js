import { assertPassword, normalizeUiAccount } from './accounts.js'
import { DotmailError, fail, oneLine } from './util.js'

const API_PREFIX = '/api/dotmail'
const BODY_LIMIT = 512 * 1024
// One attachment payload arrives base64-encoded, so allow for the 10 MB file
// limit plus encoding overhead. Everything else keeps the small default.
const UPLOAD_BODY_LIMIT = 16 * 1024 * 1024
// Large authorized lists arrive as one JSON batch. This is still far below
// the campaign message guard, and only campaign creation/batch-send routes
// receive the larger allowance.
const CAMPAIGN_BODY_LIMIT = 32 * 1024 * 1024
const CAMPAIGN_ROUTES = new Set(['campaigns/create', 'campaigns/batch-send'])
const MUTATING = new Set(['POST'])
const SAFE_METHODS = new Set(['GET', 'HEAD'])

function failForStatus(code, fallback) {
  if (['CAMPAIGN_NOT_FOUND', 'REPLY_NOT_FOUND', 'ACCOUNT_NOT_FOUND', 'NO_REPLY', 'TASK_NOT_FOUND', 'MESSAGE_NOT_FOUND'].includes(code)) return 404
  if (['ACCOUNT_IN_USE', 'ACCOUNT_ID_CONFLICT', 'ACCOUNT_MANAGED_BY_CONFIG', 'APPROVAL_STALE', 'STALE_STATE',
    'CAMPAIGN_CANCELLED', 'CAMPAIGN_LIMIT', 'SUPPRESSED', 'ACCOUNT_UNAVAILABLE'].includes(code)) return 409
  if (code === 'USER_REQUIRED') return 403
  if (code === 'UNTHREADABLE_REPLY' || code === 'INVALID_ATTACHMENT' || code === 'ATTACHMENT_LIMIT') return 400
  if (code === 'ATTACHMENT_TOO_LARGE') return 413
  if (code === 'ATTACHMENT_CHANGED' || code === 'ATTACHMENT_MISSING') return 409
  if (['DOTMAIL_UNAVAILABLE', 'CREDENTIAL_WRITE_FAILED', 'UI_ACCOUNTS_UNAVAILABLE', 'ATTACHMENTS_UNAVAILABLE'].includes(code)) return 503
  // STORE_UNREADABLE / STORE_WRITE_FAILED stay 500: the local state store is the
  // server's own problem, not something the caller can correct.
  return fallback
}

function json(res, status, payload) {
  if (res.headersSent || res.writableEnded) return
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Length', Buffer.byteLength(body))
  res.end(body)
}

function sendOk(res, data, status = 200) { json(res, status, { ok: true, data }) }
function sendError(res, status, code, message) { json(res, status, { ok: false, error: { code, message: oneLine(message).slice(0, 700) } }) }

/** Same-origin browser check. JSON content type makes simple cross-site form posts impossible, and explicit Origin still has to match this host. */
export function trustedRequest(req) {
  const host = req.headers?.host
  if (typeof host !== 'string' || !host || host.length > 300) return false
  const site = req.headers?.['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false
  const origin = req.headers?.origin
  if (origin === undefined) return true // non-browser local clients (still need DSH's live session); browsers send Origin on our JSON POST
  try {
    const u = new URL(origin)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.host === host && u.pathname === '/'
  } catch { return false }
}

async function readJson(req, limit = BODY_LIMIT) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] ?? '')) fail('UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json')
  const length = Number(req.headers?.['content-length'] ?? 0)
  if (Number.isFinite(length) && length > limit) fail('BODY_TOO_LARGE', 'Request body is too large')
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > limit) fail('BODY_TOO_LARGE', 'Request body is too large')
    chunks.push(chunk)
  }
  if (total === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) fail('INVALID_JSON', 'JSON body must be an object')
    return parsed
  } catch (e) {
    if (e?.code === 'INVALID_JSON') throw e
    fail('INVALID_JSON', 'Request body is not valid JSON')
  }
}

function accountView(info, definition, configuredIds) {
  const fromPanel = Boolean(definition)
  return {
    id: info.id,
    email: info.email ?? definition?.email ?? '',
    name: info.name ?? definition?.name ?? '',
    source: fromPanel ? 'panel' : 'config',
    ready: Boolean(info.ready),
    smtp: info.smtp ?? Boolean(definition?.smtp?.host),
    imap: info.imap ?? Boolean(definition?.imap?.host),
    // The row toggles this, so it has to come back: without it the panel always
    // believes the mailbox is running and can only ever pause it.
    paused: Boolean(info.paused),
    limits: info.limits ?? definition?.limits,
    ...(fromPanel ? { account: definition } : {}),
  }
}

/**
 * Build the authenticated HTTP API consumed only by this bundle's Trusted UI
 * bundle. Password fields are accepted only for the single account/save
 * call; no route returns a password or a credential reference.
 */
export function createDotmailHttpHandler({ engine, configuredAccountIds = [] }) {
  const configured = new Set(configuredAccountIds)
  const stale = (message = 'Session state changed since this screen was loaded. Refresh and try again.') => new DotmailError('STALE_STATE', message)

  return async function handleDotmail(req, res) {
    const method = String(req.method ?? 'GET').toUpperCase()
    let pathname
    try { pathname = new URL(req.url ?? '/', 'http://dotmail.invalid').pathname } catch { return sendError(res, 400, 'BAD_URL', 'Malformed request') }
    if (!pathname.startsWith(API_PREFIX)) return sendError(res, 404, 'NOT_FOUND', 'Not a Dotmail API path')
    const route = pathname.slice(API_PREFIX.length).replace(/^\/+|\/+$/g, '')
    if (!trustedRequest(req)) return sendError(res, 403, 'UNTRUSTED_REQUEST', 'Request origin is not this DSH host')
    if (method === 'OPTIONS') { res.setHeader('Allow', 'GET, HEAD, POST'); return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use same-origin JSON requests') }
    if (!SAFE_METHODS.has(method) && !MUTATING.has(method)) { res.setHeader('Allow', 'GET, HEAD, POST'); return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed') }
    try {
      if (method === 'GET' || method === 'HEAD') {
        // A tiny read for the sidebar dot: it renders outside the panel and
        // must not pull the whole state snapshot (accounts, campaigns, recent
        // mail) just to know whether to glow.
        if (route === 'unread') {
          if (typeof engine.unreadTasks !== 'function') return sendOk(res, { count: 0, byAccount: {} })
          return sendOk(res, engine.unreadTasks({}))
        }
        if (route !== 'state') return sendError(res, 404, 'NOT_FOUND', 'Unknown Dotmail API method')
        if (!engine.accountsInfo) return sendError(res, 503, 'DOTMAIL_UNAVAILABLE', 'Dotmail service is not ready')
        const [infos, campaigns, replies, doctor] = await Promise.all([
          engine.accountsInfo(), engine.listCampaigns(), engine.listReplyJobs({ limit: 50 }),
          typeof engine.doctor === 'function' ? engine.doctor() : Promise.resolve(null),
        ])
        const accounts = infos.map(info => ({
          ...accountView(info, engine.accountDefinition?.(info.id), configured),
          role: typeof engine.accountRole === 'function' ? engine.accountRole(info.id) : 'assistant',
        }))
        // accountsInfo returns infos in stable engine order. Metadata stays out
        // of the browser; only normalized non-secret definitions are included.
        const counts = {
          pendingDrafts: campaigns.reduce((sum, c) => sum + (c.pendingDrafts ?? 0), 0),
          awaitingSend: campaigns.reduce((sum, c) => sum + (c.counts?.approved ?? 0) + (c.counts?.retryable ?? 0), 0),
          accepted: campaigns.reduce((sum, c) => sum + (c.counts?.sent ?? 0), 0),
          newReplies: replies.filter(r => r.status === 'new').length,
          draftedReplies: replies.filter(r => r.status === 'drafted').length,
        }
        const rules = typeof engine.listRules === 'function' ? engine.listRules() : []
        const tasks = typeof engine.listTasks === 'function' ? engine.listTasks({ limit: 50 }) : []
        const settings = engine.settings ?? null
        const assistant = typeof engine.assistantStatus === 'function' ? engine.assistantStatus() : null
        const assistants = typeof engine.listAssistants === 'function' ? engine.listAssistants() : []
        // The first page is enough for the overview card; the panel asks for
        // its own pages through messages/list so search and paging share the
        // engine's rules instead of filtering a pre-truncated array.
        const recent = typeof engine.listMessages === 'function' ? engine.listMessages({ limit: 30 }) : null
        const messages = recent?.messages ?? []
        const inboxCheckedAt = engine.inboxCheckedAt?.() ?? null
        const blocked = typeof engine.listSuppressed === 'function' ? engine.listSuppressed() : []
        // People who wrote "stop" and are waiting for the owner's decision. Not
        // blocked: the panel shows them as a question, not as a done deal.
        const unsubscribeRequests = typeof engine.listUnsubscribeRequests === 'function' ? engine.listUnsubscribeRequests() : []
        const data = {
          accounts, campaigns, replies, counts, rules, tasks, messages, blocked, unsubscribeRequests, settings,
          assistants, assistant, inboxCheckedAt, doctor, serverNow: new Date().toISOString(),
          unread: typeof engine.unreadTasks === 'function' ? engine.unreadTasks({}) : { count: 0, byAccount: {} },
          messagesTotal: recent?.total ?? messages.length, messagesHasMore: Boolean(recent?.hasMore),
        }
        return sendOk(res, data)
      }
      const body = await readJson(req, route === 'attachments/upload' ? UPLOAD_BODY_LIMIT
        : CAMPAIGN_ROUTES.has(route) ? CAMPAIGN_BODY_LIMIT : BODY_LIMIT)
      if (route === 'unread/seen') {
        if (typeof engine.markTasksSeen !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Unread tracking is not available')
        if (body.accountId !== undefined && (typeof body.accountId !== 'string' || !body.accountId)) {
          fail('INVALID_INPUT', 'accountId must be a mailbox id')
        }
        return sendOk(res, await engine.markTasksSeen(body.accountId ? { accountId: body.accountId } : {}))
      }
      if (route === 'accounts/save') {
        const id = body.id === undefined || body.id === null || body.id === '' ? undefined : body.id
        if (id !== undefined && typeof id !== 'string') fail('BAD_ACCOUNT_CONFIG', 'Account id must be a string')
        const prev = id === undefined ? undefined : engine.accountDefinition?.(id.toLowerCase())
        if (id !== undefined && configured.has(id.toLowerCase())) fail('ACCOUNT_ID_CONFLICT', 'This account id belongs to a configured mailbox. Choose another id, or edit its plugin config.')
        let normalized
        if (prev) normalized = normalizeUiAccount({ ...prev, ...body, id: prev.id, passwordRef: prev.passwordRef, limits: { ...prev.limits, ...(body.limits ?? {}) } })
        else normalized = normalizeUiAccount({ ...body, id: id ?? `mail-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, passwordRef: undefined })
        const changesPassword = body.password !== undefined && body.password !== null && body.password !== ''
        assertPassword(body.password, !prev)
        if (typeof engine.saveUiAccount !== 'function') fail('UI_ACCOUNTS_UNAVAILABLE', 'UI account storage is not mounted')
        const saved = await engine.saveUiAccount(normalized, changesPassword ? body.password : undefined, changesPassword)
        return sendOk(res, { id: normalized.id, email: normalized.email, saved: saved?.saved ?? true })
      }
      if (route === 'accounts/test') {
        const accountId = body.accountId
        if (typeof accountId !== 'string' || !accountId) fail('INVALID_INPUT', 'accountId is required')
        const result = await engine.verifyAccount({ accountId, channel: body.channel })
        return sendOk(res, result)
      }
      if (route === 'accounts/delete') {
        if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId is required')
        if (configured.has(body.accountId)) fail('ACCOUNT_MANAGED_BY_CONFIG', 'A configured account can only be removed from plugin configuration, not from this panel.')
        const result = await engine.deleteUiAccount(body.accountId, true)
        return sendOk(res, result)
      }
      if (route === 'attachments/upload') {
        if (typeof engine.stageAttachment !== 'function') fail('ATTACHMENTS_UNAVAILABLE', 'Attachment storage is not mounted')
        const staged = await engine.stageAttachment({ filename: body.filename, contentBase64: body.contentBase64 })
        return sendOk(res, staged)
      }
      if (route === 'attachments/remove') {
        if (typeof body.uploadId !== 'string' || !body.uploadId) fail('INVALID_INPUT', 'uploadId is required')
        return sendOk(res, await engine.dropStagedAttachment({ uploadId: body.uploadId }))
      }
      if (route === 'accounts/role') {
        if (typeof engine.setAccountRole !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Mailbox roles are not available')
        if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId is required')
        if (body.role !== 'assistant' && body.role !== 'personal') fail('INVALID_INPUT', 'role must be assistant or personal')
        return sendOk(res, await engine.setAccountRole(body.accountId, body.role))
      }
      if (route === 'selftest') {
        if (typeof engine.sendSelfTest !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Self-test is not available')
        const accountId = body.accountId === undefined ? undefined : String(body.accountId)
        return sendOk(res, await engine.sendSelfTest({ accountId }))
      }
      if (route === 'accounts/pause') {
        if (typeof engine.setAccountPaused !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Mailbox pause is not available')
        if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId is required')
        if (typeof body.paused !== 'boolean') fail('INVALID_INPUT', 'paused must be true or false')
        return sendOk(res, await engine.setAccountPaused({ accountId: body.accountId, paused: body.paused }))
      }
      if (route === 'settings/save') {
        if (typeof engine.updateSettings !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Settings are not available')
        if (body.accountId !== undefined && typeof engine.updateAssistantSettings === 'function') {
          if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId must be a mailbox id')
          const patch = {}
          for (const key of ['name', 'selfIntro', 'replyMode', 'permissionMode', 'ccOwner', 'autoReplyDaily', 'disclosure', 'disclosureText', 'draftFirst', 'memory', 'trustedSenders']) {
            if (body[key] !== undefined) patch[key] = body[key]
          }
          return sendOk(res, await engine.updateAssistantSettings(body.accountId, patch))
        }
        const patch = {}
        for (const key of ['permissionMode', 'replyMode', 'ccOwner', 'assistantName', 'selfIntro', 'autoReplyDaily', 'draftFirst', 'trustedSenders']) {
          if (body[key] !== undefined) patch[key] = body[key]
        }
        return sendOk(res, await engine.updateSettings(patch))
      }
      if (route === 'rules/save') {
        if (typeof engine.saveRule !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Rules are not available')
        const input = {}
        for (const key of ['id', 'enabled', 'from', 'subjectContains', 'bodyContains', 'replySubject', 'replyBody', 'accountId']) {
          if (body[key] !== undefined) input[key] = body[key]
        }
        return sendOk(res, await engine.saveRule(input))
      }
      if (route === 'rules/delete') {
        if (typeof body.ruleId !== 'string' || !body.ruleId) fail('INVALID_INPUT', 'ruleId is required')
        return sendOk(res, await engine.deleteRule({ ruleId: body.ruleId }))
      }
      if (route === 'tasks/read') {
        if (typeof body.taskId !== 'string' || !body.taskId) fail('INVALID_INPUT', 'taskId is required')
        return sendOk(res, await engine.readTask({ taskId: body.taskId }))
      }
      if (route === 'tasks/status') {
        if (typeof body.taskId !== 'string' || typeof body.status !== 'string') fail('INVALID_INPUT', 'taskId and status are required')
        return sendOk(res, await engine.setTaskStatus({ taskId: body.taskId, status: body.status }))
      }
      if (route === 'tasks/reassess') {
        if (typeof engine.reassessTasks !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Reassessing stored mail is not available')
        if (body.accountId !== undefined && (typeof body.accountId !== 'string' || !body.accountId)) fail('INVALID_INPUT', 'accountId must be a mailbox id')
        if (body.taskIds !== undefined && (!Array.isArray(body.taskIds) || body.taskIds.some(id => typeof id !== 'string' || !id))) {
          fail('INVALID_INPUT', 'taskIds must be an array of task ids')
        }
        return sendOk(res, await engine.reassessTasks({
          ...(body.accountId === undefined ? {} : { accountId: body.accountId }),
          ...(body.taskIds === undefined ? {} : { taskIds: body.taskIds }),
        }))
      }
      if (route === 'messages/delete') {
        if (typeof engine.deleteMessage !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Recent messages are not available')
        if (typeof body.id !== 'string' || !body.id) fail('INVALID_INPUT', 'id is required')
        return sendOk(res, await engine.deleteMessage({ id: body.id }))
      }
      if (route === 'messages/list') {
        if (typeof engine.listMessages !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Recent messages are not available')
        if (body.query !== undefined && typeof body.query !== 'string') fail('INVALID_INPUT', 'query must be a string')
        if (body.accountId !== undefined && typeof body.accountId !== 'string') fail('INVALID_INPUT', 'accountId must be a string')
        if (body.direction !== undefined && !['in', 'out'].includes(body.direction)) fail('INVALID_INPUT', 'direction must be in or out')
        if (body.before !== undefined && (!Number.isFinite(body.before) || body.before <= 0)) fail('INVALID_INPUT', 'before must be a positive timestamp')
        if (body.beforeId !== undefined && (typeof body.beforeId !== 'string' || !body.beforeId)) fail('INVALID_INPUT', 'beforeId must be a non-empty record id')
        // Search and paging share the engine's own rules, so the panel and the
        // model can never see two different versions of the same log.
        return sendOk(res, engine.listMessages({
          ...(body.accountId ? { accountId: body.accountId } : {}),
          ...(body.query === undefined ? {} : { query: body.query }),
          ...(body.direction === undefined ? {} : { direction: body.direction }),
          ...(body.before === undefined ? {} : { before: body.before }),
          ...(body.beforeId === undefined ? {} : { beforeId: body.beforeId }),
          ...(body.limit === undefined ? {} : { limit: Number(body.limit) }),
        }))
      }
      if (route === 'messages/detail') {
        if (typeof engine.readMessage !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Message content is not available')
        if (typeof body.id !== 'string' || !body.id.trim()) fail('INVALID_INPUT', 'id is required')
        // Read-only: viewing an old row must not send, mark read or delete.
        return sendOk(res, await engine.readMessage({ id: body.id }))
      }
      if (route === 'tasks/draft') {
        if (typeof engine.setTaskDraftOnly !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Draft-only mode is not available')
        if (typeof body.taskId !== 'string' || !body.taskId) fail('INVALID_INPUT', 'taskId is required')
        return sendOk(res, await engine.setTaskDraftOnly({ taskId: body.taskId, draftOnly: body.draftOnly !== false }))
      }
      if (route === 'tasks/attachment') {
        if (typeof engine.readTaskAttachment !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Attachment reading is not available')
        if (typeof body.taskId !== 'string' || !body.taskId) fail('INVALID_INPUT', 'taskId is required')
        const index = body.index === undefined ? 0 : Number(body.index)
        if (!Number.isInteger(index) || index < 0) fail('INVALID_INPUT', 'index must be a non-negative integer')
        return sendOk(res, await engine.readTaskAttachment({ taskId: body.taskId, index }))
      }
      if (route === 'blocked/add') {
        if (typeof engine.suppressMany !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Blocking is not available')
        if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId is required')
        const emails = Array.isArray(body.emails) ? body.emails : body.email
        if (emails === undefined) fail('INVALID_INPUT', 'emails is required')
        return sendOk(res, await engine.suppressMany({
          accountId: body.accountId, emails, reason: typeof body.reason === 'string' ? body.reason : 'manual',
        }))
      }
      if (route === 'unsubscribe/dismiss') {
        if (typeof engine.dismissUnsubscribe !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Unsubscribe requests are not available')
        if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId is required')
        return sendOk(res, await engine.dismissUnsubscribe({ accountId: body.accountId, email: body.email }))
      }
      if (route === 'unsubscribe/release') {
        if (typeof engine.releaseHeld !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Releasing held letters is not available')
        if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId is required')
        if (typeof body.email !== 'string' || !body.email) fail('INVALID_INPUT', 'email is required')
        return sendOk(res, await engine.releaseHeld({ accountId: body.accountId, email: body.email }))
      }
      if (route === 'blocked/remove') {
        if (typeof engine.unsuppress !== 'function') fail('DOTMAIL_UNAVAILABLE', 'Blocking is not available')
        if (typeof body.accountId !== 'string' || !body.accountId) fail('INVALID_INPUT', 'accountId is required')
        return sendOk(res, await engine.unsuppress({ accountId: body.accountId, email: body.email }))
      }
      if (route === 'tasks/reply') {
        if (typeof body.taskId !== 'string' || typeof body.body !== 'string') fail('INVALID_INPUT', 'taskId and body are required')
        if (body.subject !== undefined && typeof body.subject !== 'string') fail('INVALID_INPUT', 'subject must be a string')
        return sendOk(res, await engine.replyToTask({ taskId: body.taskId, body: body.body, ...(body.subject === undefined ? {} : { subject: body.subject }) }))
      }
      if (route === 'campaigns/create') {
        if (!Array.isArray(body.recipients) || body.recipients.length === 0) fail('INVALID_INPUT', 'At least one recipient is required')
        // Only whitelisted fields reach the engine; UI metadata is ignored.
        const input = { accountId: body.accountId, name: body.name, subject: body.subject, body: body.body }
        if (body.policy !== undefined) input.policy = body.policy
        if (body.attachmentIds !== undefined) {
          if (!Array.isArray(body.attachmentIds) || body.attachmentIds.some(id => typeof id !== 'string' || !id)) {
            fail('INVALID_ATTACHMENT', 'attachmentIds must be an array of upload ids')
          }
          input.attachmentIds = body.attachmentIds
        }
        const campaign = await engine.createCampaign(input)
        try {
          const added = await engine.addRecipients({ campaignId: campaign.id, recipients: body.recipients })
          return sendOk(res, { campaignId: campaign.id, ...added })
        } catch (error) {
          // A failed recipient list (missing template variable etc.) must not
          // leave an orphan live campaign. The cancelled draft is kept for audit.
          try { await engine.cancelCampaign({ campaignId: campaign.id }) } catch { /* original validation error is the useful one */ }
          throw error
        }
      }
      if (route === 'campaigns/batch-send') {
        if (!Array.isArray(body.recipients) || body.recipients.length === 0) fail('INVALID_INPUT', 'At least one recipient is required')
        if (body.policy !== undefined && (typeof body.policy !== 'object' || body.policy === null || Array.isArray(body.policy))) {
          fail('INVALID_POLICY', 'policy must be an object')
        }
        // This route only exists for the human bulk-send button: the click is
        // the one approval for the whole list. approvalMode is forced here so
        // nothing calling it can accidentally create a per-message campaign
        // that is then silently approved as a batch.
        const input = {
          accountId: body.accountId, name: body.name, subject: body.subject, body: body.body,
          policy: { ...(body.policy ?? {}), approvalMode: 'batch' },
        }
        if (body.attachmentIds !== undefined) {
          if (!Array.isArray(body.attachmentIds) || body.attachmentIds.some(id => typeof id !== 'string' || !id)) {
            fail('INVALID_ATTACHMENT', 'attachmentIds must be an array of upload ids')
          }
          input.attachmentIds = body.attachmentIds
        }
        const campaign = await engine.createCampaign(input)
        let approved = false
        try {
          const added = await engine.addRecipients({ campaignId: campaign.id, recipients: body.recipients })
          if (added.added.length === 0) {
            // Everyone was skipped (for example all are suppressed). Do not
            // leave a live empty campaign or approve anything.
            await engine.cancelCampaign({ campaignId: campaign.id })
            return sendOk(res, { campaignId: campaign.id, added: [], skipped: added.skipped, cancelled: true, approved: 0, run: null })
          }
          const ticket = await engine.buildApprovalTicket({ campaignId: campaign.id })
          if (ticket.empty) fail('APPROVAL_STALE', ticket.reason || 'No drafts are waiting for approval.')
          const approval = await engine.recordApproval({
            campaignId: campaign.id, digest: ticket.digest, approved: true, approver: 'human-dotmail-ui-batch',
          })
          approved = true
          // Try to deliver the first due message now. Anything left continues
          // in the plugin's batch pump under the same pacing/quota rules. If
          // this immediate attempt throws, approval is already recorded and
          // the pump will retry, so report it without pretending nothing began.
          let run = null
          let runError
          try { run = await engine.run({ campaignId: campaign.id }) } catch (error) { runError = oneLine(error?.message ?? error).slice(0, 300) }
          return sendOk(res, {
            campaignId: campaign.id, added: added.added, skipped: added.skipped,
            approved: approval.approved, run, ...(runError ? { runError } : {}),
          })
        } catch (error) {
          if (!approved) {
            try { await engine.cancelCampaign({ campaignId: campaign.id }) } catch { /* keep the original error */ }
          }
          throw error
        }
      }
      if (route === 'campaigns/detail' || route === 'campaigns/ticket') {
        if (typeof body.campaignId !== 'string' || !body.campaignId) fail('INVALID_INPUT', 'campaignId is required')
        if (route === 'campaigns/ticket') return sendOk(res, await engine.buildApprovalTicket({ campaignId: body.campaignId }))
        const campaign = await engine.getCampaign({ campaignId: body.campaignId, includeMessages: true })
        const ticket = await engine.buildApprovalTicket({ campaignId: body.campaignId })
        const replies = await engine.listReplyJobs({ campaignId: body.campaignId, limit: 50 })
        return sendOk(res, { campaign, ticket, replies })
      }
      if (route === 'campaigns/approve') {
        if (typeof body.campaignId !== 'string' || typeof body.digest !== 'string' || typeof body.approved !== 'boolean') fail('INVALID_INPUT', 'campaignId, digest and approved(boolean) are required')
        const out = await engine.recordApproval({ campaignId: body.campaignId, digest: body.digest, approved: body.approved, approver: 'human-dotmail-ui' })
        return sendOk(res, out)
      }
      if (route === 'campaigns/run') {
        if (typeof body.campaignId !== 'string' || !body.campaignId) fail('INVALID_INPUT', 'campaignId is required')
        const out = await engine.run({ campaignId: body.campaignId })
        return sendOk(res, out)
      }
      if (route === 'campaigns/cancel') {
        if (typeof body.campaignId !== 'string' || !body.campaignId) fail('INVALID_INPUT', 'campaignId is required')
        return sendOk(res, await engine.cancelCampaign({ campaignId: body.campaignId }))
      }
      if (route === 'campaigns/suppress') {
        if (typeof body.accountId !== 'string' || typeof body.email !== 'string') fail('INVALID_INPUT', 'accountId and email are required')
        return sendOk(res, await engine.suppress({ accountId: body.accountId, email: body.email, reason: body.reason ?? 'manual-ui' }))
      }
      if (route === 'inbox/sync') {
        if (body.accountId !== undefined && typeof body.accountId !== 'string') fail('INVALID_INPUT', 'accountId must be a string')
        return sendOk(res, body.accountId ? await engine.syncInbox({ accountId: body.accountId }) : await engine.syncInbox({}))
      }
      if (route === 'replies/read') {
        if (typeof body.replyId !== 'string' || !body.replyId) fail('INVALID_INPUT', 'replyId is required')
        const maxChars = Number.isInteger(body.maxChars) ? body.maxChars : 20000
        return sendOk(res, await engine.readReply({ replyId: body.replyId, maxChars }))
      }
      if (route === 'replies/propose') {
        if (typeof body.campaignId !== 'string' || typeof body.recipient !== 'string' || typeof body.body !== 'string') fail('INVALID_INPUT', 'campaignId, recipient and body are required')
        if (body.subject !== undefined && typeof body.subject !== 'string') fail('INVALID_INPUT', 'subject must be a string')
        return sendOk(res, await engine.proposeReply({ campaignId: body.campaignId, recipient: body.recipient, body: body.body, ...(body.subject === undefined ? {} : { subject: body.subject }) }))
      }
      return sendError(res, 404, 'NOT_FOUND', 'Unknown Dotmail API method')
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'DOTMAIL_ERROR'
      const message = error instanceof DotmailError || error?.code ? error.message : 'Dotmail request failed'
      const status = failForStatus(code, ['INVALID_INPUT', 'BAD_ACCOUNT_CONFIG', 'INVALID_JSON', 'BODY_TOO_LARGE', 'INVALID_PASSWORD', 'PASSWORD_REQUIRED', 'UNSUPPORTED_MEDIA_TYPE', 'INVALID_RECIPIENT', 'MISSING_VARIABLE', 'INVALID_POLICY', 'EMPTY_RENDER', 'RENDER_TOO_LONG', 'INVALID_APPROVAL'].includes(code) ? 400 : 500)
      return sendError(res, status, code, message ?? 'Dotmail request failed')
    }
  }
}
