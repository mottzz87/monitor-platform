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
      .filter(i => {
        const o = oldMap.get(i.id ?? i.itemId)
        return o && i.price != null && o.price != null && i.price < o.price
      })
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
      return results.flat().filter(e => {
        const id = e.item?.id ?? e.item?.itemId
        if (seen.has(id)) return false
        seen.add(id)
        return true
      })
    }
    const sets = results.map(r => new Set(r.map(e => e.item?.id ?? e.item?.itemId)))
    const base = results.reduce((a, b) => a.length < b.length ? a : b)
    return base.filter(e => sets.every(s => s.has(e.item?.id ?? e.item?.itemId)))
  }
}

module.exports = Rule
module.exports.NewItemRule = NewItemRule
module.exports.PriceDropRule = PriceDropRule
module.exports.RuleGroup = RuleGroup
