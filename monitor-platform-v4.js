// monitor-platform-v4.js
// Universal Monitor Platform v4
// Architecture: Source → Pipeline → Filter → Rule → EventBus → Notifier
//
// Core design:
//   Plugin (business logic) ←→ Platform (orchestrator)
//   Plugin owns: Source, Pipeline, Filter, Rule, Config, Notifier
//   Platform owns: EventBus, Command, Scheduler, Storage

require('dotenv').config()
const fs = require('fs')
const path = require('path')
const axios = require('axios')

// ====================================================================
// Context
// ====================================================================

class Context {
  constructor({ plugin, storage }) {
    this.plugin = plugin           // Plugin reference
    this.raw = null                // Source output (raw data)
    this.data = null               // Pipeline output (normalized data)
    this.events = []               // Generated events this run
    this.state = {}                // Runtime state (persisted between runs)
    this.meta = { ts: Date.now() } // Execution metadata
    this.storage = storage         // Storage instance
    this.error = null              // Last error
  }
}

// ====================================================================
// Storage — with versioned data and auto-migration
// ====================================================================

const STORAGE_VERSION = 1

class Storage {
  constructor(baseDir = './storage') {
    this.baseDir = baseDir
    this._ensureDir(path.join(baseDir, 'plugin-state'))
    this._ensureDir(path.join(baseDir, 'cache'))
  }

  _ensureDir(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  }

  async loadPlugin(name) {
    try {
      const raw = fs.readFileSync(this._pluginPath(name), 'utf-8')
      const data = JSON.parse(raw)
      if (!data.version) return this._migrate(data)
      return data
    } catch {
      return { version: STORAGE_VERSION, lastData: [], state: {}, updatedAt: null }
    }
  }

  _migrate(data) {
    return { version: STORAGE_VERSION, lastData: data.lastData || [], state: data.state || {}, updatedAt: data.updatedAt || null }
  }

  async savePlugin(name, data) {
    const payload = { ...data, version: STORAGE_VERSION, updatedAt: new Date().toISOString() }
    const tmp = this._pluginPath(name) + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2))
    fs.renameSync(tmp, this._pluginPath(name))
  }

  async getCache(key) {
    try {
      const raw = fs.readFileSync(this._cachePath(key), 'utf-8')
      const { data, expiresAt } = JSON.parse(raw)
      if (expiresAt && Date.now() > expiresAt) return null
      return data
    } catch { return null }
  }

  async setCache(key, value, ttlSeconds = 300) {
    const payload = JSON.stringify({ data: value, expiresAt: Date.now() + ttlSeconds * 1000 })
    fs.writeFileSync(this._cachePath(key), payload)
  }

  _pluginPath(name) { return path.join(this.baseDir, 'plugin-state', `${name}.json`) }
  _cachePath(key) { return path.join(this.baseDir, 'cache', `${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`) }
}

// ====================================================================
// Source
// ====================================================================

class Source {
  async fetch(ctx) { throw new Error('fetch() not implemented') }
}

class HttpSource extends Source {
  constructor({ url, method = 'GET', headers = {}, parser } = {}) {
    super()
    this.url = url
    this.method = method
    this.headers = headers
    this.parser = parser
  }

  async fetch(ctx) {
    const res = await axios({ method: this.method, url: this.url, headers: this.headers, timeout: 15000 })
    ctx.raw = this.parser ? this.parser(res.data, ctx) : res.data
  }
}

class BrowserSource extends Source {
  async fetch(ctx) {
    throw new Error('BrowserSource: Playwright not yet implemented')
  }
}

// ====================================================================
// Pipeline
// ====================================================================

class Pipeline {
  constructor() { this.steps = [] }

  use(name, fn) { this.steps.push({ name, fn }); return this }

  async run(ctx) {
    for (const step of this.steps) {
      await step.fn(ctx)
    }
  }
}

// ====================================================================
// Rule — compare old vs new data, produce Event[]
// ====================================================================

const createEvent = (type, item, ctx, extraMeta = {}) => ({
  type,
  plugin: ctx?.plugin?.name,
  ts: Date.now(),
  item,
  meta: extraMeta
})

class Rule {
  check(oldData, newData) { return [] }
}

