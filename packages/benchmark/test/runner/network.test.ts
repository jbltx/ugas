import { describe, expect, it } from 'vitest';
import { addressProblem, capContacts, ContactTally, contacts, isHostName, MAX_TALLY_KEYS, loadAllowList, MAX_CONTACTS, parseAllowList, recordedHost, type ProxyLogEntry } from '../../src/runner/network.ts';

const list = (allow: unknown[]): string => JSON.stringify({ format: 1, allow });

describe('network allow list', () => {
  it('the repository file lists the model API and the spec site on 443, and hashes with LF line endings', () => {
    const l = loadAllowList();
    expect(l.entries.map((e) => `${e.host}:${e.port}`)).toEqual(['api.anthropic.com:443', 'ugas.jbltx.com:443']);
    const text = list([{ host: 'a.example', port: 443, reason: 'r' }]);
    expect(parseAllowList(text.replace(/,/g, ',\r\n')).sha256).toBe(parseAllowList(text.replace(/,/g, ',\n')).sha256);
  });

  it.each([
    ['a wildcard', { host: '*.example.com', port: 443, reason: 'r' }],
    ['an IP address', { host: '93.184.216.34', port: 443, reason: 'r' }],
    ['upper case', { host: 'Example.com', port: 443, reason: 'r' }],
    ['a trailing dot', { host: 'example.com.', port: 443, reason: 'r' }],
    ['another port', { host: 'example.com', port: 80, reason: 'r' }],
    ['no reason', { host: 'example.com', port: 443, reason: ' ' }],
    ['an extra key', { host: 'example.com', port: 443, reason: 'r', path: '/' }],
  ])('refuses %s', (_n, e) => {
    expect(() => parseAllowList(list([e]))).toThrow(/entry 1/);
  });

  it('refuses a duplicate and a file of another shape', () => {
    const e = { host: 'example.com', port: 443, reason: 'r' };
    expect(() => parseAllowList(list([e, e]))).toThrow(/twice/);
    expect(() => parseAllowList(JSON.stringify({ format: 2, allow: [] }))).toThrow();
  });

  it('takes only exact names', () => {
    expect(isHostName('ugas.jbltx.com')).toBe(true);
    for (const h of ['localhost', '127.1', '2130706433', 'a..b', '-a.com', 'a_b.com', '0x7f.1']) expect(isHostName(h)).toBe(false);
  });
});

