const axios = require('axios')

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

module.exports = { Source, HttpSource, BrowserSource }
