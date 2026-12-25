// The documentation workflows install only docs-site. Give the benchmark CLI
// the same pinned runtime and transitive packages without a workspace install.
import { registerHooks } from 'node:module'
registerHooks({
  resolve(name, context, next) {
    if (/^(?:@ugas\/(?:runtime|spec)|ajv|yaml)(?:\/|$)/.test(name)) {
      return next(name, { ...context, parentURL: import.meta.url })
    }
    return next(name, context)
  },
})
