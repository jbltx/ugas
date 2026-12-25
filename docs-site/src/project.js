// Source links follow main. Playable examples use the released npm packages.
export const github = 'https://github.com/jbltx/ugas'
const tree = github + '/tree/main/'
const file = github + '/blob/main/'
export const js = tree + 'packages/js'
export const viewerGuide = file + 'packages/js/README.md#try-the-viewer'
export const playDocs = file + 'packages/js/docs/'
export const unity = tree + 'packages/unity'
export const unityInstall = github + '.git?path=packages/unity'
export const unityManual = 'https://www.jbltx.com/ugas-unity/'
export const benchmark = tree + 'packages/benchmark'
export const benchmarkGuide = file + 'packages/benchmark/README.md'
export const skills = [
  ['Write a rule', 'ugas-schema-author'],
  ['Start a game', 'gameplay-creator-assistant'],
  ['Run a playtest', 'ugas-harness'],
].map(([label, name]) => ({ label, name, url: file + '.claude/skills/' + name + '/SKILL.md' }))
export const consumerGuide = file + 'docs/CONSUMING.md'
export const specPackage = tree + 'packages/spec'
