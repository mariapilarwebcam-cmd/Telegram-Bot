// Compile the shared pure composer with the same synthetic dependencies as its route.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
function loadImagePrompt(dependencies) {
  const exports = {}
  const source = fs.readFileSync(path.resolve(__dirname, '../../lib/image-prompt.ts'), 'utf8')
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS,
  } }).outputText, { exports, require(name) {
    if (name === '@/lib/content-policy') return require('./content-policy.cjs')
    if (!['@/lib/constants', '@/lib/levels'].includes(name) || !Object.hasOwn(dependencies, name)) {
      throw new Error('Unexpected image prompt dependency ' + name)
    }
    return dependencies[name]
  } })
  return exports
}
module.exports = { loadImagePrompt }
