// The level events of a server (ClientboundLevelEventPacket, LevelEventHandler): a number, a block and a datum that mean
// a sound, particles or both at the block. The sound-only ones were taken from the game's own handler; the rest use what the
// port draws for the same events in single player.
import type { Game } from '../engine/game';

/** events the port's own world shows (Sim.onEvent: block breaks, fizzes, wax, sculk, drips) */
const OWN = new Set([1046, 1047, 1501, 1502, 1504, 2001, 2009, 3002, 3003, 3004, 3005, 3006, 3007, 3009]);
const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
const R = Math.random;
const gauss = () => { let u = 0; while (u === 0) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };

/** LevelEventHandler.globalLevelEvent: heard from wherever, two blocks from the camera towards it */
export function globalLevelEvent(g: Game, type: number, x: number, y: number, z: number) {
  const p = g.player, ex = p.x, ey = p.y + p.eyeHeight, ez = p.z;
  let dx = x + 0.5 - ex, dy = y + 0.5 - ey, dz = z + 0.5 - ez; const d = Math.hypot(dx, dy, dz) || 1; dx /= d; dy /= d; dz /= d;
  const at: [number, number, number] = [ex + dx * 2, ey + dy * 2, ez + dz * 2];
  if (type === 1023) g.sounds.play('entity.wither.spawn', 1, 1, at, 'hostile');
  else if (type === 1038) g.sounds.play('block.end_portal.spawn', 1, 1, at, 'hostile');
  else if (type === 1028) g.sounds.play('entity.ender_dragon.death', 5, 1, at, 'hostile');
}

