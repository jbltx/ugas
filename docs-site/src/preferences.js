export const journeyStorage = 'ugas.ember.journey.1'
export function isNight(choice) {
  return choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
}