class NewItemRule extends Rule {
  check(oldData = [], newData = [], ctx) {
    const oldIds = new Set(oldData.map(i => i.id ?? i.itemId))
    return newData
      .filter(i => !oldIds.has(i.id ?? i.itemId))
      .map(i => createEvent('new_item', i, ctx))
  }
}

class PriceDropRule extends Rule {
  check(oldData = [], newData = [], ctx) {
    const oldMap = new Map(oldData.map(i => [i.id ?? i.itemId, i]))
    return newData
      .filter(i => { const o = oldMap.get(i.id ?? i.itemId); return o && i.price != null && o.price != null && i.price < o.price })
      .map(i => createEvent('price_drop', i, ctx, {
        oldPrice: oldMap.get(i.id ?? i.itemId).price,
        newPrice: i.price,
        drop: oldMap.get(i.id ?? i.itemId).price - i.price
      }))
  }
}

class RuleGroup extends Rule {
  constructor({ mode = 'and', rules = [] }) { super(); this.mode = mode; this.rules = rules }

  check(oldData, newData, ctx) {
    if (!this.rules.length) return []
    const results = this.rules.map(r => r.check(oldData, newData, ctx))
    if (this.mode === 'or') {
      const seen = new Set()
      return results.flat().filter(e => { const id = e.item?.id ?? e.item?.itemId; if (seen.has(id)) return false; seen.add(id); return true })
    }
    // 'and' with multiple event rules (rare) — intersect by item identity
    const sets = results.map(r => new Set(r.map(e => e.item?.id ?? e.item?.itemId)))
    const base = results.reduce((a, b) => a.length < b.length ? a : b)
    return base.filter(e => sets.every(s => s.has(e.item?.id ?? e.item?.itemId)))
  }
}

// ====================================================================
// Filter — pure data filtering, no event generation
// Applied after pipeline but before rule.
// ====================================================================

class Filter {
  apply(items, ctx) { return items }
}

class MaxPriceFilter extends Filter {
  constructor(maxPrice) { super(); this.maxPrice = maxPrice }
  apply(items) { return items.filter(i => i.price != null && i.price <= this.maxPrice) }
}

class KeywordFilter extends Filter {
  constructor(keyword, { field = 'title' } = {}) { super(); this.keyword = keyword.toLowerCase(); this.field = field }
  apply(items, ctx) { return items.filter(i => String(i[this.field] || '').toLowerCase().includes(this.keyword)) }
}

// ====================================================================
// EventBus — typed event routing
// ====================================================================

class EventBus {
  constructor() {
    this.listeners = new Map()
  }

  on(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(handler)
    return this
  }

  async emit(event) {
    const handlers = [
      ...(this.listeners.get(event.type) || []),
      ...(this.listeners.get('*') || [])
    ]
    for (const h of handlers) {
      try { await h(event) } catch (e) {
        console.error(`[eventbus] ${event.type}:`, e.message)
      }
    }
  }
}

// ====================================================================
// Notifier — one-way message sending
// ====================================================================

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

// ====================================================================
// ActionRegistry & CommandRegistry
// ====================================================================

class ActionRegistry {
  constructor() { this.actions = new Map() }

  register(name, fn, { admin = false } = {}) {
    this.actions.set(name, { fn, admin })
  }

  async execute(name, args, ctx) {
    const action = this.actions.get(name)
    if (!action) return { ok: false, error: `unknown action: ${name}` }
    if (action.admin && !ctx.isAdmin) return { ok: false, error: 'permission denied: admin only' }
    return await action.fn(args, ctx)
  }

  list() { return Array.from(this.actions.keys()) }
}

class CommandRegistry {
  constructor() { this.commands = new Map() }

  register(name, fn, { admin = false } = {}) {
    this.commands.set(name, { fn, admin })
  }

  async execute(name, args, ctx) {
    const entry = this.commands.get(name)
    if (!entry) return { ok: false, error: `unknown command: ${name}` }
    if (entry.admin && !ctx.isAdmin) return { ok: false, error: 'permission denied: admin only' }
    return await entry.fn(args, ctx)
  }

  list() { return Array.from(this.commands.keys()) }
}