/** LevelEventHandler.levelEvent */
export function levelEvent(g: Game, type: number, x: number, y: number, z: number, data: number): boolean {
  const at: [number, number, number] = [x + 0.5, y + 0.5, z + 0.5], fx = g.effects;
  const p = (ev: string, vol: number, pitch: number, src: string) => g.sounds.play(ev, vol, pitch, at, src);
  if (OWN.has(type)) { g.sim.onEvent?.(type, x, y, z, data); return true; }
  if (type >= 3011 && type <= 3021 && type !== 3018) { g.trials.levelEvent(type, x, y, z, data); return true; }
  switch (type) {
      case 1000: p('block.dispenser.dispense', 1.0, 1.0, 'block'); return true;
      case 1001: p('block.dispenser.fail', 1.0, 1.2, 'block'); return true;
      case 1015: p('entity.ghast.warn', 10.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1016: p('entity.ghast.shoot', 10.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1017: p('entity.ender_dragon.shoot', 10.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1018: p('entity.blaze.shoot', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1019: p('entity.zombie.attack_wooden_door', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1020: p('entity.zombie.attack_iron_door', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1021: p('entity.zombie.break_wooden_door', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1022: p('entity.wither.break_block', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1024: p('entity.wither.shoot', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1025: p('entity.bat.takeoff', 0.05, (R() - R()) * 0.2 + 1.0, 'neutral'); return true;
      case 1026: p('entity.zombie.infect', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1027: p('entity.zombie_villager.converted', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1029: p('block.anvil.destroy', 1.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1030: p('block.anvil.use', 1.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1031: p('block.anvil.land', 0.3, R() * 0.1 + 0.9, 'block'); return true;
      case 1033: p('block.chorus_flower.grow', 1.0, 1.0, 'block'); return true;
      case 1034: p('block.chorus_flower.death', 1.0, 1.0, 'block'); return true;
      case 1035: p('block.brewing_stand.brew', 1.0, 1.0, 'block'); return true;
      case 1039: p('entity.phantom.bite', 0.3, R() * 0.1 + 0.9, 'hostile'); return true;
      case 1040: p('entity.zombie.converted_to_drowned', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1041: p('entity.husk.converted_to_zombie', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1042: p('block.grindstone.use', 1.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1043: p('item.book.page_turn', 1.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1044: p('block.smithing_table.use', 1.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1045: p('block.pointed_dripstone.land', 2.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1046: p('block.pointed_dripstone.drip_lava_into_cauldron', 2.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1047: p('block.pointed_dripstone.drip_water_into_cauldron', 2.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1048: p('entity.skeleton.converted_to_stray', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1049: p('block.crafter.craft', 1.0, 1.0, 'block'); return true;
      case 1050: p('block.crafter.fail', 1.0, 1.0, 'block'); return true;
      case 1052: p('block.sulfur_spike.land', 2.0, R() * 0.1 + 0.9, 'block'); return true;
      // (26.4: an icicle that lands, and the conversions of the cold)
      case 1055: p('block.icicle.land', 2.0, R() * 0.1 + 0.9, 'block'); return true;
      case 1056: p('entity.zombie.converted_to_frostbite', 2.0, R() * 0.1 + 0.9, 'hostile'); return true;
      case 1057: p('entity.frostbite.converted_to_zombie', 2.0, R() * 0.1 + 0.9, 'hostile'); return true;
      case 1058: p('entity.drowned.converted_to_zombie', 2.0, (R() - R()) * 0.2 + 1.0, 'hostile'); return true;
      case 1053: case 1054: p('entity.splash_potion.break', 1.0, R() * 0.1 + 0.9, 'neutral'); return true;
      case 3001: p('entity.ender_dragon.growl', 64.0, 0.8 + R() * 0.3, 'hostile'); return true;
      // (26.4: the fire's hiss whatever the data)
      case 1009: p('block.fire.extinguish', 0.5, 2.6 + (R() - R()) * 0.8, 'block'); return true;
      // the jukebox: its song (the server's jukebox_song registry), or the end of it
      case 1010: { const song = g.remote?.ids.name('jukebox_song', data); if (song) g.recordEvent(x, y, z, song); return true; }
      case 1011: g.recordEvent(x, y, z, null); return true;
      case 1032: g.sounds.play('block.portal.travel', 0.25, R() * 0.4 + 0.8, undefined, 'ambient'); return true;
      case 1500: g.composter.fillEffects(x, y, z, data > 0); return true;
      case 1503: p('block.end_portal_frame.fill', 1, 1, 'block'); for (let i = 0; i < 16; i++) fx.spawn('smoke', x + (5 + R() * 6) / 16, y + 0.8125, z + (5 + R() * 6) / 16); return true;
      case 1505: g.bonemeal.growthEvent(x, y, z, data); return true;
      // shootParticles: smoke (or white smoke) out of the face a dispenser looks out of
      case 2000: case 2010: {
        const d = data >= 0 && data < 6 ? data : 1, nx = DX[d], ny = DY[d], nz = DZ[d];
        for (let i = 0; i < 10; i++) {
          const pow = R() * 0.2 + 0.01;
          fx.spawn(type === 2000 ? 'smoke' : 'white_smoke', x + nx * 0.6 + 0.5 + nx * 0.01 + (R() - 0.5) * nz * 0.5, y + ny * 0.6 + 0.5 + ny * 0.01 + (R() - 0.5) * ny * 0.5, z + nz * 0.6 + 0.5 + nz * 0.01 + (R() - 0.5) * nx * 0.5,
            nx * pow + gauss() * 0.01, ny * pow + gauss() * 0.01, nz * pow + gauss() * 0.01);
        }
        return true;
      }
      // potionSplashParticles: bits of the bottle, and a hundred specks of its colour
      case 2002: case 2007: {
        const px = x + 0.5, py = y, pz = z + 0.5;
        for (let i = 0; i < 8; i++) fx.item('splash_potion', px, py, pz, gauss() * 0.15, R() * 0.2, gauss() * 0.15, 1);
        const r = ((data >> 16) & 255) / 255, gg = ((data >> 8) & 255) / 255, b = (data & 255) / 255;
        for (let i = 0; i < 100; i++) {
          const dist = R() * 4, a = R() * Math.PI * 2, vx = Math.cos(a) * dist, vy = 0.01 + R() * 0.5, vz = Math.sin(a) * dist, k = 0.75 + R() * 0.25;
          fx.spawn(type === 2002 ? 'effect' : 'instant_effect', px + vx * 0.1, py + 0.3, pz + vz * 0.1, vx, vy, vz, [r * k, gg * k, b * k], dist);
        }
        return true;
      }
      // an eye of ender breaks: its bits, and a ring of portal particles
      case 2003: {
        const px = x + 0.5, py = y, pz = z + 0.5;
        for (let i = 0; i < 8; i++) fx.item('ender_eye', px, py, pz, gauss() * 0.15, R() * 0.2, gauss() * 0.15, 1);
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 20) {
          fx.spawn('portal', px + Math.cos(a) * 5, py - 0.4, pz + Math.sin(a) * 5, Math.cos(a) * -5, 0, Math.sin(a) * -5);
          fx.spawn('portal', px + Math.cos(a) * 5, py - 0.4, pz + Math.sin(a) * 5, Math.cos(a) * -7, 0, Math.sin(a) * -7);
        }
        return true;
      }
      case 2004: for (let i = 0; i < 20; i++) { const px = x + 0.5 + (R() - 0.5) * 2, py = y + 0.5 + (R() - 0.5) * 2, pz = z + 0.5 + (R() - 0.5) * 2; fx.spawn('smoke', px, py, pz); fx.spawn('flame', px, py, pz); } return true;
      case 2006: {
        for (let i = 0; i < 200; i++) { const dist = R() * 4, a = R() * Math.PI * 2, vx = Math.cos(a) * dist, vy = 0.01 + R() * 0.5, vz = Math.sin(a) * dist; fx.spawn('dragon_breath', x + vx * 0.1, y + 0.3, z + vz * 0.1, vx, vy, vz, undefined, dist); }
        if (data === 1) p('entity.dragon_fireball.explode', 1, R() * 0.1 + 0.9, 'hostile');
        return true;
      }
      case 2008: fx.spawn('explosion', x + 0.5, y + 0.5, z + 0.5); return true;
      // ParticleUtils.spawnParticleInBlock: happy specks about the block (as many as the datum)
      case 2011: case 2012: { const n = data > 0 ? data : 15; for (let i = 0; i < n; i++) fx.spawn('happy_villager', x + R(), y + R(), z + R(), gauss() * 0.02, gauss() * 0.02, gauss() * 0.02); return true; }
      case 2013: fx.smashDust(x, y, z, g.world.getState(x, y, z), data); return true;
      case 2014: { const s = data; if (s) fx.destroyBlock(x, y, z, s); return true; }
      // singleBlockTeleportationParticles: a dragon egg (8 blocks), a chorus or anything that moved far
      // (BlockUtil.unpackDifferenceInPosition: a byte for each axis, offset by its radius)
      case 2015: case 2016: case 2017: case 2018: {
        const [rx, ry, rz] = type === 2015 ? [16, 8, 16] : type === 2016 ? [8, 8, 8] : [127, 127, 127];
        g.teleportTrail(x, y, z, x + ((data >> 16) & 255) - rx, y + ((data >> 8) & 255) - ry, z + (data & 255) - rz);
        return true;
      }
      case 2019: case 2020: { const s = g.world.getState(x, y, z); if (s) fx.hitBlock(x, y, z, Math.max(0, Math.min(5, data)), s); return true; }
      case 3000: fx.spawn('explosion_emitter', x + 0.5, y + 0.5, z + 0.5); p('block.end_gateway.spawn', 10, (1 + (R() - R()) * 0.2) * 0.7, 'block'); return true;
      case 3001: p('entity.ender_dragon.growl', 64, 0.8 + R() * 0.3, 'hostile'); return true;
      // a brushed block gives up what it hid
      case 3008: { const s = data; if (s) { const n = g.blocks.name(s); p(n === 'suspicious_gravel' ? 'item.brush.brushing.gravel.complete' : 'item.brush.brushing.sand.complete', 1, 1, 'player'); fx.destroyBlock(x, y, z, s); } return true; }
      case 3018: for (let i = 0; i < 10; i++) fx.spawn('poof', x + R(), y + R(), z + R(), gauss() * 0.02, gauss() * 0.02, gauss() * 0.02); p('block.cobweb.place', 1, (R() - R()) * 0.2 + 1, 'block'); return true;
  }
  return false;
}
