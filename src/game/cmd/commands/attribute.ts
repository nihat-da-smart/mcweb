// /attribute, as AttributeCommand runs it: the value, base value and modifiers of an attribute of a living thing.
import { command, javaDouble, type Cmd } from '../engine';
import { getEntity, type Selector } from '../selector';
import { attributeInfo, kindBase, sanitize, type Attrs } from '../../attributes';
import { Mob } from '../../mobs/entity';
import type { Ent } from '../ents';

/** a living thing as the command sees it: its kind, its own part of its attributes, what it has them at now */
interface Living { kind: string; attrs: Attrs; base(id: string): number; value(id: string): number; changed(): void }
const short = (id: string) => id.replace(/^minecraft:/, '');
/** getAttributeDescription: the attribute's name */
const named = (c: Cmd, id: string) => c.tr(attributeInfo(id)?.key ?? 'attribute.name.' + short(id));
/** (int)(value * scale) */
const toInt = (v: number) => (v !== v ? 0 : v >= 2147483647 ? 2147483647 : v <= -2147483648 ? -2147483648 : Math.trunc(v));

/** getLivingEntity: the player and the mobs (armour stands and mannequins with them); anything else is refused */
function livingOf(c: Cmd, e: Ent): Living {
  const g = c.g;
  if (e.isPlayer) {
    const sv = g.survival, p = g.player;
    return {
      kind: 'player', attrs: sv.attrs, changed: () => {},
      base: (id) => sv.attrs.base.get(id) ?? kindBase('player', id) ?? 0,
      value: (id) => {
        const b = kindBase('player', id) ?? attributeInfo(id)?.default ?? 0;
        // (the walking speed with what sprinting and the speed effects add: their modifiers)
        if (id === 'movement_speed') { const v = sv.attribute(id, b); return sanitize(id, (p.sprinting ? v * 1.3 : v) * p.effectSpeed()); }
        return sv.attribute(id, b);
      },
    };
  }
  const m = e.ref instanceof Mob ? e.ref : null;
  if (!m) throw c.fail('commands.attribute.failed.entity', e.display());
  return { kind: m.def.type, attrs: m.attrs, changed: () => m.saveAttrs(), base: (id) => m.attrBase(id) ?? 0, value: (id) => m.attrValue(id) };
}
/** getEntityWithAttribute: a living thing whose kind has the attribute */
function withAttribute(c: Cmd, id: string): { e: Ent; l: Living; id: string } {
  const e = getEntity(c.get<Selector>('target'), c.src), l = livingOf(c, e), a = short(id);
  if (kindBase(l.kind, a) === undefined) throw c.fail('commands.attribute.failed.no_attribute', e.display(), named(c, a));
  return { e, l, id: a };
}

function getValue(c: Cmd, scale: number): number {
  const { e, l, id } = withAttribute(c, c.get<string>('attribute')), v = l.value(id);
  c.ok('commands.attribute.value.get.success', false, named(c, id), e.display(), javaDouble(v));
  return toInt(v * scale);
}
command('attribute target attribute get', (c) => getValue(c, 1));
command('attribute target attribute get scale', (c) => getValue(c, c.get<number>('scale')));

function getBase(c: Cmd, scale: number): number {
  const { e, l, id } = withAttribute(c, c.get<string>('attribute')), v = l.base(id);
  c.ok('commands.attribute.base_value.get.success', false, named(c, id), e.display(), javaDouble(v));
  return toInt(v * scale);
}
command('attribute target attribute base get', (c) => getBase(c, 1));
command('attribute target attribute base get scale', (c) => getBase(c, c.get<number>('scale')));
command('attribute target attribute base set value', (c) => {
  const { e, l, id } = withAttribute(c, c.get<string>('attribute')), v = c.get<number>('value');
  l.attrs.base.set(id, v); l.changed();
  c.ok('commands.attribute.base_value.set.success', false, named(c, id), e.display(), javaDouble(v));
  return 1;
});
command('attribute target attribute base reset', (c) => {
  // (AttributeMap.resetBaseValue: back to its kind's, even where the game had set one of its own, a slime's by its size)
  const { e, l, id } = withAttribute(c, c.get<string>('attribute')), d = kindBase(l.kind, id)!;
  l.attrs.base.delete(id); if (l.base(id) !== d) l.attrs.base.set(id, d); l.changed();
  c.ok('commands.attribute.base_value.reset.success', false, named(c, id), e.display(), javaDouble(d));
  return 1;
});

for (const op of ['add_value', 'add_multiplied_base', 'add_multiplied_total']) command(`attribute target attribute modifier add id value ${op}`, (c) => {
  const { e, l, id } = withAttribute(c, c.get<string>('attribute')), mod = c.get<string>('id');
  if (l.attrs.has(id, mod)) throw c.fail('commands.attribute.failed.modifier_already_present', mod, named(c, id), e.display());
  l.attrs.add(id, mod, { amount: c.get<number>('value'), operation: op }); l.changed();
  c.ok('commands.attribute.modifier.add.success', false, mod, named(c, id), e.display());
  return 1;
});
command('attribute target attribute modifier remove id', (c) => {
  const { e, l, id } = withAttribute(c, c.get<string>('attribute')), mod = c.get<string>('id');
  if (!l.attrs.remove(id, mod)) throw c.fail('commands.attribute.failed.no_modifier', named(c, id), e.display(), mod);
  l.changed();
  c.ok('commands.attribute.modifier.remove.success', false, mod, named(c, id), e.display());
  return 1;
});
function modifierValue(c: Cmd, scale: number): number {
  const { e, l, id } = withAttribute(c, c.get<string>('attribute')), mod = c.get<string>('id'), m = l.attrs.mods.get(id)?.get(mod);
  if (!m) throw c.fail('commands.attribute.failed.no_modifier', named(c, id), e.display(), mod);
  c.ok('commands.attribute.modifier.value.get.success', false, mod, named(c, id), e.display(), javaDouble(m.amount));
  return toInt(m.amount * scale);
}
command('attribute target attribute modifier value get id', (c) => modifierValue(c, 1));
command('attribute target attribute modifier value get id scale', (c) => modifierValue(c, c.get<number>('scale')));
