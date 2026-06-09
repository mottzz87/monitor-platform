const Storage = require('../storage')
const EventBus = require('./EventBus')
const { ActionRegistry, CommandRegistry } = require('./Registry')
const Scheduler = require('./Scheduler')
const Context = require('./Context')

class Platform {
  constructor(options = {}) {
    this.plugins = new Map()
    this.storage = new Storage(options.storageDir || './storage')
    this.eventBus = new EventBus()
    this.actions = new ActionRegistry()
    this.commands = new CommandRegistry()
    this.scheduler = new Scheduler()
    this.notifiers = []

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
      return this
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
      if (plugin.beforeRun) await plugin.beforeRun(ctx)

      const saved = await this.storage.loadPlugin(plugin.name)
      ctx.state = saved.state || {}

      await plugin.source.fetch(ctx)
      if (ctx.raw == null) throw new Error('Source returned null')

      await plugin.pipeline.run(ctx)

      const currentData = Array.isArray(ctx.data) ? ctx.data : []
      const filtered = plugin.filters.reduce((items, f) => f.apply(items, ctx), currentData)

      const matched = plugin.rule.check(saved.lastData || [], filtered, ctx)

      for (const match of matched) {
        match.meta ??= {}
        match.meta.runMs = Date.now() - t0
        match.meta.pipelineSteps = plugin.pipeline.steps.length
        ctx.events.push(match)
        await this.eventBus.emit(match)
      }

      await this.storage.savePlugin(plugin.name, { lastData: filtered, state: ctx.state })

      if (plugin.afterRun) await plugin.afterRun(ctx)

      const elapsed = Date.now() - t0
      const status = `${filtered.length} items, ${matched.length} events`
      console.log(`[${plugin.name}] ✓ ${status} (${elapsed}ms)`)
      return { ok: true, events: matched.length, total: filtered.length }

    } catch (e) {
      ctx.error = e
      if (plugin.onError) { try { await plugin.onError({ error: e, ctx }) } catch {} }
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

module.exports = Platform
