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

module.exports = { Filter, MaxPriceFilter, KeywordFilter }
