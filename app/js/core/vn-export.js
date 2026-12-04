// Standalone visual novel player (SPEC 7.6, "export as a standalone HTML player"). DOM-free: builds
// one self-contained HTML document as a string. Inline CSS, a small inline script, pictures embedded
// as data URLs, no external requests (a Content-Security-Policy forbids them too). Story text never
// goes through HTML: it is embedded as JSON (with `<` escaped, so `</script>` in text is harmless)
// and the player writes it with textContent.

import { stageAt } from './vn.js';

const TEXT_TYPES = ['say', 'narrate', 'choice', 'cg'];

const THEMES = {
  oled: { bg: '#000000', glass: 'rgba(8,8,10,.78)', line: 'rgba(255,255,255,.12)', text: '#e9e6e1', dim: '#a09d98', accent: '#ff7a3d' },
  dusk: { bg: '#05070d', glass: 'rgba(10,14,24,.8)', line: 'rgba(255,255,255,.12)', text: '#e6e8ef', dim: '#9ea3b3', accent: '#7aa2ff' },
  ember: { bg: '#0d0a08', glass: 'rgba(20,15,12,.82)', line: 'rgba(255,255,255,.12)', text: '#ece4dc', dim: '#a89c90', accent: '#ff7a3d' },
  paper: { bg: '#000000', glass: 'rgba(250,244,232,.92)', line: 'rgba(0,0,0,.14)', text: '#2a241d', dim: '#6a5f52', accent: '#c2501a' }
};

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v === null || v === undefined ? '' : String(v));

/**
 * Escape text for HTML element content and double-quoted attributes.
 * @param {unknown} s
 * @returns {string}
 */
