// /dialog (DialogCommand): a dialog shown to players (one of the game's, or one written out), or taken away.
import { command, Tracker, type Cmd } from '../engine';
import { getPlayers, type Selector } from '../selector';
import type { Ent } from '../ents';
import type { ResourceOrId } from '../../brigadier';
import { parseDialog } from '../../dialogs';
import { DialogScreen, WaitingForResponseScreen } from '../../../ui/dialogscreen';

command('dialog show targets dialog', (c: Cmd) => {
  const g = c.g, arg = c.get<ResourceOrId>('dialog');
  let dialog;
  try { dialog = parseDialog(arg.id ?? arg.inline, g.dialogSource()); }
  catch (e) { throw c.fail('argument.resource_or_id.failed_to_parse', e instanceof Error ? e.message : String(e)); }
  const t = new Tracker<Ent>();
  for (const p of getPlayers(c.get<Selector>('targets'), c.src)) { g.showDialog(dialog, g.ui.screen); t.track(p); }
  return t.send(c, true, (p) => c.tr('commands.dialog.show.single', p.display()), (n) => c.tr('commands.dialog.show.multiple', n));
});
// (ClientboundClearDialogPacket: the dialog shown goes, back to what was under it)
command('dialog clear targets', (c: Cmd) => {
  const g = c.g, t = new Tracker<Ent>();
  for (const p of getPlayers(c.get<Selector>('targets'), c.src)) {
    const s = g.ui.screen;
    if (s instanceof DialogScreen) g.ui.open(s.previous); else if (s instanceof WaitingForResponseScreen) g.ui.open(null);
    t.track(p);
  }
  return t.send(c, true, (p) => c.tr('commands.dialog.clear.single', p.display()), (n) => c.tr('commands.dialog.clear.multiple', n));
});