// ====================================================================
// Scheduler — unified job scheduling
//
// Design: execute → wait interval → execute → wait interval → ...
// Natural anti-reentry: never starts next run until previous finishes.
// ====================================================================

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Scheduler {
  constructor() {
    this.jobs = new Map()
    this._abort = new Map()
  }

  register({ name, interval, handler, immediate = true }) {
    if (this.jobs.has(name)) {
      console.warn(`[scheduler] '${name}' already registered, skipping`)
      return
    }

    const controller = new AbortController()
    const signal = controller.signal
    this._abort.set(name, controller)

    const run = async () => {
      try {
        await handler()
      } catch (e) {
        console.error(`[${name}]`, e.message)
      }
    }

    const loop = async () => {
      if (immediate && !signal.aborted) await run()
      while (!signal.aborted) {
        await sleep(interval * 1000)
        if (signal.aborted) break
        await run()
      }
    }

    this.jobs.set(name, loop)
    loop()
    console.log(`[scheduler] ${name} (${interval}s)`)
  }

  stop(name) {
    if (!this.jobs.has(name)) return
    const ctrl = this._abort.get(name)
    if (ctrl) { ctrl.abort(); this._abort.delete(name) }
    this.jobs.delete(name)
  }

  stopAll() { for (const name of this.jobs.keys()) this.stop(name) }
  list() { return Array.from(this.jobs.keys()) }
}

// ====================================================================
// Plugin — business logic unit with lifecycle hooks
// ====================================================================

class Plugin {
  constructor({ name, source, pipeline, filters, rule, formatter, notifiers, interval, config, beforeRun, afterRun, onError }) {
    this.name = name
    this.source = source
    this.pipeline = pipeline || new Pipeline()
    this.filters = filters || []
    this.rule = rule || new Rule()
    this.formatter = formatter || (item => ({ text: JSON.stringify(item) }))
    this.notifiers = notifiers || []
    this.interval = interval || 300
    this.config = config || {}
    this.beforeRun = beforeRun
    this.afterRun = afterRun
    this.onError = onError
    this.running = false // reentrancy lock
  }
}

// ====================================================================
// Platform — orchestrator
// ====================================================================

class Platform {
  constructor(options = {}) {
    this.plugins = new Map()
    this.storage = new Storage(options.storageDir || './storage')
    this.eventBus = new EventBus()
    this.actions = new ActionRegistry()
    this.commands = new CommandRegistry()
    this.scheduler = new Scheduler()
    this.notifiers = [] // global fallback when plugin has no notifiers

    // Route every event to its plugin's notifiers — formatter lives here, not on events
    this.eventBus.on('*', async (event) => {
      const plugin = this.plugins.get(event.plugin)
      if (!plugin) return
      const payload = plugin.formatter(event)
      if (!payload) return
      const targets = plugin.notifiers.length ? plugin.notifiers : this.notifiers
      await Promise.allSettled(targets.map(n => n.send(payload)))
    })
  }

  register(plugin) {
    if (this.plugins.has(plugin.name)) {
      console.warn(`[platform] plugin '${plugin.name}' already registered, skipping`)
      return
    }
    this.plugins.set(plugin.name, plugin)
    console.log(`[platform] registered: ${plugin.name}`)
    return this
  }

  async run(plugin) {
    if (plugin.running) {
      console.warn(`[${plugin.name}] skipped (already running)`)
      return { ok: false, error: 'already running' }
    }
    plugin.running = true

    const ctx = new Context({ plugin, storage: this.storage })
    const t0 = Date.now()

    try {
      // 1. beforeRun hook (e.g. refresh cookie, check auth)
      if (plugin.beforeRun) await plugin.beforeRun(ctx)

      // 2. Load persisted state
      const saved = await this.storage.loadPlugin(plugin.name)
      ctx.state = saved.state || {}

      // 3. Source: fetch raw data
      await plugin.source.fetch(ctx)
      if (ctx.raw == null) throw new Error('Source returned null')

      // 4. Pipeline: transform / normalize
      await plugin.pipeline.run(ctx)

      // 5. Filters: pure data filtering (price, keyword, etc.)
      const currentData = Array.isArray(ctx.data) ? ctx.data : []
      const filtered = plugin.filters.reduce((items, f) => f.apply(items, ctx), currentData)

      // 6. Rule: returns Event[] — type owned by rule, not platform
      const matched = plugin.rule.check(saved.lastData || [], filtered, ctx)

      // 7. Emit events — EventBus routes to notifiers via formatter
      for (const match of matched) {
        match.meta ??= {}
        match.meta.runMs = Date.now() - t0
        match.meta.pipelineSteps = plugin.pipeline.steps.length
        ctx.events.push(match)
        await this.eventBus.emit(match)
      }

      // 8. Persist filtered data for next-run comparison
      await this.storage.savePlugin(plugin.name, {
        lastData: filtered,
        state: ctx.state
      })

      // 9. afterRun hook
      if (plugin.afterRun) await plugin.afterRun(ctx)

      const elapsed = Date.now() - t0
      const status = `${filtered.length} items, ${matched.length} events`
      console.log(`[${plugin.name}] ✓ ${status} (${elapsed}ms)`)
      return { ok: true, events: matched.length, total: filtered.length }

    } catch (e) {
      ctx.error = e

      // onError hook
      if (plugin.onError) {
        try { await plugin.onError({ error: e, ctx }) } catch {}
      }

      console.error(`[${plugin.name}] ✗ ${e.message}`)
      try {
        const existing = await this.storage.loadPlugin(plugin.name)
        await this.storage.savePlugin(plugin.name, { ...existing, state: ctx.state })
      } catch {}

      return { ok: false, error: e.message }
    } finally {
      plugin.running = false
    }
  }

