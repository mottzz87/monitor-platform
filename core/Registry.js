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

module.exports = { ActionRegistry, CommandRegistry }
