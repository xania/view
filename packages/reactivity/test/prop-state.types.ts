import {
  Lense,
  PropState,
  Sandbox,
  update,
  UpdateCommand,
  useState,
} from '../lib';

declare const sandbox: Sandbox;
const person = useState({
  firstName: 'Ada',
  address: { city: 'London', number: 1 },
});
const city = person.prop('address').prop('city');
const name: Lense<string> = person.prop('firstName');
const upper: Lense<string> = city.map((value) => value.toUpperCase());
const number: Lense<number> = person.prop('address').prop('number');
const status = useState<{ phase: 'open' | 'closed' }>({ phase: 'open' }).prop(
  'phase'
);
const phase: Lense<'open' | 'closed'> = status;
sandbox.update(status, 'closed');
// @ts-expect-error a literal union cannot widen to string
sandbox.update(status, 'unknown');
sandbox.update(city, 'Paris');
update(city, (value) => value.toUpperCase());
sandbox.update(useState<{ name?: string }>({}).prop('name'), undefined);
sandbox.update(person, undefined);

// @ts-expect-error unknown root key
person.prop('doesNotExist');
// @ts-expect-error unknown nested key
person.prop('address').prop('doesNotExist');
// @ts-expect-error city is a string
city.map((value) => value.toFixed());
// @ts-expect-error name is a string
sandbox.update(person.prop('firstName'), 1);
// @ts-expect-error city is a string
sandbox.update(city, 1);
// @ts-expect-error required properties cannot be cleared
sandbox.update(city, undefined);
// @ts-expect-error command updates must preserve required properties
update(city, undefined);
// @ts-expect-error wrong direct command value
update(city, 1);
// @ts-expect-error updater must return a string
update(city, (value) => value.length);
// @ts-expect-error constructor cannot widen the property type
new UpdateCommand(city, 1);
// @ts-expect-error derived properties have no writable path
sandbox.update(person.map((p) => p.address).prop('city'), 'Paris');

// @ts-expect-error property lenses cannot be created independently of the cache
new PropState(person, 'firstName');
