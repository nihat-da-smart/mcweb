// The N key toggles night vision
let on = false;
api.on('key', (ev) => {
  if (ev.code !== 'KeyN') return;
  on = !on;
  if (on) api.run('effect give @s night_vision infinite 0 true', { silent: true });
  else api.run('effect clear @s night_vision', { silent: true });
  api.actionbar(on ? '§eNight vision on' : '§7Night vision off');
});
api.onDisable(() => { if (on) api.run('effect clear @s night_vision', { silent: true }); });
