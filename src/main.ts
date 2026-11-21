import { Game } from './engine/game';

const status = document.getElementById('status')!;
const params = new URLSearchParams(location.search);
Game.boot({ seed: params.get('seed'), renderDist: params.get('rd') ? +params.get('rd')! : null, auto: params.has('auto'), fresh: params.has('fresh'), nolock: params.has('nolock') })
  .then((g) => { (window as any).__mc = g; })
  .catch((e) => { status.style.display = 'block'; status.textContent = 'Error: ' + (e && e.message ? e.message : e); console.error(e); });
