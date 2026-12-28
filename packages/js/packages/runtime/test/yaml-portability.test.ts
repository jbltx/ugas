// A port of the spec's scripts/test_check_yaml_portability.py (§1.3, "Data Formats").
import { describe, expect, test } from 'vitest';
import { loadGame } from '../src/game.ts';
import { checkYamlPortability } from '../src/yaml-portability.ts';

const check = (text: string) => checkYamlPortability(text, 't.yaml').map((i) => `${i.path}:${i.message}`);

const NOT_PORTABLE = [
  '010', '08', '1_0', '1_000.5', '1:30', '1:30.5', '0b1', '0o17', '-0x1F', '1e3', '1.5e3', '+.5',
  'yes', 'Yes', 'NO', 'on', 'Off', 'ON', 'y', 'Y', 'n', 'N',
  '2001-12-14', '2001-12-14t21:59:43.10-05:00', '=',
  'yEs', 'nO', 'oN', 'oFF', '00', '007', '-007', '+010', '0010.5', '00.5', '01e+2',
  '.inf', '-.Inf', '+.INF', '.nan', '.NaN',
];
const PORTABLE = [
  '0', '7', '-3', '+12', '100', '0.5', '-0.25', '1.0', '1.0e+3', '2.5E-2',
  '0x1F', 'true', 'False', 'TRUE', 'null', 'Null', '~', '-0', '0.0',
  '.INf', 'yess', 'none', 'online',
  'Damage', 'Faction.Enemy', 'Ability.Attack.Melee', 'x', 'In', 'Out',
];

describe('YAML portability (§1.3)', () => {
  test.each(NOT_PORTABLE)('value %s is flagged', (s) => {
    const errs = check(`value: ${s}\n`);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain('t.yaml:1:8');
  });
  test.each(PORTABLE)('value %s passes', (s) => expect(check(`value: ${s}\n`)).toEqual([]));

  test('key Y is flagged with its line', () => {
    const errs = check('points:\n  - {X: 1, Y: 2}\n');
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain("t.yaml:2:12: 'Y'");
  });
  test('merge key << is flagged', () => {
    const errs = check('base: &b {a: 1}\nother:\n  <<: *b\n');
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain('merge key');
  });
  test('<< as a plain value is flagged (PyYAML cannot read it)', () => {
    const errs = check("tags: ['<<', <<]\n");
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain(':1:14:');
  });
  test('quoted, tagged and block scalars pass', () => {
    expect(check("a: '010'\nb: \"yes\"\n'Y': 1\nc: !!str 1:30\nd: |\n  yes\n")).toEqual([]);
  });
  test('loadGame reports a non-portable scalar as an issue naming the file', () => {
    const { issues } = loadGame([{ path: 'bad.yaml', text: 'name: Health\ndefaultBaseValue: 010\n' }]);
    expect(issues.some((i) => i.path === 'bad.yaml' && i.message.includes("2:19: '010'"))).toBe(true);
  });
});
