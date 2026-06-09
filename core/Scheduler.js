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
      try { await handler() } catch (e) { console.error(`[${name}]`, e.message) }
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

module.exports = Scheduler
