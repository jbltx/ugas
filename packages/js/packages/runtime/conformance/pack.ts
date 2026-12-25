// Genre packs of the installed spec package, by name, for the `pack` scenarios of the corpus. The
// README's conversions are the runtime's own (src/scenario/pack.ts).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fileUrl } from '@ugas/spec';
import { loadGame, type Game } from '../src/game.ts';
import { duplicateNames } from '../src/scenario/pack.ts';

export { packController, type PackPlacement, type PackSpec } from '../src/scenario/pack.ts';

const packs = new Map<string, Game>();

/** Every document of every `genres/<name>/entities/*.yaml` file, through the runtime's loader. */
export function loadPack(name: string): Game {
  const cached = packs.get(name);
  if (cached) return cached;
  const dir = fileURLToPath(fileUrl(`genres/${name}/entities`));
  const files = readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort()
    .map((f) => ({ path: `genres/${name}/entities/${f}`, text: readFileSync(`${dir}/${f}`, 'utf8') }));
  const { game, issues } = loadGame(files);
  if (issues.length) throw new Error(`genre pack ${JSON.stringify(name)}: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  const dup = duplicateNames(game)[0];
  if (dup) throw new Error(`genre pack ${JSON.stringify(name)}: ${dup.message}`);
  packs.set(name, game);
  return game;
}
