const { logger } = require('./logger')


const RETRY_DELAYS_MS = [5000, 15000, 45000, 120000, 300000]
const ATTEMPT_TIMEOUT_MS = 15000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))


async function telegramNotifyMessage(token, chatId, message, context = {}) {
  // Telegram is intentionally not configured locally — skip quietly instead of calling /botundefined.
  if (!token || !chatId) {
    logger.debug({ ...context }, 'telegram_skipped_not_configured')
    return false
  }

  const url = `https://api.telegram.org/bot${token}/sendMessage?chat_id=${chatId}&text=${encodeURIComponent(message)}`
  const maxAttempts = RETRY_DELAYS_MS.length + 1

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = Date.now()
    let retryable = true
    let waitMs = RETRY_DELAYS_MS[attempt - 1]

    try {
      const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS) })
      const durationMs = Date.now() - startedAt

      if (res.ok) {
        logger.info({ ...context, durationMs, attempt }, 'telegram_sent')
        return true
      }

      // Telegram error bodies look like { ok: false, error_code, description, parameters }
      const body = await res.json().catch(() => null)
      logger.warn(
        {
          ...context,
          durationMs,
          attempt,
          httpStatus: res.status,
          errorCode: body?.error_code,
          description: body?.description,
          retryAfter: body?.parameters?.retry_after,
        },
        'telegram_send_failed',
      )

      // 4xx other than 429 (bad token, wrong chat id, ...) will not fix itself, so do not retry.
      retryable = res.status === 429 || res.status >= 500
      if (res.status === 429 && body?.parameters?.retry_after) {
        waitMs = Math.max(waitMs ?? 0, body.parameters.retry_after * 1000)
      }
    } catch (err) {
      // Never log the url: it contains the bot token.
      logger.warn(
        {
          ...context,
          durationMs: Date.now() - startedAt,
          attempt,
          error: err.message,
          cause: err.cause?.code || err.cause?.message,
        },
        'telegram_send_error',
      )
    }

    if (!retryable || attempt === maxAttempts) {
      logger.error({ ...context, attempt }, 'telegram_gave_up')
      return false
    }

    await sleep(waitMs)
  }

  return false
}

module.exports = { telegramNotifyMessage }
