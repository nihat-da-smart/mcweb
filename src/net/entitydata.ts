// Entity data on the wire (ClientboundSetEntityDataPacket, SynchedEntityData.DataValue): a list of values, each its
// index, its serializer's id (EntityDataSerializers, in the order net.json lists them) and the value in that serializer's
// stream codec, until the index 255. Values are read into plain values: numbers, strings, booleans, arrays for positions,
// rotations and vectors, names for enums and registry entries, item stacks as the port keeps them, text as components.
import type { Reader } from './buf';
import { readTag } from './nbt';
import { nbtJson } from './proto';
import type { StackReader, IdNames } from './items';

const DYES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
/** Pose by its id */
export const POSES = ['standing', 'fall_flying', 'sleeping', 'swimming', 'spin_attack', 'crouching', 'long_jumping', 'dying', 'croaking', 'using_tongue', 'sitting', 'roaring', 'sniffing', 'emerging', 'digging', 'sliding', 'shooting', 'inhaling'];
const SNIFFER_STATES = ['idling', 'feeling_happy', 'scenting', 'sniffing', 'searching', 'digging', 'rising'];
const ARMADILLO_STATES = ['idle', 'rolling', 'scared', 'unrolling'];
const COPPER_GOLEM_STATES = ['idle', 'getting_item', 'getting_no_item', 'dropping_item', 'dropping_no_item'];
const WEATHER_STATES = ['unaffected', 'exposed', 'weathered', 'oxidized'];
/** the particle types that carry options, and how (ParticleTypes: each type's stream codec) */
const PARTICLE_OPTIONS: Record<string, string> = {
  block: 'state', block_marker: 'state', falling_dust: 'state', dust_pillar: 'state', block_crumble: 'state',
  geyser: 'int', geyser_plume: 'int', geyser_base: 'int_float', geyser_poof: 'int_float',
  dragon_breath: 'float', sculk_charge: 'float', dust: 'int_float', dust_color_transition: 'int_int_float',
  // (26.4: WaterCurrentDownParticleOptions.radius, BubbleColumnUpParticleOptions.popChance)
  current_down: 'float', bubble_column_up: 'float',
  effect: 'int_float', instant_effect: 'int_float', entity_effect: 'int', tinted_leaves: 'int', flash: 'int',
  item: 'item', vibration: 'vibration', trail: 'trail', shriek: 'varint',
};

/** a particle with its options (ParticleTypes.STREAM_CODEC) */
export interface Particle { type: string; state?: number; color?: number; toColor?: number; scale?: number; power?: number; item?: unknown; target?: number[]; entity?: number; duration?: number; delay?: number; water?: number; roll?: number }

/** the reader of the values: the registries' names, item stacks, the server's own registries */
export interface DataContext { ids: IdNames; stacks: StackReader; synced(registry: string, id: number): string }

export function readParticle(r: Reader, ctx: DataContext): Particle {
  const type = ctx.ids.name('particle_type', r.varInt()), p: Particle = { type };
  switch (PARTICLE_OPTIONS[type]) {
    case 'state': p.state = r.varInt(); break;
    case 'int': if (type === 'geyser' || type === 'geyser_plume') p.water = r.i32(); else p.color = r.i32(); break;
    case 'int_float': if (type === 'geyser_base' || type === 'geyser_poof') { p.water = r.i32(); p.power = r.f32(); } else { p.color = r.i32(); if (type === 'dust') p.scale = r.f32(); else p.power = r.f32(); } break;
    case 'int_int_float': p.color = r.i32(); p.toColor = r.i32(); p.scale = r.f32(); break;
    case 'float': if (type === 'sculk_charge') p.roll = r.f32(); else p.power = r.f32(); break;
    case 'item': p.item = ctx.stacks.template(r); break;
    case 'vibration': {
      // PositionSource: a block's position or an entity's id and the height on it
      const src = ctx.ids.name('position_source_type', r.varInt());
      if (src === 'block') p.target = r.pos(); else { p.entity = r.varInt(); r.f32(); }
      p.duration = r.varInt();
      break;
    }
    case 'trail': p.target = [r.f64(), r.f64(), r.f64()]; p.color = r.i32(); p.duration = r.varInt(); break;
    case 'varint': p.delay = r.varInt(); break;
  }
  return p;
}

