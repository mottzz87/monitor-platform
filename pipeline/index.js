class Pipeline {
  constructor() { this.steps = [] }

  use(name, fn) { this.steps.push({ name, fn }); return this }

  async run(ctx) {
    for (const step of this.steps) {
      await step.fn(ctx)
    }
  }
}

module.exports = Pipeline
