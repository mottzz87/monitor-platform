const Pipeline = require('../../pipeline')
const { NewItemRule } = require('../../rule')
const { MaxPriceFilter, KeywordFilter } = require('../../filter')
const { TelegramNotifier } = require('../../notifier')

const pipeline = new Pipeline()

pipeline.use('extract-items', async ctx => {
  ctx.data = ctx.raw.items || []
})

pipeline.use('filter-accessory', async ctx => {
  const blacklist = ['グロメット', 'ケース', 'ガット', 'ストリング']
  ctx.data = ctx.data.filter(item => {
    const title = (item.title || '').toLowerCase()
    return !blacklist.some(k => title.includes(k))
  })
})

function formatPayPayEvent(event) {
  if (event.type === 'new_item') {
    return {
      text: `🎾 *新着ラケット*\n\n[${event.item.title}](https://paypayfleamarket.yahoo.co.jp/item/${event.item.id})\n\n💰 ${(event.item.price || 0).toLocaleString()}円\n❤️ ${event.item.likeCount || 0}\n🆔 ${event.item.id}`
    }
  }
  if (event.type === 'price_drop') {
    return {
      text: `💰 *値下げ*\n\n[${event.item.title}](https://paypayfleamarket.yahoo.co.jp/item/${event.item.id})\n¥${(event.meta.newPrice || 0).toLocaleString()} (${event.meta.drop > 0 ? '−' : ''}¥${(event.meta.drop || 0).toLocaleString()})`
    }
  }
  return { text: `${event.type}: ${event.item?.title || event.item?.id}` }
}

function createPayPayPlugin({ token, chatId }) {
  const { HttpSource } = require('../../source')
  const Plugin = require('../../core/Plugin')

  return new Plugin({
    name: 'paypay-vcore98',

    source: new HttpSource({
      url: 'https://paypayfleamarket.yahoo.co.jp/api/v1/search?results=100&imageShape=square&sort=ranking&order=DESC&webp=false&itemStatus=open&query=vcore+98+2023'
    }),

    pipeline,

    rule: new NewItemRule(),

    filters: [
      new MaxPriceFilter(25000),
      new KeywordFilter('vcore')
    ],

    formatter: formatPayPayEvent,

    notifiers: [
      new TelegramNotifier({ token, chatId })
    ],

    interval: 60,

    config: {
      maxPrice: 25000,
      keyword: 'vcore',
      blacklist: ['グロメット', 'ケース', 'ガット', 'ストリング']
    },

    beforeRun: async (ctx) => {
      if (ctx.state.tokenExpires && Date.now() > ctx.state.tokenExpires) {
        console.log(`  [${ctx.plugin.name}] token expired, would refresh`)
      }
    },

    afterRun: async (ctx) => {},

    onError: async ({ error, ctx }) => {
      ctx.state.errorCount = (ctx.state.errorCount || 0) + 1
      ctx.state.lastError = error.message
      ctx.state.lastErrorAt = new Date().toISOString()
    }
  })
}

module.exports = { createPayPayPlugin, pipeline, formatPayPayEvent }