  start(plugin) {
    this.scheduler.register({
      name: plugin.name,
      interval: plugin.interval,
      handler: () => this.run(plugin)
    })
    return this
  }

  startAll() {
    for (const p of this.plugins.values()) this.start(p)
  }
}

// ====================================================================
// Telegram Adapter — routes incoming updates to commands & actions
// ====================================================================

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

// ====================================================================
// Telegram Polling Server — long-poll for updates
// ====================================================================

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
          {
            params: { offset: this.offset, timeout: 30 },
            timeout: 35000
          }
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

// ====================================================================
// PayPay Plugin — VCORE 98 monitor
// ====================================================================

const paypayPipeline = new Pipeline()

paypayPipeline.use('extract-items', async ctx => {
  ctx.data = ctx.raw.items || []
})

paypayPipeline.use('filter-accessory', async ctx => {
  const blacklist = ['グロメット', 'ケース', 'ガット', 'ストリング']
  ctx.data = ctx.data.filter(item => {
    const title = (item.title || '').toLowerCase()
    return !blacklist.some(k => title.includes(k))
  })
})

function formatPayPayEvent(event) {
  if (event.type === 'new_item') {
    return {
      text: `🎾 *新着ラケット*\n\n${event.item.title}\n\n💰 ${(event.item.price || 0).toLocaleString()}円\n❤️ ${event.item.likeCount || 0}\n🆔 ${event.item.id}\n🔗 [リンク](https://paypayfleamarket.yahoo.co.jp/item/${event.item.id})`
    }
  }
  if (event.type === 'price_drop') {
    return {
      text: `💰 *値下げ*\n\n${event.item.title}\n¥${(event.meta.newPrice || 0).toLocaleString()} (${event.meta.drop > 0 ? '−' : ''}¥${(event.meta.drop || 0).toLocaleString()})\n🔗 [リンク](https://paypayfleamarket.yahoo.co.jp/item/${event.item.id})`
    }
  }
  return { text: `${event.type}: ${event.item?.title || event.item?.id}` }
}

// ====================================================================
// Bootstrap
// ====================================================================

const platform = new Platform({ storageDir: './storage' })

// ------------------------------------------------------------------
// Notifiers
// ------------------------------------------------------------------
const paypayBot = new TelegramNotifier({
  token: process.env.TG_TOKEN,
  chatId: process.env.CHAT_ID
})

const paypay = new Plugin({
  name: 'paypay-vcore98',

  source: new HttpSource({
    url: 'https://paypayfleamarket.yahoo.co.jp/api/v1/search?results=100&imageShape=square&sort=ranking&order=DESC&webp=false&itemStatus=open&query=vcore+98+2023'
  }),

  pipeline: paypayPipeline,

  rule: new NewItemRule(),

  filters: [
    new MaxPriceFilter(25000),
    new KeywordFilter('vcore')
  ],

  formatter: formatPayPayEvent,

  notifiers: [paypayBot],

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

  afterRun: async (ctx) => {
    // e.g. update rate limit counters
  },

  onError: async ({ error, ctx }) => {
    ctx.state.errorCount = (ctx.state.errorCount || 0) + 1
    ctx.state.lastError = error.message
    ctx.state.lastErrorAt = new Date().toISOString()
  }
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
