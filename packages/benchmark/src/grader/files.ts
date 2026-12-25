import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeUtf8, kindOf, MAX_ENTRIES, MAX_FILE_BYTES, walkTree } from './tree.ts';
import type { LoadedDocument } from './types.ts';
import { compareStrings, isMapping } from './util.ts';
import { loadFailure, loadYaml } from './yaml.ts';

export interface FilesOutcome {
  documents: LoadedDocument[];
  failures: string[];
  /** True when the walk refused entries (links, special or large files, unreadable or deep folders): then only those count. */
  refused?: boolean;
}

/**
 * The one construction of the files stage failure list, used by `pnpm grade` and by the runner:
 * entries the walk refuses stop the stage, so when there are any only they count; otherwise the
 * other failures count. Either list is deduplicated and sorted, so the same files give the same bytes
 * whichever path saw a problem first.
 */
export function filesFailures(refused: string[], other: string[]): string[] {
  return [...new Set(refused.length > 0 ? refused : other)].sort(compareStrings);
}

/**
 * Stage `files`: `<solutionRoot>/<pack>/entities/` exists, holds at least one `.yaml`
 * document, every `.yaml` file parses and every document in it is a mapping.
 * A `.yml` or `.json` file, a wrongly cased `.yaml`, or a sub-directory fails.
 *
 * The solution is untrusted. No symlink is followed: the root, the pack or `entities` being a
 * link fails, and so does any link or special file (FIFO, socket, device) anywhere under the pack,
 * since the behaviour stage reads the pack. A pack deeper or larger than the walk reads, a file over
 * `MAX_FILE_BYTES`, a `.yaml` file that is not valid UTF-8, or one past a limit of `loadYaml` (see
 * `yaml.ts`) fails too. Nothing here throws on bad data.
 */
export function loadDocuments(solutionRoot: string, pack: string, maxEntries: number = MAX_ENTRIES): FilesOutcome {
  const relative = `${pack}/entities`;
  const entities = join(solutionRoot, pack, 'entities');
  const chain: Array<[string, string]> = [['the solution root', solutionRoot], [`${pack}/`, join(solutionRoot, pack)], [`${relative}/`, entities]];
  for (const [label, path] of chain) {
    const k = kindOf(path);
    if (k?.kind === 'symlink') return { documents: [], failures: [`${label}: is a symlink; links are not followed`] };
    if (k?.kind !== 'dir') return { documents: [], failures: [`no directory ${relative}/`] };
  }
  const packTree = walkTree(join(solutionRoot, pack), maxEntries);
  // Over the budget, only the fixed problem counts: what was seen first depends on the filesystem.
  if (packTree.truncated) return { documents: [], failures: packTree.problems.map((p) => `${pack}/: ${p}`) };
  const unsafe = [
    ...packTree.problems.map((p) => `${pack}/${p}`),
    ...packTree.entries.filter((e) => e.kind === 'symlink').map((e) => `${pack}/${e.rel}: is a symlink; links are not followed`),
    ...packTree.entries.filter((e) => e.kind === 'other').map((e) => `${pack}/${e.rel}: not a regular file or directory`),
    ...packTree.entries.filter((e) => e.kind === 'file' && e.size > MAX_FILE_BYTES).map((e) => `${pack}/${e.rel}: larger than ${MAX_FILE_BYTES} bytes`),
  ];
  if (unsafe.length > 0) return { documents: [], failures: filesFailures(unsafe, []), refused: true };
  const documents: LoadedDocument[] = [];
  const failures: string[] = [];
  const inEntities = packTree.entries.filter((e) => e.rel.startsWith('entities/') && !e.rel.slice('entities/'.length).includes('/'));
  const names = inEntities.map((e) => e.rel.slice('entities/'.length)).sort(compareStrings);
  const isDirectory = (name: string) => inEntities.find((e) => e.rel === `entities/${name}`)?.kind === 'dir';
  const extension = (name: string) => {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot) : '';
  };
  for (const name of names) {
    const ext = extension(name);
    if (isDirectory(name)) {
      failures.push(`${relative}/${name}/: entity files in a sub-directory are not read`);
    } else if (['.yml', '.json'].includes(ext.toLowerCase()) || (ext.toLowerCase() === '.yaml' && ext !== '.yaml')) {
      failures.push(`${relative}/${name}: entity files must be named *.yaml`);
    }
  }
  for (const name of names) {
    if (extension(name) !== '.yaml' || isDirectory(name)) continue;
    const label = `${relative}/${name}`;
    let loaded: unknown[];
    let bytes: Buffer;
    let text: string;
    try {
      bytes = readFileSync(join(entities, name));
    } catch {
      // Fixed wording: the operating-system message holds an absolute path and varies by platform.
      failures.push(`${label}: cannot be read`);
      continue;
    }
    try {
      text = decodeUtf8(bytes);
    } catch {
      failures.push(`${label}: cannot parse: not valid UTF-8`);
      continue;
    }
    // Every limit of `loadYaml` (nesting, documents, aliases) is checked before anything recursive reads the text.
    const read = loadYaml(text);
    if (!read.ok) {
      failures.push(`${label}: ${loadFailure(read)}`);
      continue;
    }
    loaded = read.values.filter((doc) => doc !== null && doc !== undefined);
    loaded.forEach((document, index) => {
      const where = loaded.length === 1 ? label : `${label}#${index + 1}`;
      if (isMapping(document)) documents.push({ label: where, document });
      else failures.push(`${where}: document is not a mapping`);
    });
  }
  if (documents.length === 0 && failures.length === 0) {
    failures.push(`${relative}/ holds no .yaml document`);
  }
  return { documents, failures: filesFailures([], failures) };
}
