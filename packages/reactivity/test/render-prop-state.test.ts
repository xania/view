import { describe, expect, it } from 'vitest';
import {
  ForEach,
  If,
  JsonAutomaton,
  PropState,
  render,
  resolveRootState,
  update,
  useState,
} from '../lib';

function createPerson() {
  return useState({
    firstName: 'Ada',
    lastName: 'Lovelace',
    address: { city: 'London', number: 1 },
  });
}

describe('property lenses', () => {
  it('canonicalizes every step by parent identity and key', () => {
    const person = createPerson();
    const address = person.prop('address');
    const city = address.prop('city');
    expect(address).toBeInstanceOf(PropState);
    expect(person.prop('address')).toBe(address);
    expect(person.prop('address').prop('city')).toBe(city);
    expect(person.prop('address').prop('city').key).toBe(city.key);
    expect(address.prop('number')).not.toBe(city);
    expect(address.prop('number').key).not.toBe(city.key);
    expect(createPerson().prop('address').prop('city')).not.toBe(city);
    expect(resolveRootState(city)).toBe(person);
  });

  it('updates independent bindings and parent observers without running siblings', async () => {
    const person = createPerson();
    let lastReads = 0;
    const root: any[] = [];
    const sandbox = await render(
      [
        person.prop('firstName'),
        { name: person.prop('firstName') },
        person.prop('lastName').map((name) => {
          lastReads++;
          return name;
        }),
        person.map((p) => p.firstName + ' ' + p.lastName),
      ],
      new JsonAutomaton(root)
    );
    expect(lastReads).toBe(1);
    sandbox.update(person.prop('firstName'), 'Alice');
    expect(root).toEqual([
      ['Alice', { name: 'Alice' }, 'Lovelace', 'Alice Lovelace'],
    ]);
    expect(lastReads).toBe(1);

    sandbox.process(update(person, (p) => ({ ...p, lastName: 'Smith' })));
    expect(root).toEqual([
      ['Alice', { name: 'Alice' }, 'Smith', 'Alice Smith'],
    ]);
    expect(lastReads).toBe(2);
  });

  it('keeps nested writes local to the path and sandbox', async () => {
    const person = createPerson();
    const address = person.prop('address');
    const city = address.prop('city');
    const siblings: string[] = [];
    const view = [
      person.prop('firstName').map((name) => {
        siblings.push('name');
        return name;
      }),
      address.prop('number').map((n) => {
        siblings.push('number');
        return n;
      }),
      city,
      city.map((value) => value.toUpperCase()),
      address.map((a) => a.city),
      person,
    ];
    const root: any[] = [];
    const sandbox = await render(view, new JsonAutomaton(root));
    siblings.length = 0;
    sandbox.update(person.prop('address').prop('city'), 'Paris');
    await sandbox.process(
      update(city, (value) => Promise.resolve(value + '!'))
    );
    expect(siblings).toEqual([]);
    expect(root[0].slice(0, 5)).toEqual([
      'Ada',
      1,
      'Paris!',
      'PARIS!',
      'Paris!',
    ]);
    expect(root[0][5].address).toEqual({ city: 'Paris!', number: 1 });

    sandbox.update(address, { city: 'Rome', number: 2 });
    expect(siblings).toEqual(['number']);
    expect(root[0].slice(0, 5)).toEqual(['Ada', 2, 'Rome', 'ROME', 'Rome']);
    const other: any[] = [];
    await render(person, new JsonAutomaton(other));
    expect(other[0].address).toEqual({ city: 'London', number: 1 });
  });

  it('reads promised roots and properties after transformations', async () => {
    const state = useState(Promise.resolve({ address: { city: 'London' } }));
    const city = state.prop('address').prop('city');
    const root: any[] = [];
    const sandbox = await render(
      state.map((value) => value.address).prop('city'),
      new JsonAutomaton(root)
    );
    await sandbox.update(city, 'Paris');
    expect(root).toEqual(['Paris']);
  });

  it('routes property dependencies through conditions and item frames', async () => {
    const state = useState({ show: true, people: [{ name: 'Ada' }] });
    const root: any[] = [];
    const sandbox = await render(
      If(
        state.prop('show'),
        ForEach(state.prop('people'), (p) => p.prop('name'))
      ),
      new JsonAutomaton(root)
    );
    expect(root).toEqual(['Ada']);
    sandbox.update(state.prop('show'), false);
    sandbox.update(state.prop('people'), [{ name: 'Grace' }]);
    expect(root).toEqual([]);
    sandbox.update(state.prop('show'), true);
    expect(root).toEqual(['Grace']);
  });

  it('uses the initial object after an undefined root reset', async () => {
    const person = createPerson();
    const city = person.prop('address').prop('city');
    const root: any[] = [];
    const sandbox = await render([city, person], new JsonAutomaton(root));
    sandbox.update(person, {
      firstName: 'Grace',
      lastName: 'Hopper',
      address: { city: 'New York', number: 2 },
    });
    sandbox.update(person, undefined);
    expect(root[0][0]).toBe('London');
    sandbox.process(update(city, (value) => value + '!'));
    expect(root[0][0]).toBe('London!');
    expect(root[0][1]).toEqual({
      firstName: 'Ada',
      lastName: 'Lovelace',
      address: { city: 'London!', number: 1 },
    });
  });

  it('uses a promised initial object after resetting its root', async () => {
    const person = useState(Promise.resolve({ name: 'Ada' }));
    const name = person.prop('name');
    const root: any[] = [];
    const sandbox = await render(name, new JsonAutomaton(root));
    sandbox.update(person, { name: 'Grace' });
    await sandbox.update(person, undefined);
    await sandbox.process(
      update(name, (value) => Promise.resolve(value + '!'))
    );
    expect(root).toEqual(['Ada!']);
  });

  it('supplies actual null and undefined property values to updaters', async () => {
    const state = useState<{ name: string | null; nickname?: string }>({
      name: null,
    });
    const root: any[] = [];
    const name = state.prop('name');
    const nickname = state.prop('nickname');
    const sandbox = await render([name, nickname], new JsonAutomaton(root));
    const seen: unknown[] = [];
    await sandbox.process(
      update(name, (value) => {
        seen.push(value);
        return Promise.resolve(value ?? 'Alice');
      })
    );
    sandbox.process(
      update(nickname, (value) => {
        seen.push(value);
        return value ?? 'Al';
      })
    );
    expect(seen).toEqual([null, undefined]);
    expect(root).toEqual([['Alice', 'Al']]);
  });

  it('invalidates changed array indices and length, not unaffected siblings', async () => {
    const state = useState({
      items: [{ name: 'A' }, { name: 'B' }],
      caption: 'List',
    });
    const items = state.prop('items');
    const len = items.prop('length');
    const first = items.prop(0).prop('name');
    const second = items.prop(1).prop('name');
    let firstReads = 0;
    let captionReads = 0;
    let secondReads = 0;
    const view = [
      len,
      first.map((value) => {
        firstReads++;
        return value;
      }),
      second.map((value) => {
        secondReads++;
        return value;
      }),
      items.prop(2).prop('name'),
      state.prop('caption').map((value) => {
        captionReads++;
        return value;
      }),
    ];
    const root: any[] = [];
    const sandbox = await render(view, new JsonAutomaton(root));
    sandbox.update(len, 1);
    expect(root).toEqual([[1, 'A', undefined, undefined, 'List']]);
    expect([firstReads, captionReads, secondReads]).toEqual([1, 1, 2]);
    sandbox.update(items.prop(2), { name: 'C' });
    expect(root).toEqual([[3, 'A', undefined, 'C', 'List']]);
    expect([firstReads, captionReads, secondReads]).toEqual([1, 1, 2]);
    sandbox.update(items.prop(0).prop('name'), 'AA');
    expect(root).toEqual([[3, 'AA', undefined, 'C', 'List']]);
    expect([firstReads, captionReads]).toEqual([2, 1]);
  });

  it('cannot construct an uncached property declaration at runtime', () => {
    const person = createPerson();
    expect(() => new (PropState as any)(person, 'firstName')).toThrow(
      'canonical PropState'
    );
    const tuple = useState<[string, number]>(['A', 1]);
    expect(tuple.prop(0)).toBe(tuple.prop('0'));
  });
});
