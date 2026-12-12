// Shows your coordinates, facing and biome in the top right corner
const FACING = ['south', 'west', 'north', 'east'];
api.hud.add((hud) => {
  const p = api.player;
  const facing = FACING[Math.floor(p.yaw / 90 + 0.5) & 3];
  const lines = [
    'XYZ: ' + p.x.toFixed(1) + ' / ' + p.y.toFixed(1) + ' / ' + p.z.toFixed(1),
    'Facing: ' + facing,
    'Biome: ' + api.world.biome(p.x, p.y, p.z).replace('minecraft:', ''),
  ];
  lines.forEach((line, i) => {
    const w = hud.textWidth(line);
    hud.rect(hud.width - w - 4, 2 + i * 10, w + 2, 10, 0x90505050);
    hud.text(line, hud.width - w - 3, 3 + i * 10, 0xe0e0e0, false);
  });
});
