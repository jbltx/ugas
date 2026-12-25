import { initial, simulate, validPlan, validSeed, routeCode, chapters } from './simulation.js'

export const endings = [
  'The quiet crossing',
  'Night mail',
  'Silver tide',
  'Paper trail',
  'Ghost ship',
  'Last train',
  'King of the quay',
  'The big score',
]
const epilogues = [
  'The ferry slips into the fog. By sunrise, the vault is an empty box on a foreign shore.',
  'The express takes the vault north. The only witness is a porter with a new watch.',
  'At dawn, mint wrappers wash up on the beach. The harbor master takes the day off.',
  'The night train carries a second payroll. Nobody on the platform asks for a receipt.',
  'Two trucks leave the pier. The one on the ferry has the money.',
  'A freight car rolls out under a false name. The dock crew splits the tip.',
  'The ferry captain has a new retirement fund. The mint has a very long morning.',
  'The pier, the mint and the mail train. Three headlines, one name missing from all of them.',
]
export const epilogue = (plan) => epilogues[codes.indexOf(routeCode(plan))]
export const codes = endings.map((_, i) =>
  i.toString(2).padStart(3, '0').replaceAll('0', 'A').replaceAll('1', 'B'),
)
export const ending = (plan) => endings[codes.indexOf(routeCode(plan))]
const validRun = (entry) => entry && validSeed(entry.seed) && validPlan(entry.plan)
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0)
export function restore(json) {
  let saved
  try {
    saved = JSON.parse(json)
  } catch {}
  const { seed, plan } = validRun(saved) ? saved : { seed: 1, plan: initial }
  const result = simulate(plan, seed)
  const leg = Math.min(count(saved?.leg), result.failed ?? chapters.length - 1)
  const best = {}
  for (const code of codes) {
    const run = saved?.best?.[code]
    if (validRun(run) && routeCode(run.plan) === code && simulate(run.plan, run.seed).take) best[code] = run
  }
  return {
    seed,
    plan,
    leg,
    finished: saved?.finished === true && leg === (result.failed ?? plan.length - 1),
    pin: validPlan(saved?.pin) ? saved.pin : null,
    history: Array.isArray(saved?.history) ? saved.history.filter(validRun).slice(0, 20) : [],
    best,
    plays: count(saved?.plays),
    wins: count(saved?.wins),
    clean: count(saved?.clean),
  }
}
// Only player runs enter the ledger. A replay, preview or batch has no side effects.
export function record(state, result) {
  const entry = { seed: state.seed, plan: state.plan }
  const code = routeCode(state.plan)
  const previous = state.best[code]
  state.plays++
  if (result.take) {
    state.wins++
    if (!result.heat) state.clean++
    if (!previous || simulate(previous.plan, previous.seed).take < result.take) state.best[code] = entry
  }
  state.history = [entry, ...state.history.slice(0, 19)]
  state.finished = true
}
