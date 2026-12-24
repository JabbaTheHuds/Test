import '@fontsource/marcellus/latin-400.css';
import '@fontsource-variable/commissioner/wght.css';
import './style.css';
import { App } from './ui/app';
import { $ } from './ui/dom';

try {
  // Reachable from the console and from the browser test.
  Object.assign(window, { fourthRank: new App() });
} catch (e) {
  console.error(e);
  $('failure').hidden = false;
  $('failure').textContent = 'Fourth Rank could not start its 3D view. It needs WebGL 2, so try a current browser with hardware acceleration turned on.';
}
