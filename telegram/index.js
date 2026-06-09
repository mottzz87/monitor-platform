const axios = require('axios')

class TelegramAdapter {
  constructor({ token, platform, allowedChatIds }) {
    this.token = token
    this.platform = platform
    this.allowedChatIds = allowedChatIds || []
  }

  async handleUpdate(update) {
    if (!update.message || !update.message.text) return

    const chatId = update.message.chat.id
    if (this.allowedChatIds.length && !this.allowedChatIds.includes(chatId)) return

    const text = update.message.text.trim()
    const [cmdName, ...args] = text.split(/\s+/)

    const cmd = this.platform.commands.list().find(c => cmdName === `/${c}`)
    if (cmd) {
      await this.platform.commands.execute(cmd, args, {
        chatId,
        adapter: this,
        isAdmin: this.allowedChatIds.length === 0 || this.allowedChatIds.includes(chatId)
      })
    }
  }

  async sendMessage(chatId, text) {
    await axios.post(
      `https://api.telegram.org/bot${this.token}/sendMessage`,
      { chat_id: chatId, text, parse_mode: 'Markdown', disable_web_page_preview: true },
      { timeout: 10000 }
    )
  }
}

class TelegramPollingServer {
  constructor({ token, platform, allowedChatIds, interval = 2000 }) {
    this.token = token
    this.adapter = new TelegramAdapter({ token, platform, allowedChatIds })
    this.platform = platform
    this.interval = interval
    this.offset = 0
    this.running = false
    this.handlers = []
  }

  use(fn) { this.handlers.push(fn); return this }

  async start() {
    this.running = true
    while (this.running) {
      try {
        const res = await axios.get(
          `https://api.telegram.org/bot${this.token}/getUpdates`,
          { params: { offset: this.offset, timeout: 30 }, timeout: 35000 }
        )
        for (const update of res.data.result || []) {
          this.offset = update.update_id + 1
          for (const h of this.handlers) {
            try { await h(update) } catch {}
          }
          try { await this.adapter.handleUpdate(update) } catch (e) {
            console.error('[tg-adapter]', e.message)
          }
        }
      } catch (e) {
        if (!this.running) break
        if (e.code !== 'ECONNABORTED' && e.code !== 'ETIMEDOUT') {
          console.error('[tg-poll]', e.message)
        }
      }
    }
  }

  stop() { this.running = false }
}

module.exports = { TelegramAdapter, TelegramPollingServer }
