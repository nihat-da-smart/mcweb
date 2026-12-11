// The commands that show text: /tellraw (a text component as a system message) and /title (the title, the subtitle and
// the action bar, their times, clearing and resetting them), each resolved for the player it goes to.
import { command, Tracker, type Cmd } from '../engine';
import { getPlayers, type Selector } from '../selector';
import type { Ent } from '../ents';

command('tellraw targets message', (c) => {
  let n = 0;
  for (const p of getPlayers(c.get<Selector>('targets'), c.src)) { c.g.chat(c.text('message', p)); n++; }
  return n;
});
/** TitleCommand.sendPacketToPlayers: what each player is sent, with the message for one or for many */
function titles(c: Cmd, key: string, act: (p: Ent) => void) {
  const t = new Tracker<Ent>();
  for (const p of getPlayers(c.get<Selector>('targets'), c.src)) { act(p); t.track(p); }
  return t.send(c, true, (p) => c.tr(`commands.title.${key}.single`, p.display()), (n) => c.tr(`commands.title.${key}.multiple`, n));
}
command('title targets clear', (c) => titles(c, 'cleared', () => c.g.clearTitles(false)));
command('title targets reset', (c) => titles(c, 'reset', () => c.g.clearTitles(true)));
command('title targets title title', (c) => titles(c, 'show.title', (p) => c.g.setTitle(c.text('title', p))));
command('title targets subtitle title', (c) => titles(c, 'show.subtitle', (p) => c.g.setSubtitle(c.text('title', p))));
command('title targets actionbar title', (c) => titles(c, 'show.actionbar', (p) => c.g.overlayMessage(c.text('title', p))));
command('title targets times fadeIn stay fadeOut', (c) => titles(c, 'times', () => c.g.setTitleTimes(c.get<number>('fadeIn'), c.get<number>('stay'), c.get<number>('fadeOut'))));
