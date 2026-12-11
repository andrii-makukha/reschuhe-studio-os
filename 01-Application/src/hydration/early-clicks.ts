// T-003: until React attaches its handlers, a click on a server-rendered button does nothing.
// This inline script holds the last such click and replays it on the same element once the page is
// hydrated (hydration keeps the DOM nodes). Safeguards (owner, 11.12.2026):
// - the click is replayed only within REPLAY_WINDOW_MS of the click itself, otherwise it is dropped;
// - only if the element still has the same text and aria-label as when it was clicked;
// - only once React has attached to that very element (a part of the page that hydrates later is
//   waited for until the same deadline). React marks a hydrated element with its __reactProps$ key.
// Interception stops at the root commit (layout effect), so no click is held once React handles events; the replay
// runs as a separate task after the app's mount effects and microtasks, like a real click.
// Only the last click is kept, so an impatient double click never becomes two actions. A form submitted
// before hydration is stopped, so the browser never sends it as a plain GET with its fields in the address.
export const HELD_CONTROLS = 'button,[role="button"],[role="tab"],[role="switch"],[role="menuitem"],[role="option"],input[type="checkbox"],input[type="radio"]';
export const REPLAY_WINDOW_MS = 3_000;

export const earlyClickScript = `(function(){var held=null,done=false,w=window,d=document;
function label(t){return (t.textContent||'').trim()+'|'+(t.getAttribute('aria-label')||'');}
function ready(t){for(var k in t){if(k.indexOf('__reactProps$')===0)return true;}return false;}
function click(e){if(done)return;var t=e.target&&e.target.closest?e.target.closest(${JSON.stringify(HELD_CONTROLS)}):null;if(!t||t.disabled||t.getAttribute('aria-disabled')==='true')return;e.preventDefault();e.stopImmediatePropagation();held={el:t,at:performance.now(),label:label(t)};}
function submit(e){if(!done)e.preventDefault();}
d.addEventListener('click',click,true);d.addEventListener('submit',submit,true);
function replay(h){if(performance.now()-h.at>${REPLAY_WINDOW_MS})return;var t=h.el;if(!t.isConnected||t.disabled||t.getAttribute('aria-disabled')==='true'||label(t)!==h.label)return;if(!ready(t)){requestAnimationFrame(function(){replay(h);});return;}t.click();}
w.__rsHydrated=function(){if(done)return;done=true;d.removeEventListener('click',click,true);d.removeEventListener('submit',submit,true);var h=held;held=null;if(h)setTimeout(function(){replay(h);},0);};})();`;
