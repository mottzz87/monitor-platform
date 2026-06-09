const Pipeline = require('../pipeline')
const Rule = require('../rule')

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
    this.running = false
  }
}

module.exports = Plugin
