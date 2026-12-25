// The replay page (?replay=1 in dev, and the standalone replay.html): loads a saved grade result and steps through its run trace.
import { useCallback, useEffect, useRef, useState } from 'react';
import { buildReplay, diffPositions, positionAt, stateAt, summaryOf, type Change, type Replay } from './model.ts';

type Loaded = { ok: true; replay: Replay } | { ok: false; message: string } | null;

declare global {
  interface Window {
    ugasReplay?: {
      load(result: unknown): { ok: boolean; error?: string };
      length(): number;
      goto(i: number): number;
      next(): number;
      prev(): number;
      position(): number;
      state(): ReturnType<typeof stateAt>;
      summary(): ReturnType<typeof summaryOf> | null;
    };
  }
}

const fmt = (v: number | null) => (v === null ? '-' : String(+v.toFixed(6)));
const json = (v: unknown) => JSON.stringify(v);

export function ReplayPage() {
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [pos, setPos] = useState(0);
  const ref = useRef({ loaded, pos });
  ref.current = { loaded, pos };

  const load = useCallback((input: unknown) => {
    try {
      const replay = buildReplay(input);
      setLoaded({ ok: true, replay });
      setPos(0);
      ref.current = { loaded: { ok: true, replay }, pos: 0 };
      return { ok: true };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setLoaded({ ok: false, message });
      ref.current = { loaded: { ok: false, message }, pos: 0 };
      return { ok: false, error: message };
    }
  }, []);

  const length = () => { const l = ref.current.loaded; return l?.ok && l.replay.positions ? l.replay.positions.length : 0; };
  const go = useCallback((i: number) => {
    const n = length();
    const p = n ? Math.max(0, Math.min(n - 1, Math.trunc(i))) : 0;
    ref.current.pos = p;
    setPos(p);
    return p;
  }, []);

  useEffect(() => {
    window.ugasReplay = {
      load,
      length,
      goto: go,
      next: () => go(ref.current.pos + 1),
      prev: () => go(ref.current.pos - 1),
      position: () => ref.current.pos,
      state: () => { const l = ref.current.loaded; return l?.ok ? stateAt(l.replay, ref.current.pos) : null; },
      summary: () => { const l = ref.current.loaded; return l?.ok ? summaryOf(l.replay) : null; },
    };
    const url = new URLSearchParams(location.search).get('result');
    if (url) {
      fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status} ${r.statusText}`))))
        .then(load, (e: unknown) => setLoaded({ ok: false, message: `Cannot fetch ${url}: ${String(e)}` }));
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
      if (e.key === 'ArrowRight') { go(ref.current.pos + 1); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { go(ref.current.pos - 1); e.preventDefault(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [load, go]);

  const readFile = (f: File | undefined) => { if (f) f.text().then(load); };

  return (
    <div className="replay" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); readFile(e.dataTransfer.files[0]); }}>
      <div className="bar">
        <b>UGAS replay</b> <input type="file" accept=".json,application/json" onChange={(e) => readFile(e.target.files?.[0])} />
        <span className="muted"> or drop a grade result .json here</span>
        <span className="muted version">page built with runtime {__UGAS_VERSION__}
          {loaded?.ok && <>, result from {loaded.replay.result.runtime?.version ?? 'unknown'}{loaded.replay.result.runtime?.version !== __UGAS_VERSION__ && <span className="note"> (versions differ)</span>}</>}
        </span>
      </div>
      {!loaded && <p className="muted">No result loaded. Use the file input, drop a file, add ?result=&lt;url&gt;, or call window.ugasReplay.load(result).</p>}
      {loaded && !loaded.ok && <p className="error">Cannot load: {loaded.message}</p>}
      {loaded?.ok && <View replay={loaded.replay} pos={pos} go={go} />}
    </div>
  );
}

function View({ replay, pos, go }: { replay: Replay; pos: number; go: (i: number) => number }) {
  const r = replay.result;
  const ps = replay.positions;
  const many = !!r.trace?.initial_states;
  const rowRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => { rowRef.current?.scrollIntoView({ block: 'nearest' }); }, [pos]);
  return (
    <>
      <div className="header">
        <h1>{r.scenario} <span className={r.pass ? 'pass' : 'fail'}>{r.pass ? 'PASS' : 'FAIL'}</span> <span className="muted">{r.status}</span></h1>
        <div className="muted">{r.runtime?.name} {r.runtime?.version} · spec {r.runtime?.spec}</div>
        {r.error && <div className="error">{r.error.stage} / {r.error.code}: {r.error.message}</div>}
        {r.refusedGrants?.length > 0 && (
          <div>Refused grants: {r.refusedGrants.map((g, i) => <span key={i} className="attr">{g.controller || '(controller)'} {g.ability}: {g.code}</span>)}</div>
        )}
      </div>
      {!ps && <p className="note">This result was graded without <code>trace: true</code>: there are no events to step through.</p>}
      {ps && (
        <>
          <div className="controls">
            <button onClick={() => go(0)}>|&lt;</button>
            <button onClick={() => go(pos - 1)}>&lt;</button>
            <button onClick={() => go(pos + 1)}>&gt;</button>
            <button onClick={() => go(ps.length - 1)}>&gt;|</button>
            <input type="range" min={0} max={ps.length - 1} value={pos} onChange={(e) => go(+e.target.value)} />
            <span className="pos">position {pos} / {ps.length - 1} · {ps.length - 1} events · t = {fmt(ps[pos].at)}</span>
          </div>
          <div className="cols">
            <div className="events">
              <table>
                <thead><tr><th>#</th><th>at</th><th>event</th><th>effect / ability</th>{many && <th>controller</th>}<th>timeline</th></tr></thead>
                <tbody>
                  {ps.map((p) => (
                    <tr key={p.index} ref={p.index === pos ? rowRef : undefined} className={p.index === pos ? 'current' : ''} onClick={() => go(p.index)}>
                      <td>{p.index}</td><td>{fmt(p.at)}</td>
                      <td>{p.event ? (p.event.event === 'cue' ? `cue ${p.event.type ?? ''}` : p.event.event) : 'initial'}</td>
                      <td>{p.event?.event === 'cue' ? `${p.event.cue ?? ''} (${p.event.effect ?? ''})` : p.event?.effect ?? p.event?.ability ?? ''}</td>
                      {many && <td>{p.event?.controller ?? ''}</td>}
                      <td>{p.event?.timeline ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <States replay={replay} pos={pos} />
          </div>
        </>
      )}
      <Checks replay={replay} go={ps ? go : null} />
    </>
  );
}

function States({ replay, pos }: { replay: Replay; pos: number }) {
  const ps = replay.positions!;
  const p = ps[pos];
  const changes = diffPositions(ps[pos - 1] ?? null, p);
  const changed = (c: string, kind: Change['kind'], key: string) => changes.find((x) => x.controller === c && x.kind === kind && x.key === key);
  const cell = (c: string, kind: Change['kind'], key: string, v: number | undefined) => {
    const ch = changed(c, kind, key);
    return <td className={ch ? 'changed' : ''}>{fmt(v ?? null)}{ch && <span className="prev"> (was {fmt(ch.previous)})</span>}</td>;
  };
  return (
    <div className="states">
      {Object.entries(p.states).map(([c, s]) => {
        const attrs = [...new Set([...Object.keys(s.current), ...Object.keys(s.base)])].sort();
        const removedTags = changes.filter((x) => x.controller === c && x.kind === 'tags' && x.value === null);
        return (
          <div key={c} className="controller">
            <h2>{c === '' ? 'controller' : c}</h2>
            <table>
              <thead><tr><th>attribute</th><th>current</th><th>base</th></tr></thead>
              <tbody>{attrs.map((a) => <tr key={a}><td>{a}</td>{cell(c, 'current', a, s.current[a])}{cell(c, 'base', a, s.base[a])}</tr>)}</tbody>
            </table>
            <div className="tags">tags: {Object.keys(s.tags).length === 0 && removedTags.length === 0 && <span className="muted">none</span>}
              {Object.entries(s.tags).map(([t, n]) => {
                const ch = changed(c, 'tags', t);
                return <span key={t} className={`attr${ch ? ' changed' : ''}`}>{t} ×{n}{ch && <span className="prev"> (was {fmt(ch.previous)})</span>}</span>;
              })}
              {removedTags.map((x) => <span key={x.key} className="attr changed">{x.key} removed<span className="prev"> (was ×{fmt(x.previous)})</span></span>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Checks({ replay, go }: { replay: Replay; go: ((i: number) => number) | null }) {
  const r = replay.result;
  return (
    <div className="checks">
      <h2>Checks</h2>
      {r.checks.length === 0 && <p className="muted">none</p>}
      <table>
        <thead><tr><th>#</th><th>check</th><th>result</th><th>time</th><th>expected</th><th>observed</th><th>diffs</th></tr></thead>
        <tbody>
          {r.checks.map((c, i) => {
            const t = replay.checkTimes[i];
            return (
              <tr key={i}>
                <td>{c.index}</td><td>{c.check}</td>
                <td className={c.pass ? 'pass' : 'fail'}>{c.pass ? 'pass' : 'fail'}</td>
                <td>{t === null ? '-' : go && replay.positions
                  ? <button title="Go to the last event at or before this time" onClick={() => go(positionAt(replay.positions!, t))}>t = {fmt(t)}</button>
                  : `t = ${fmt(t)}`}</td>
                <td><code>{json(c.expected)}</code></td>
                <td><code>{json(c.observed)}</code></td>
                <td>{c.diffs.map((d, k) => <div key={k}><code>{d.path}: {json(d.expected)} ≠ {json(d.observed)}</code></div>)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
