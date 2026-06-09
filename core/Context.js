class Context {
  constructor({ plugin, storage }) {
    this.plugin = plugin
    this.raw = null
    this.data = null
    this.events = []
    this.state = {}
    this.meta = { ts: Date.now() }
    this.storage = storage
    this.error = null
  }
}

module.exports = Context