describe('address check', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'nonsense'])('refuses %s', (a) => {
    expect(addressProblem(a)).not.toBeNull();
  });
  it.each(['8.8.8.8', '104.18.0.1', '2606:4700::1', '::ffff:8.8.8.8'])('takes the public address %s', (a) => {
    expect(addressProblem(a)).toBeNull();
  });
  // One address from every row of the table, with the label it must be refused under.
  it.each([
    ['0.1.2.3', 'unspecified'], ['10.0.0.1', 'private'], ['100.64.0.1', 'shared address space'], ['127.0.0.1', 'loopback'],
    ['169.254.1.1', 'link-local'], ['172.31.255.255', 'private'], ['192.0.0.8', 'IETF protocol assignments'], ['192.0.2.1', 'documentation'],
    ['192.31.196.1', 'AS112'], ['192.52.193.1', 'AMT'], ['192.88.99.1', '6to4 relay anycast'], ['192.168.0.1', 'private'],
    ['192.175.48.1', 'AS112'], ['198.18.0.1', 'benchmarking'], ['198.51.100.1', 'documentation'], ['203.0.113.1', 'documentation'],
    ['224.0.0.1', 'multicast'], ['240.0.0.1', 'reserved'], ['255.255.255.255', 'broadcast'],
    ['::', 'unspecified'], ['::1', 'loopback'], ['::ffff:10.0.0.1', 'IPv4-mapped private'], ['::10.0.0.1', 'IPv4-compatible private'],
    ['::ffff:0:10.0.0.1', 'IPv4-translated private'], ['64:ff9b::7f00:1', 'NAT64 loopback'], ['64:ff9b:1::1', 'local-use NAT64'],
    ['100::1', 'discard-only'], ['2001::ffff:ffff:80ff:fffe', 'Teredo loopback'], ['2001:2::1', 'benchmarking'], ['2001:db8::1', 'documentation'],
    ['2001:10::1', 'ORCHID'], ['2001:20::1', 'ORCHIDv2'], ['2002:c0a8:101::1', '6to4 private'], ['3fff::1', 'documentation'],
    ['5f00::1', 'SRv6 SIDs'], ['fc00::1', 'unique local'], ['fd12::1', 'unique local'], ['fe80::1', 'link-local'], ['fec0::1', 'site-local'],
    ['ff02::1', 'multicast'], ['4000::1', 'not global unicast'],
  ])('refuses the table row of %s as %s', (a, label) => {
    expect(addressProblem(a)).toBe(label);
  });
  it.each([
    ['::FFFF:127.0.0.1', 'IPv4-mapped loopback'], ['0:0:0:0:0:ffff:7f00:1', 'IPv4-mapped loopback'], ['0000:0000::0001', 'loopback'],
    ['[::1]', 'loopback'], ['fe80::1%en0', 'link-local'], ['[fe80::1%25en0]', 'link-local'], ['2002:7f00:1::', '6to4 loopback'],
    ['2001:0:4136:e378:8000:63bf:80ff:fffe', 'Teredo loopback'],
    ['127.000.000.001', 'not an IP address'], ['0177.0.0.1', 'not an IP address'], ['::ffff:0177.0.0.1', 'not an IP address'],
    ['2130706433', 'not an IP address'], ['127.1', 'not an IP address'], ['0x7f.0.0.1', 'not an IP address'], ['1::2::3', 'not an IP address'],
    ['12345::1', 'not an IP address'], ['', 'not an IP address'], ['[8.8.8.8]', 'not an IP address'],
  ])('reads the spelling %s by its number: %s', (a, label) => {
    expect(addressProblem(a)).toBe(label);
  });
  // Written out by hand from the IANA special-purpose registries, not from the table: each must be refused.
  it.each([
    '2001:1::1', '2001:1::2', '2001:1::3', '2001:1::4', '2001:2::1', '2001:2:0:ffff::1', '2001:3::1', '2001:3:ffff::1',
    '2001:4:112::1', '2001:4:112:ffff::1', '2001:4::1', '2001:5::1', '2001:10::1', '2001:1f::1', '2001:20::1', '2001:2f::1',
    '2001:30::1', '2001:3f::1', '2001:40::1', '2001:1ff:ffff::1', '2001:db8::1', '2001:db8:ffff::1', '2620:4f:8000::1',
    '2620:4f:8000:ffff::1', '3fff::1', '3fff:fff::1', '5f00::1', '64:ff9b::a00:1', '64:ff9b:1::1', '100::1', '100:0:0:1::1',
    '::ffff:192.168.0.1', '::192.168.0.1', 'fc00::1', 'fe80::1', 'ff00::1',
  ])('refuses the special-purpose IPv6 address %s', (a) => {
    expect(addressProblem(a)).not.toBeNull();
  });
  it.each([
    ['2001:3::1', 'AMT'], ['2001:4:112::1', 'AS112'], ['2620:4f:8000::1', 'AS112'], ['2001:1::1', 'PCP anycast'],
    ['2001:1::2', 'TURN anycast'], ['2001:1::3', 'DNS-SD SRP anycast'], ['2001:30::1', 'drone remote ID'],
    ['2001:5::1', 'IETF protocol assignments'], ['100:0:0:1::1', 'dummy prefix'],
  ])('names the range of %s: %s', (a, label) => {
    expect(addressProblem(a)).toBe(label);
  });
  // Ordinary global unicast just outside the new ranges stays allowed.
  it.each(['2001:200::1', '2001:4860::8888', '2620:4f:7fff:ffff::1', '2620:4f:8001::1', '2620:fe::fe', '2001:dbb::1', '2003::1', '3ffe:1000::1'])('takes the neighbouring global address %s', (a) => {
    expect(addressProblem(a)).toBeNull();
  });
  it.each([
    '0.0.0.1', '10.255.255.255', '100.127.255.255', '127.255.255.255', '169.254.255.255', '172.31.0.1', '192.0.0.9', '192.0.0.170',
    '192.0.2.255', '192.31.196.255', '192.52.193.255', '192.88.99.255', '192.168.255.255', '192.175.48.255', '198.19.255.255',
    '198.51.100.255', '203.0.113.255', '239.255.255.255', '255.255.255.254',
  ])('refuses the special-purpose IPv4 address %s', (a) => {
    expect(addressProblem(a)).not.toBeNull();
  });
  it.each(['1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '192.0.1.1', '192.31.197.1', '192.52.192.1', '192.88.98.1', '192.175.49.1', '198.17.255.255', '198.20.0.1', '223.255.255.254'])('takes the neighbouring public IPv4 address %s', (a) => {
    expect(addressProblem(a)).toBeNull();
  });
  it.each(['2001:0:4136:e378:8000:63bf:f7f7:f7f7', '2002:808:808::1', '64:ff9b::808:808', '[2606:4700::1]', '2606:4700:0000::0001'])('takes the public address %s carried in another form', (a) => {
    expect(addressProblem(a)).toBeNull();
  });
  it('refuses an address assigned to this machine, whatever its spelling', () => {
    expect(addressProblem('8.8.4.4', ['8.8.4.4'])).toBe('this machine');
    expect(addressProblem('2606:4700:0:0::1', ['2606:4700::1'])).toBe('this machine');
    expect(addressProblem('::ffff:8.8.4.4', ['8.8.4.4'])).toBe('this machine');
    expect(addressProblem('2606:4700::2', ['2606:4700::1', 'fe80::1%en0', 'garbage'])).toBeNull();
  });
});