/** ResolvableProfile.STREAM_CODEC: a whole profile or a partial one, and the skin it is drawn in */
export interface Profile { name?: string; id?: string; properties: [string, string][]; texture?: string; cape?: string; elytra?: string; model?: 'slim' | 'wide' }
export function readProfile(r: Reader): Profile {
  const p: Profile = { properties: [] };
  const props = () => { const n = r.varInt(); for (let i = 0; i < n; i++) { const k = r.str(64), v = r.str(32767); r.opt(() => r.str(1024)); p.properties.push([k, v]); } };
  if (r.bool()) { p.id = r.uuid(); p.name = r.str(16); props(); }
  else { p.name = r.opt(() => r.str(16)) ?? undefined; p.id = r.opt(() => r.uuid()) ?? undefined; props(); }
  // PlayerSkin.Patch: the body, cape and elytra textures, the model
  const body = r.opt(() => r.id()), cape = r.opt(() => r.id()), elytra = r.opt(() => r.id());
  const slim = r.opt(() => r.bool());
  if (body) p.texture = body;
  if (cape) p.cape = cape;
  if (elytra) p.elytra = elytra;
  if (slim !== null) p.model = slim ? 'slim' : 'wide';
  return p;
}

/** one value in the stream codec of the serializer named */
export function readValue(r: Reader, ser: string, ctx: DataContext): unknown {
  switch (ser) {
    case 'byte': return r.u8();
    case 'int': return r.varInt();
    case 'long': return Number(r.varLong());
    case 'float': return r.f32();
    case 'string': return r.str();
    case 'component': return nbtJson(readTag(r));
    case 'optional_component': return r.bool() ? nbtJson(readTag(r)) : null;
    case 'item_stack': return ctx.stacks.optional(r);
    case 'boolean': return r.bool();
    case 'rotations': return [r.f32(), r.f32(), r.f32()];
    case 'block_pos': return r.pos();
    case 'optional_block_pos': return r.opt(() => r.pos());
    case 'direction': return r.varInt();
    case 'optional_living_entity_reference': return r.opt(() => r.uuid());
    case 'block_state': return r.varInt();
    case 'optional_block_state': { const s = r.varInt(); return s === 0 ? null : s; }
    case 'particle': return readParticle(r, ctx);
    case 'particles': return r.list(() => readParticle(r, ctx));
    case 'villager_data': return { type: ctx.ids.name('villager_type', r.varInt()), profession: ctx.ids.name('villager_profession', r.varInt()), level: r.varInt() };
    case 'optional_unsigned_int': { const v = r.varInt(); return v === 0 ? null : v - 1; }
    case 'pose': return POSES[r.varInt()] ?? 'standing';
    case 'cat_variant': case 'cat_sound_variant': case 'cow_variant': case 'cow_sound_variant': case 'wolf_variant': case 'wolf_sound_variant':
    case 'frog_variant': case 'pig_variant': case 'pig_sound_variant': case 'chicken_variant': case 'chicken_sound_variant': case 'zombie_nautilus_variant':
      return ctx.synced(ser, r.varInt());
    case 'painting_variant': {
      const id = r.varInt();
      if (id !== 0) return ctx.synced('painting_variant', id - 1);
      // a variant given whole: its size and picture
      const w = r.varInt(), h = r.varInt(), asset = r.id(); r.opt(() => readTag(r)); r.opt(() => readTag(r));
      return { width: w, height: h, asset };
    }
    case 'sniffer_state': return SNIFFER_STATES[r.varInt()] ?? 'idling';
    case 'armadillo_state': return ARMADILLO_STATES[r.varInt()] ?? 'idle';
    case 'copper_golem_state': return COPPER_GOLEM_STATES[r.varInt()] ?? 'idle';
    case 'weathering_copper_state': return WEATHER_STATES[r.varInt()] ?? 'unaffected';
    case 'vector3': return [r.f32(), r.f32(), r.f32()];
    case 'quaternion': return [r.f32(), r.f32(), r.f32(), r.f32()];
    case 'resolvable_profile': return readProfile(r);
    case 'humanoid_arm': return r.varInt();
    case 'dye_color': return DYES[r.varInt()] ?? 'white';
    default: throw new Error('unknown entity data serializer ' + ser);
  }
}

/** ClientboundSetEntityDataPacket.unpack: index, serializer and value until 255 */
export function readDataValues(r: Reader, serializers: string[], ctx: DataContext): [number, unknown][] {
  const out: [number, unknown][] = [];
  for (;;) {
    const index = r.u8(); if (index === 255) break;
    const sid = r.varInt(), ser = serializers[sid];
    if (ser === undefined) throw new Error('unknown entity data serializer id ' + sid);
    out.push([index, readValue(r, ser, ctx)]);
  }
  return out;
}
