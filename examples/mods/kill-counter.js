// Counts the mobs you kill, shows the count under the crosshair, and /kills lists them by kind
const kills = api.storage.get('kills') || {};
let total = Object.values(kills).reduce((a, b) => a + b, 0);

api.on('entityDeath', (ev) => {
  if (!ev.byPlayer) return;
  const kind = ev.type.replace('minecraft:', '');
  kills[kind] = (kills[kind] || 0) + 1;
  total++;
  api.storage.set('kills', kills);
});

api.hud.add((hud) => {
  if (total) hud.centered('§7Kills: §f' + total, hud.width / 2, hud.height / 2 + 12);
});

api.commands.register('kills', (args) => {
  if (args[0] === 'reset') { for (const k of Object.keys(kills)) delete kills[k]; total = 0; api.storage.set('kills', kills); return 'Kills reset'; }
  const list = Object.entries(kills).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n);
  return list.length ? 'Kills (' + total + '): ' + list.join(', ') : 'No kills yet';
}, { description: '/kills [reset]: the mobs you killed' });
