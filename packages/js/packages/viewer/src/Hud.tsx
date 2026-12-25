import { useSyncExternalStore } from 'react';
import type { ViewerPort } from '@ugas/runtime';
import { cueColor, type CueFeed } from './cues.ts';

const f = (n: number) => n.toFixed(2);
const v = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export function Hud({ port, feed, game }: { port: ViewerPort; feed: CueFeed; game: string }) {
  const s = useSyncExternalStore((l) => port.subscribe(l), () => port.getSnapshot());
  const cues = useSyncExternalStore((l) => feed.subscribe(l), () => feed.recent());
  return (
    <div className="hud">
      <h1>{game} / {s.scene}</h1>
      <div className="muted">tick {s.tick} · t {f(s.time)}s</div>
      {s.actionSets.length > 0 && <div className="muted">action sets {s.actionSets.join(', ')}</div>}
      {s.refusedBindings.length > 0 && <div className="muted">refused bindings {s.refusedBindings.map((r) => `${r.set}${r.action === undefined ? "" : `/${r.action}`} (${r.code})`).join(', ')}</div>}
      {s.instances.map((i) => (
        <div key={i.id} className={i.controlled ? 'inst controlled' : 'inst'}>
          <div>{i.controlled ? '▶ ' : ''}{i.id} <span className="muted">({i.controller}{i.team !== null && `, team ${i.team}`})</span></div>
          <div className="muted">pos {i.position ? i.position.map(f).join(', ') : '-'}</div>
          {Object.keys(i.attributes).length > 0 && (
            <div>
              {Object.entries(i.attributes).map(([k, cur]) => {
                const base = i.base[k];
                return (
                  <span key={k} className="attr">
                    {k} {v(cur)}
                    {base !== undefined && base !== cur && <span className="base"> (base {v(base)})</span>}
                  </span>
                );
              })}
            </div>
          )}
          {i.tags.length > 0 && <div className="muted">tags {i.tags.join(' ')}</div>}
          {i.effects.length > 0 && <div className="muted">effects {i.effects.join(', ')}</div>}
          {i.abilities.length > 0 && (
            <div>
              {i.abilities.map((a, n) => (
                <span key={n} className={a.active ? 'attr active' : 'attr'}>
                  {a.active ? '● ' : ''}{a.ability}{a.inputId !== undefined && <span className="base"> [{a.inputId}]</span>}
                </span>
              ))}
            </div>
          )}
          {i.regions.length > 0 && <div className="muted">in {i.regions.join(', ')}</div>}
        </div>
      ))}
      {cues.length > 0 && (
        <div className="cues">
          <div className="muted">cues</div>
          {cues.map((c, n) => (
            <div key={n} className="cue">
              <span style={{ color: cueColor(c.tag) }}>■</span> {c.tag} <span className="muted">{c.type} on {c.instance}{c.source !== null && ` from ${c.source}`} · L{c.level} · t {f(c.at)}s</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
