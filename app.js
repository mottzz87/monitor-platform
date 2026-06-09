require('dotenv').config()

const Platform = require('./core/Platform')
const { TelegramPollingServer } = require('./telegram')
const { createPayPayPlugin } = require('./plugins/paypay-vcore98')

// ------------------------------------------------------------------
// Platform
// ------------------------------------------------------------------
const platform = new Platform({ storageDir: './storage_data' })

// ------------------------------------------------------------------
// Plugins
// ------------------------------------------------------------------
const paypay = createPayPayPlugin({
  token: process.env.TG_TOKEN,
  chatId: process.env.CHAT_ID
})

platform.register(paypay)

// ------------------------------------------------------------------
// Commands
// ------------------------------------------------------------------
const bootTs = Date.now()

platform.commands.register('status', async (args, { chatId, adapter }) => {
  const lines = ['*Monitor Platform Status*\n']
  for (const [name, plugin] of platform.plugins) {
    const saved = await platform.storage.loadPlugin(name)
    const items = (saved.lastData || []).length
    const errs = saved.state?.errorCount || 0
    lines.push(`• ${name} — ${items} items (${plugin.interval}s) [${errs > 0 ? `⚠ ${errs} errors` : '✓'}]`)
  }
  lines.push(`\nUptime: ${Math.floor((Date.now() - bootTs) / 1000)}s`)
  await adapter.sendMessage(chatId, lines.join('\n'))
})

platform.commands.register('run', async (args, { chatId, adapter }) => {
  const name = args.join(' ')
  const plugin = platform.plugins.get(name)
  if (!plugin) {
    await adapter.sendMessage(chatId, `Unknown plugin: ${name}`)
    return
  }
  await adapter.sendMessage(chatId, `Running ${name}...`)
  const result = await platform.run(plugin)
  const msg = result.ok
    ? `✓ ${name}: ${result.events} events / ${result.total} total`
    : `✗ ${name}: ${result.error}`
  await adapter.sendMessage(chatId, msg)
}, { admin: true })

platform.commands.register('plugins', async (args, { chatId, adapter }) => {
  const list = platform.plugins.size
    ? Array.from(platform.plugins.keys()).map(n => `• /run ${n}`).join('\n')
    : '(none)'
  await adapter.sendMessage(chatId, `*Plugins*\n${list}`)
})

// ------------------------------------------------------------------
// Start
// ------------------------------------------------------------------
platform.startAll()
console.log(`[boot] ${platform.plugins.size} plugin(s), ${platform.commands.list().length} command(s)`)

const tgPoll = new TelegramPollingServer({
  token: process.env.TG_TOKEN,
  platform,
  allowedChatIds: process.env.ALLOWED_CHAT_IDS?.split(',').map(Number) || []
})

tgPoll.start()

process.on('SIGINT', () => {
  console.log('\n[shutdown] stopping...')
  tgPoll.stop()
  platform.scheduler.stopAll()
  process.exit(0)
})
