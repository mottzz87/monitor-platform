const axios = require('axios')

class Notifier {
  async send(payload) { throw new Error('send() not implemented') }
}

class ConsoleNotifier extends Notifier {
  async send(payload) {
    console.log('[notify]', payload.text?.substring(0, 80))
  }
}

class TelegramNotifier extends Notifier {
  constructor({ token, chatId }) {
    super()
    this.token = token
    this.chatId = chatId
  }

  async send(payload) {
    await axios.post(
      `https://api.telegram.org/bot${this.token}/sendMessage`,
      {
        chat_id: this.chatId,
        text: payload.text,
        parse_mode: payload.parse_mode || 'Markdown',
        disable_web_page_preview: true
      },
      { timeout: 10000 }
    )
  }
}

module.exports = { Notifier, ConsoleNotifier, TelegramNotifier }
