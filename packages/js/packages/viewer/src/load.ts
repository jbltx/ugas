import { createWorld, loadGame, type Issue, type World } from '@ugas/runtime';

const files = import.meta.glob<string>('../../../games/*/entities/*', { query: '?raw', import: 'default' });

export type Loaded = { ok: true; world: World; game: string; scene: string } | { ok: false; game: string; issues: Issue[] };

export async function loadFromUrl(params: URLSearchParams): Promise<Loaded> {
  const game = params.get('game') ?? 'arena';
  const sceneName = params.get('scene') ?? undefined;
  const prefix = `../../../games/${game}/entities/`;
  const paths = Object.keys(files).filter((p) => p.startsWith(prefix)).sort();
  if (paths.length === 0) {
    const known = [...new Set(Object.keys(files).map((p) => p.split('/')[4]))].join(', ');
    return { ok: false, game, issues: [{ path: prefix, message: `no game '${game}' (known: ${known || 'none'})` }] };
  }
  const sources = await Promise.all(paths.map(async (p) => ({ path: p.slice(prefix.length), text: await files[p]!() })));
  const { game: loaded, issues } = loadGame(sources);
  if (issues.length > 0) return { ok: false, game, issues };
  try {
    const world = createWorld(loaded, sceneName);
    return { ok: true, world, game, scene: world.getSnapshot().scene };
  } catch (e) {
    return { ok: false, game, issues: [{ path: sceneName ?? '(scene)', message: e instanceof Error ? e.message : String(e) }] };
  }
}
