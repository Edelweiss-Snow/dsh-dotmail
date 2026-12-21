/**
 * Telling the chat that mail arrived.
 *
 * The panel is the mailbox, so this is a nudge, not the record: the message
 * carries no attachment, no body and no instruction to act. It is queued with
 * `followup` so it becomes its own ordinary turn instead of interrupting the
 * turn the user is in the middle of — waking a running agent with a newsletter
 * would derail the work they actually asked for.
 *
 * Every failure is swallowed into a log line. A notification is a convenience;
 * if the host has no agent service, or the model cannot be reached, the mail is
 * still in the panel and the inbox loop must keep running.
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'

const MAX_PENDING = 20

/** One line per letter, newest last, so a burst reads as a list and not a flood. */
function describe(entry) {
  const who = entry.fromName ? `${entry.fromName} <${entry.from}>` : entry.from
  const subject = String(entry.subject ?? '').trim() || '(no subject)'
  return `- ${who}: ${subject}`
}

/**
 * Build the message text. It says what arrived and what the assistant must NOT
 * do, because a chat turn waking up to "3 new letters" invites an unrequested
 * reply — and replying on its own is exactly what the approval rules forbid.
 */
export function notificationText(entries) {
  const lines = entries.map(describe)
  const plural = entries.length === 1 ? 'A new message arrived' : `${entries.length} new messages arrived`
  return [
    `${plural} in the dotmail inbox:`,
    ...lines,
    '',
    'Read them only if the user asks. Do not send, approve or reply on your own.',
  ].join('\n')
}

export function createChatNotifier({ getAgent, logger = console } = {}) {
  let pending = []

  const flush = () => {
    if (pending.length === 0) return
    const entries = pending
    pending = []
    let agent
    try {
      agent = getAgent?.()
    } catch (error) {
      logger.warn?.(`[dotmail] chat notify unavailable: ${String(error?.message ?? error).slice(0, 200)}`)
      return
    }
    // Without an agent there is no conversation to wake; the panel already
    // shows the mail, so dropping the nudge is the whole fallback.
    if (!agent || typeof agent.followup !== 'function') return
    try {
      const message = createUserMessage({
        content: [{ type: 'text', text: notificationText(entries) }],
        source: { kind: 'user' },
      })
      agent.followup(message)
    } catch (error) {
      logger.warn?.(`[dotmail] chat notify failed: ${String(error?.message ?? error).slice(0, 200)}`)
    }
  }

  return {
    /** Queue one arrived letter; delivery is coalesced to the next flush. */
    notify(entry) {
      if (!entry) return
      pending.push(entry)
      // A mailbox that suddenly receives hundreds of letters must not turn into
      // hundreds of chat turns: keep the newest and say how many were folded in.
      if (pending.length > MAX_PENDING) pending = pending.slice(-MAX_PENDING)
      flush()
    },
    flush,
    get pending() { return pending.length },
  }
}

/** Fold one `syncInbox` result into the notifications worth waking the chat for. */
export function notifiedFrom(result) {
  if (!result) return []
  return (result.tasks ?? []).map(task => ({
    from: task.from, fromName: task.fromName ?? '', subject: task.subject ?? '',
  }))
}
