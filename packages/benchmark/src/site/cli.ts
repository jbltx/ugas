// pnpm bench:site --results <dir> --out <dir> [--preview] [--viewer <relative path>] [--allow-empty] [--full-detail] [--archives <https URL>]
// Exit status: 0 when the site was published (a cleanup warning after that goes to stderr), 2 on a usage error or a refusal (nothing written), 1 on an unexpected error.
import { buildSite, parseArchivesUrl, SiteError } from './build.ts';
import { parseViewerPath } from './viewer.ts';

const USAGE = 'usage: pnpm bench:site --results <dir> --out <dir> [--preview] [--viewer <relative URL path>] [--allow-empty] [--full-detail] [--archives <https URL>]\n  --results is the results root written by bench run --out: runs are read at <batch>/<task>/<n>/record.json\n  --allow-empty builds a site that says no result is published yet when --results holds no record; without it that is refused\n  --full-detail keeps charts and replays for every run; by default only failed runs and one passing run per task keep them\n  --archives links the run pages to where the complete published archives are';

function parse(argv: string[]): { results: string; out: string; preview: boolean; viewer: string | null; allowEmpty: boolean; fullDetail: boolean; archives: string | null } {
  let results: string | null = null;
  let out: string | null = null;
  let preview = false;
  let viewer: string | null = null;
  let allowEmpty = false;
  let fullDetail = false;
  let archives: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const value = () => { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) throw new SiteError(`${a} needs a value\n${USAGE}`); i += 1; return v; };
    if (a === '--results') results = value();
    else if (a === '--out') out = value();
    else if (a === '--viewer') viewer = parseViewerPath(value());
    else if (a === '--preview') preview = true;
    else if (a === '--allow-empty') allowEmpty = true;
    else if (a === '--full-detail') fullDetail = true;
    else if (a === '--archives') archives = parseArchivesUrl(value());
    else throw new SiteError(`unknown argument ${JSON.stringify(a)}\n${USAGE}`);
  }
  if (results === null || out === null) throw new SiteError(USAGE);
  return { results, out, preview, viewer, allowEmpty, fullDetail, archives };
}

let status = 0;
try {
  for (const line of buildSite(parse(process.argv.slice(2)))) (line.startsWith('warning:') ? console.error : console.log)(line);
} catch (e) {
  const known = e instanceof SiteError || (e instanceof Error && e.message.startsWith('--viewer'));
  console.error(`bench:site: ${e instanceof Error ? e.message : String(e)}`);
  status = known ? 2 : 1;
}
process.exitCode = status;
