// /sethome, /home, /delhome and /homes: named places to go back to, kept between sessions
const key = () => 'homes:' + api.world.dimension;
const load = () => api.storage.get(key()) || {};
const save = (homes) => api.storage.set(key(), homes);

api.commands.register('sethome', (args) => {
  const name = args[0] || 'home', homes = load(), p = api.player;
  homes[name] = [Math.floor(p.x) + 0.5, Math.floor(p.y), Math.floor(p.z) + 0.5];
  save(homes);
  return '§aHome ' + name + ' set';
}, { description: '/sethome [name]: remembers where you stand' });

api.commands.register('home', (args) => {
  const name = args[0] || 'home', h = load()[name];
  if (!h) return '§cNo home called ' + name;
  api.player.teleport(h[0], h[1], h[2]);
  api.sound('entity.enderman.teleport');
  return '§aWelcome home';
}, { description: '/home [name]: takes you back' });

api.commands.register('delhome', (args) => {
  const name = args[0] || 'home', homes = load();
  if (!homes[name]) return '§cNo home called ' + name;
  delete homes[name];
  save(homes);
  return '§eHome ' + name + ' removed';
}, { description: '/delhome [name]: forgets a home' });

api.commands.register('homes', () => {
  const names = Object.keys(load());
  return names.length ? 'Homes: ' + names.join(', ') : 'No homes yet: use /sethome';
}, { description: '/homes: lists your homes' });