export function escapeHtml(s) {
  return str(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * JSON that is safe inside a `<script type="application/json">` element: `<`, `>`, `&` and the
 * JavaScript line separators are written as \u escapes, so no story text can close the element.
 * @param {unknown} value
 * @returns {string}
 */
export function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function codexMap(project) {
  return new Map(arr(project && project.codex).filter((e) => e && e.id).map((e) => [e.id, e]));
}

/**
 * Every asset id a scene list can show: backgrounds (line pictures and location pictures),
 * character sprites (every expression, the portrait) and CG pictures.
 * @param {object} project
 * @param {object[]} scenes
 * @returns {string[]}
 */
export function collectAssetIds(project, scenes) {
  const byId = codexMap(project);
  const ids = new Set();
  for (const scene of arr(scenes)) {
    for (let i = 0; i < arr(scene && scene.lines).length; i++) {
      const l = scene.lines[i];
      if (!l) continue;
      if (l.assetId) ids.add(l.assetId);
      if (l.type === 'bg' && l.locationId && byId.get(l.locationId) && byId.get(l.locationId).imageAssetId) ids.add(byId.get(l.locationId).imageAssetId);
      if (TEXT_TYPES.includes(l.type)) {
        const st = stageAt(project, scene, i);
        if (st.bg.assetId) ids.add(st.bg.assetId);
        for (const c of st.cast) if (c.assetId) ids.add(c.assetId);
      }
    }
  }
  return [...ids];
}

function placeName(byId, bg) {
  const loc = bg.locationId ? byId.get(bg.locationId) : null;
  return (loc && loc.name) || bg.visual || '';
}

/**
 * The player's data: text lines only, each with its precomputed stage (from the engine's
 * `stageAt`, so the exported player cannot drift from the app), choices resolved to line indexes,
 * music/sfx cues attached to the next text line, pictures by key.
 * @param {object} project
 * @param {object[]} scenes
 * @param {{ assets?: Record<string, string> }} [opts] asset id -> data URL
 * @returns {{ scenes: object[], images: Record<string, string> }}
 */
export function buildPlayerData(project, scenes, { assets = {} } = {}) {
  const byId = codexMap(project);
  const images = {};
  const keys = new Map();
  const key = (assetId) => {
    if (!assetId) return null;
    if (keys.has(assetId)) return keys.get(assetId);
    const url = str(assets[assetId]);
    // Only embedded raster pictures: anything else could make the file reach the network.
    if (!/^data:image\/(png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/.test(url)) { keys.set(assetId, null); return null; }
    const k = `i${keys.size}`;
    keys.set(assetId, k);
    images[k] = url;
    return k;
  };
  const out = arr(scenes).filter(Boolean).map((scene) => {
    const lines = arr(scene.lines);
    const textIdx = [];
    lines.forEach((l, i) => { if (l && TEXT_TYPES.includes(l.type)) textIdx.push(i); });
    const exportIndexOf = (lineIdx) => {
      const n = textIdx.findIndex((i) => i >= lineIdx);
      return n < 0 ? textIdx.length : n;
    };
    let cues = [];
    const rows = [];
    lines.forEach((l, i) => {
      if (!l) return;
      if (l.type === 'music' || l.type === 'sfx') {
        const t = str(l.text || l.name).trim();
        if (t) cues.push(`${l.type === 'music' ? 'Music' : 'Sound'}: ${t}`);
        return;
      }
      if (!TEXT_TYPES.includes(l.type)) return;
      const st = stageAt(project, scene, i);
      const speaker = l.type === 'say' ? ((l.charId && byId.get(l.charId) && byId.get(l.charId).name) || str(l.name)) : '';
      const row = {
        type: l.type,
        name: speaker,
        text: l.type === 'cg' ? str(l.text) : l.type === 'choice' ? '' : str(l.text),
        cue: cues.join(' · '),
        bg: key(st.bg.assetId),
        place: placeName(byId, st.bg),
        cast: st.cast.map((c) => ({ name: str(c.name), pos: c.position || 'center', img: key(c.assetId), on: !!c.speaking })),
        dim: l.type === 'say'
      };
      if (l.type === 'cg') {
        row.cg = key(l.assetId);
        row.visual = str(l.visual);
      }
      if (l.type === 'choice') {
        const self = rows.length;
        row.options = arr(l.options).map((o) => {
          let next = self + 1;
          if (o && o.next) {
            const target = lines.findIndex((x) => x && x.id === o.next);
            if (target >= 0) next = exportIndexOf(target);
          }
          return { text: str(o && o.text), next };
        });
      }
      cues = [];
      rows.push(row);
    });
    return { title: str(scene.title) || 'Scene', lines: rows };
  });
  return { scenes: out, images };
}

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;background:var(--bg);color:var(--text);overflow:hidden}
body{font:15px/1.5 'Segoe UI Variable Text','Segoe UI',system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;container-type:size}
button{font:inherit;color:inherit;cursor:pointer}
.stage{position:relative;width:min(100vw,calc(100vh*16/9));aspect-ratio:16/9;overflow:hidden;background:var(--bg);container-type:inline-size;user-select:none}
.bg,.cg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.bg-empty{position:absolute;inset:0;background:radial-gradient(80% 70% at 30% 20%,color-mix(in srgb,var(--accent) 16%,transparent),transparent 70%),radial-gradient(70% 60% at 80% 90%,rgba(90,110,160,.16),transparent 70%),var(--bg);display:flex;align-items:flex-start;justify-content:flex-start}
.bg-empty span{margin:3.4cqw;font:italic 2cqw/1.2 'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;color:var(--dim);opacity:.8}
.shade{position:absolute;inset:0;background:linear-gradient(180deg,transparent 52%,rgba(0,0,0,.55))}
.cast{position:absolute;inset:0;pointer-events:none}
.bust{position:absolute;bottom:0;height:86%;width:30%;display:flex;align-items:flex-end;justify-content:center;transition:opacity .2s,filter .2s,transform .2s}
.bust img{width:100%;height:100%;object-fit:contain;object-position:bottom}
.bust.left{left:4%}.bust.center{left:35%}.bust.right{right:4%}
.bust.dim{filter:brightness(.45) saturate(.7)}
.sil{width:70%;height:78%;border-radius:48% 48% 8px 8px/36% 36% 8px 8px;background:linear-gradient(180deg,rgba(255,255,255,.1),rgba(255,255,255,.03));border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font:4cqw 'Iowan Old Style',Georgia,serif;color:var(--dim)}
.box{position:absolute;left:4%;right:4%;bottom:3.5%;min-height:22%;padding:2.2cqw 2.6cqw;border-radius:1.2cqw;background:var(--glass);border:1px solid var(--line);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.name{position:absolute;top:0;left:2.4cqw;transform:translateY(-55%);padding:.35cqw 1.2cqw;border-radius:99px;background:var(--bg);border:1px solid var(--line);font-size:max(12px,1.25cqw);font-weight:600;letter-spacing:.04em;color:var(--text)}
.name::before{content:'';display:inline-block;width:.55em;height:.55em;border-radius:50%;background:var(--accent);margin-right:.5em;vertical-align:.05em}
.text{font:max(15px,1.75cqw)/1.55 'Iowan Old Style','Palatino Linotype',Palatino,'Book Antiqua',Georgia,serif;white-space:pre-wrap}
.text.narr{font-style:italic;color:var(--dim)}
.cue{position:absolute;top:2.4cqw;left:2.4cqw;font-size:max(11px,1.05cqw);letter-spacing:.08em;text-transform:uppercase;color:var(--dim);background:var(--glass);border:1px solid var(--line);padding:.3cqw 1cqw;border-radius:99px}
.choices{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1.2cqw;background:rgba(0,0,0,.35)}
.choices button{min-width:42%;max-width:70%;padding:1.1cqw 2cqw;border-radius:1cqw;background:var(--glass);border:1px solid var(--line);font:max(14px,1.55cqw)/1.35 'Iowan Old Style',Georgia,serif;backdrop-filter:blur(12px)}
.choices button:hover,.choices button:focus-visible{border-color:var(--accent);outline:none}
.bar{position:absolute;top:1.6cqw;right:1.6cqw;display:flex;gap:.6cqw;transition:opacity .3s}
.bar button{padding:.35cqw 1cqw;border-radius:99px;background:var(--glass);border:1px solid var(--line);font-size:max(11px,1cqw);color:var(--dim)}
.bar button:hover{color:var(--text)}
.hide .box,.hide .bar,.hide .cue{opacity:0;pointer-events:none}
.log{position:absolute;inset:0;background:rgba(0,0,0,.86);overflow:auto;padding:4cqw 8cqw;display:none}
.log.open{display:block}
.log p{margin:0 0 1.2cqw;font:max(14px,1.45cqw)/1.5 'Iowan Old Style',Georgia,serif}
.log b{font-family:'Segoe UI',system-ui,sans-serif;font-size:.8em;letter-spacing:.04em;color:var(--accent);margin-right:.6em}
.log i{color:var(--dim)}
.end{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1.4cqw;background:rgba(0,0,0,.55);font:italic max(18px,2.6cqw) 'Iowan Old Style',Georgia,serif}
.end button{font:max(13px,1.2cqw) 'Segoe UI',system-ui,sans-serif;padding:.6cqw 1.6cqw;border-radius:99px;border:1px solid var(--line);background:var(--glass)}
.hint{position:absolute;right:2.2cqw;bottom:1.6cqw;width:.7cqw;height:.7cqw;border-right:2px solid var(--accent);border-bottom:2px solid var(--accent);transform:rotate(45deg);opacity:.8}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

// The player. Plain DOM, textContent only; runs once on load. No network, no eval.
const PLAYER = `
(function(){
var D=JSON.parse(document.getElementById('vn-data').textContent);
var stage=document.getElementById('stage');
var reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
var si=0,li=0,shown=0,timer=null,typing=false,log=[];
function el(t,c,txt){var e=document.createElement(t);if(c)e.className=c;if(txt!=null)e.textContent=txt;return e;}
function img(k,c){if(!k||!D.images[k])return null;var i=el('img',c);i.alt='';i.src=D.images[k];return i;}
function scene(){return D.scenes[si]||{lines:[]};}
function stop(){if(timer){clearInterval(timer);timer=null;}typing=false;}
function render(){
  stop();
  while(stage.firstChild)stage.removeChild(stage.firstChild);
  var sc=scene(),L=sc.lines[li];
  if(!L){end();return;}
  var b=img(L.bg,'bg');
  if(b)stage.appendChild(b);else{var be=el('div','bg-empty');be.appendChild(el('span','',L.place||sc.title));stage.appendChild(be);}
  stage.appendChild(el('div','shade'));
  var cast=el('div','cast');
  L.cast.forEach(function(c){var w=el('div','bust '+c.pos+(L.dim&&!c.on?' dim':''));var i=img(c.img);if(i)w.appendChild(i);else w.appendChild(el('div','sil',(c.name||'?').charAt(0).toUpperCase()));cast.appendChild(w);});
  stage.appendChild(cast);
  if(L.type==='cg'){var g=img(L.cg,'cg');if(g)stage.appendChild(g);else{var ge=el('div','bg-empty');ge.appendChild(el('span','',L.visual));stage.appendChild(ge);}}
  if(L.cue)stage.appendChild(el('div','cue',L.cue));
  bar();
  if(L.type==='choice'){choices(L);return;}
  var t=L.text||'';
  if(!t&&L.type==='cg'){log.push(['',L.visual,1]);return;}
  var box=el('div','box');
  if(L.type==='say'&&L.name)box.appendChild(el('div','name',L.name));
  var p=el('div','text'+(L.type==='say'?'':' narr'));box.appendChild(p);stage.appendChild(box);
  log.push([L.type==='say'?L.name:'',t,L.type!=='say']);
  if(reduce){p.textContent=t;box.appendChild(el('div','hint'));return;}
  shown=0;typing=true;
  timer=setInterval(function(){shown+=2;p.textContent=t.slice(0,shown);if(shown>=t.length){stop();box.appendChild(el('div','hint'));}},28);
  stage._finish=function(){stop();p.textContent=t;box.appendChild(el('div','hint'));};
}
function bar(){
  var b=el('div','bar');
  [['Log',openLog],['Hide',function(){document.body.classList.toggle('hide');}],['Restart',function(){li=0;log=[];render();}]].forEach(function(x){var k=el('button','',x[0]);k.type='button';k.onclick=function(e){e.stopPropagation();x[1]();};b.appendChild(k);});
  if(D.scenes.length>1){var s=el('button','',(si+1)+' / '+D.scenes.length);s.type='button';s.onclick=function(e){e.stopPropagation();si=(si+1)%D.scenes.length;li=0;render();};b.appendChild(s);}
  stage.appendChild(b);
}
function choices(L){
  var c=el('div','choices');
  L.options.forEach(function(o){var k=el('button','',o.text);k.type='button';k.onclick=function(e){e.stopPropagation();log.push(['',o.text,1]);li=o.next;render();};c.appendChild(k);});
  stage.appendChild(c);var f=c.querySelector('button');if(f)f.focus();
}
function end(){
  var e=el('div','end',scene().title);
  var last=si>=D.scenes.length-1;
  var k=el('button','',last?'Play again':'Next scene');k.type='button';
  k.onclick=function(ev){ev.stopPropagation();if(last){si=0;}else{si++;}li=0;log=[];render();};
  e.appendChild(k);stage.appendChild(e);
}
function openLog(){
  var g=el('div','log open');
  log.forEach(function(r){var p=el('p');if(r[0])p.appendChild(el('b','',r[0]));p.appendChild(r[2]?el('i','',r[1]):document.createTextNode(r[1]));g.appendChild(p);});
  g.onclick=function(e){e.stopPropagation();g.remove();};
  stage.appendChild(g);g.scrollTop=g.scrollHeight;
}
function next(){
  var lg=stage.querySelector('.log');if(lg){lg.remove();return;}
  if(document.body.classList.contains('hide')){document.body.classList.remove('hide');return;}
  if(typing&&stage._finish){stage._finish();return;}
  var L=scene().lines[li];if(L&&L.type==='choice')return;
  li++;render();
}
stage.addEventListener('click',next);
document.addEventListener('keydown',function(e){
  var k=e.key;
  if(e.target&&e.target.tagName==='BUTTON'&&(k===' '||k==='Enter'))return;
  if(k===' '||k==='Enter'||k==='ArrowRight'){e.preventDefault();next();}
  else if(k==='h'||k==='H'){document.body.classList.toggle('hide');}
  else if(k==='b'||k==='B'||k==='l'||k==='L'){var lg=stage.querySelector('.log');if(lg)lg.remove();else openLog();}
  else if(k==='Escape'){var l2=stage.querySelector('.log');if(l2)l2.remove();document.body.classList.remove('hide');}
});
render();
})();
`;

/**
 * Build a self-contained HTML visual novel player for one scene or a list of scenes.
 * @param {object} project
 * @param {object|object[]} sceneOrScenes VNScene or VNScene[]
 * @param {{ assets?: Record<string, string>, title?: string, theme?: string, accent?: string }} [opts]
 *   assets: asset id -> data URL (only `data:image/...;base64` pictures are embedded);
 *   theme: oled | dusk | ember | paper (default oled, true black); accent: a #rrggbb colour.
 * @returns {string} the HTML document
 */
export function buildVnPlayerHtml(project, sceneOrScenes, { assets = {}, title, theme = 'oled', accent } = {}) {
  const scenes = Array.isArray(sceneOrScenes) ? sceneOrScenes : [sceneOrScenes];
  const data = buildPlayerData(project, scenes, { assets });
  const t = THEMES[theme] || THEMES.oled;
  const acc = /^#[0-9a-f]{6}$/i.test(str(accent)) ? accent : t.accent;
  const name = str(title).trim() || str(project && project.title).trim() || 'Visual novel';
  const vars = `:root{--bg:${t.bg};--glass:${t.glass};--line:${t.line};--text:${t.text};--dim:${t.dim};--accent:${acc}}`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'\">",
    '<meta name="generator" content="Story Forge">',
    `<title>${escapeHtml(name)}</title>`,
    `<style>${vars}${CSS}</style>`,
    '</head>',
    '<body>',
    `<main id="stage" class="stage" aria-label="${escapeHtml(name)}"></main>`,
    `<script type="application/json" id="vn-data">${jsonForScript(data)}</script>`,
    `<script>${PLAYER}</script>`,
    '</body>',
    '</html>',
    ''
  ].join('\n');
}
