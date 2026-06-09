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

module.exports = EventBus
