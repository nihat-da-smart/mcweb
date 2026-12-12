// Some blocks cannot be broken in survival: /protect add|remove|list <block>
let blocks = new Set(api.storage.get('blocks') || ['minecraft:chest', 'minecraft:barrel']);
const keep = () => api.storage.set('blocks', [...blocks]);
const id = (s) => (s.includes(':') ? s : 'minecraft:' + s);

api.on('blockBreak', (ev) => {
  if (!ev.creative && blocks.has(ev.block)) {
    ev.cancel();
    api.actionbar('§c' + ev.block.replace('minecraft:', '') + ' is protected');
  }
});

api.commands.register('protect', (args) => {
  const [op, block] = args;
  if (op === 'list') return blocks.size ? 'Protected: ' + [...blocks].join(', ') : 'Nothing is protected';
  if (!block || (op !== 'add' && op !== 'remove')) return '§cUsage: /protect add|remove|list <block>';
  if (op === 'add') blocks.add(id(block)); else blocks.delete(id(block));
  keep();
  return '§a' + (op === 'add' ? 'Protected ' : 'Unprotected ') + id(block);
}, { description: '/protect add|remove|list <block>' });
