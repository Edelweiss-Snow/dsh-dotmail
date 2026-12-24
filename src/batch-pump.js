/**
 * Keeps approved bulk-send campaigns moving at the pace their account allows.
 *
 * The web panel approves a whole batch on the human's one click; this timer
 * only calls the engine's batch pump. It never approves drafts and never
 * touches per-message campaigns. A tick that finds nothing due writes nothing.
 */
export function startBatchPump(engine, { everyMs = 2000, logger = message => console.warn(message) } = {}) {
  let stopped = false
  let timer = null
  const schedule = () => {
    if (stopped) return
    timer = setTimeout(tick, everyMs)
    if (typeof timer.unref === 'function') timer.unref()
  }
  const tick = async () => {
    timer = null
    if (stopped) return
    try {
      await engine.pumpBatchDeliveries()
    } catch (error) {
      logger(`[dotmail] batch send tick failed: ${String(error?.message ?? error).slice(0, 300)}`)
    }
    schedule()
  }
  schedule()
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
  }
}