describe('recorded contacts', () => {
  const e = (host: string, verdict: 'allowed' | 'refused', up = 1): ProxyLogEntry => ({ host, port: 443, verdict, reason: 'x', bytes_up: up, bytes_down: 2 });
  it('never shows an IP address and keeps only clean names', () => {
    expect(recordedHost('127.0.0.1')).toBe('<ip literal>');
    expect(recordedHost('[::1]')).toBe('<ip literal>');
    expect(recordedHost('evil\nname')).toBe('<invalid>');
    expect(recordedHost('UGAS.jbltx.com')).toBe('ugas.jbltx.com');
  });
  it('folds the log per host, port and verdict, sorted, and caps the list', () => {
    expect(contacts([e('b.test', 'refused'), e('a.test', 'allowed', 3), e('a.test', 'allowed', 4)])).toEqual([
      { host: 'a.test', port: 443, verdict: 'allowed', count: 2, bytes_up: 7, bytes_down: 4 },
      { host: 'b.test', port: 443, verdict: 'refused', count: 1, bytes_up: 1, bytes_down: 2 },
    ]);
    const many = Array.from({ length: MAX_CONTACTS + 10 }, (_, i) => e(`h${String(i).padStart(3, '0')}.test`, 'refused'));
    const c = contacts(many);
    expect(c.length).toBe(MAX_CONTACTS);
    expect(c[c.length - 1]).toMatchObject({ host: '<other>', verdict: 'refused', count: 11 });
  });
  const hosts = (n: number, v: 'allowed' | 'refused', prefix = 'h'): ProxyLogEntry[] => Array.from({ length: n }, (_, i) => e(`${prefix}${String(i).padStart(3, '0')}.test`, v));
  it('never lists more than the cap, whatever the mix', () => {
    // Two allowed hosts and sixty refused ones: both verdicts overflow.
    const mixed = contacts([...hosts(2, 'allowed', 'z'), ...hosts(60, 'refused')]);
    expect(mixed.length).toBe(MAX_CONTACTS);
    expect(mixed.slice(-2)).toMatchObject([{ host: '<other>', verdict: 'allowed', count: 2 }, { host: '<other>', verdict: 'refused', count: 12 }]);
    expect(mixed.reduce((s, c) => s + c.count, 0)).toBe(62);
    expect(contacts(hosts(MAX_CONTACTS, 'refused'))).toHaveLength(MAX_CONTACTS);
    expect(contacts(hosts(MAX_CONTACTS, 'refused')).some((c) => c.host === '<other>')).toBe(false);
    const one = contacts(hosts(MAX_CONTACTS + 1, 'refused'));
    expect(one).toHaveLength(MAX_CONTACTS);
    expect(one[one.length - 1]).toMatchObject({ host: '<other>', verdict: 'refused', count: 2 });
    const oneMixed = contacts([...hosts(MAX_CONTACTS, 'refused'), e('zz.test', 'allowed')]);
    expect(oneMixed).toHaveLength(MAX_CONTACTS);
    expect(oneMixed.filter((c) => c.host === '<other>').map((c) => c.verdict)).toEqual(['allowed', 'refused']);
    for (let a = 0; a <= 70; a += 7) for (let r = 0; r <= 70; r += 7) {
      const c = contacts([...hosts(a, 'allowed', 'a'), ...hosts(r, 'refused', 'r')]);
      expect(c.length).toBe(Math.min(a + r, MAX_CONTACTS));
      expect(c.reduce((s, x) => s + x.count, 0)).toBe(a + r);
    }
  });
  it('counts into a bounded tally and folds its overflow into <other>', () => {
    const t = new ContactTally();
    for (let i = 0; i < MAX_TALLY_KEYS + 500; i += 1) t.bucket(`h${i}.test`, 443, i % 2 === 0 ? 'refused' : 'allowed').count += 1;
    const l = t.list();
    expect(l.length).toBe(MAX_TALLY_KEYS + 2);
    expect(l.filter((c) => c.host === '<other>').reduce((s, c) => s + c.count, 0)).toBe(500);
    const c = capContacts(l);
    expect(c).toHaveLength(MAX_CONTACTS);
    expect(c.filter((x) => x.host === '<other>')).toHaveLength(2);
    expect(c.reduce((s, x) => s + x.count, 0)).toBe(MAX_TALLY_KEYS + 500);
  });
});
