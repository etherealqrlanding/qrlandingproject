// Capa visual del video: cursor, clic, subtítulos, recuadro de resalte y cartelitos de título.
// Se inyecta en cada página y vive por encima de la app. Paleta de la marca: negro, dorado, bordó.
(() => {
  if (window.__v) return;
  // El menú nativo de «Compartir» del sistema bloquearía la grabación: se muestra el panel propio de la web (Copiar / WhatsApp).
  try { Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true }); } catch (e) {}
  const css = `
  #v-raiz{position:fixed;inset:0;z-index:2147483000;pointer-events:none;font-family:Inter,system-ui,sans-serif}
  #v-raiz *{box-sizing:border-box}
  #v-raiz .cur{position:absolute;left:0;top:0;width:34px;height:34px;transform:translate(-100px,-100px);transition:transform .75s cubic-bezier(.45,.05,.2,1);filter:drop-shadow(0 3px 6px rgba(0,0,0,.55))}
  #v-raiz .rip{position:absolute;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;border:3px solid #e6cf8f;opacity:0;transform:scale(.4)}
  #v-raiz .rip.go{animation:vrip .65s ease-out}
  @keyframes vrip{0%{opacity:.95;transform:scale(.4)}100%{opacity:0;transform:scale(3.4)}}
  #v-raiz .hl{position:absolute;border-radius:16px;border:3px solid #e6cf8f;box-shadow:0 0 0 9999px rgba(5,4,3,.62),0 0 30px rgba(230,207,143,.45);opacity:0;transition:opacity .35s,left .45s,top .45s,width .45s,height .45s}
  #v-raiz .hl.on{opacity:1}
  #v-raiz .tag{position:absolute;background:linear-gradient(#e6cf8f,#c8a85a);color:#16110a;font-weight:700;font-size:21px;padding:8px 16px;border-radius:10px;opacity:0;transition:opacity .35s;white-space:nowrap;box-shadow:0 6px 18px rgba(0,0,0,.4)}
  #v-raiz .tag.on{opacity:1}
  #v-raiz .cap{position:absolute;left:50%;bottom:44px;transform:translate(-50%,24px);opacity:0;transition:opacity .4s,transform .4s;display:flex;align-items:center;gap:16px;max-width:1180px;background:rgba(14,11,8,.9);border:1px solid rgba(200,168,90,.45);border-radius:18px;padding:16px 28px 16px 18px;box-shadow:0 14px 40px rgba(0,0,0,.55);backdrop-filter:blur(8px)}
  #v-raiz .cap.on{opacity:1;transform:translate(-50%,0)}
  #v-raiz .cap .n{flex:none;min-width:44px;height:44px;border-radius:50%;background:linear-gradient(#e6cf8f,#c8a85a);color:#16110a;font-weight:800;font-size:22px;display:flex;align-items:center;justify-content:center}
  #v-raiz .cap .t{color:#f5efe6;font-size:27px;line-height:1.28;font-weight:500}
  #v-raiz .cap .t b{color:#e6cf8f;font-weight:700}
  #v-raiz .nota{position:absolute;width:450px;background:rgba(14,11,8,.94);border:1px solid rgba(200,168,90,.6);border-radius:20px;padding:22px 26px 24px;box-shadow:0 18px 50px rgba(0,0,0,.6);opacity:0;transform:translateY(10px);transition:opacity .4s,transform .4s}
  #v-raiz .nota.on{opacity:1;transform:none}
  #v-raiz .nota .nh{display:flex;align-items:center;gap:12px;margin-bottom:14px}
  #v-raiz .nota .ni{flex:none;width:38px;height:38px;border-radius:50%;border:1.5px solid #c8a85a;color:#e6cf8f;font-family:"Cormorant Garamond",serif;font-weight:700;font-size:26px;display:flex;align-items:center;justify-content:center}
  #v-raiz .nota .nt{color:#e6cf8f;font-size:19px;letter-spacing:.2em;text-transform:uppercase;font-weight:700}
  #v-raiz .nota ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
  #v-raiz .nota li{color:#f5efe6;font-size:22px;line-height:1.3;padding-left:26px;position:relative}
  #v-raiz .nota li::before{content:"";position:absolute;left:3px;top:10px;width:9px;height:9px;background:#c8a85a;transform:rotate(45deg)}
  #v-raiz .nota li b{color:#e6cf8f}
  #v-raiz .card{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 38%,#1d1610 0%,#0b0907 70%);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;opacity:0;transition:opacity .7s;color:#f5efe6}
  #v-raiz .card.on{opacity:1}
  #v-raiz .card img{height:150px;width:auto;margin-bottom:34px}
  #v-raiz .card .k{color:#c8a85a;letter-spacing:.42em;text-transform:uppercase;font-size:19px;font-weight:600}
  #v-raiz .card h1{font-family:"Cormorant Garamond",serif;font-weight:600;font-size:82px;line-height:1.05;margin:20px 60px 0;max-width:1400px}
  #v-raiz .card p{font-size:28px;color:rgba(245,239,230,.72);margin-top:22px;max-width:1100px;line-height:1.4}
  #v-raiz .card .ln{width:220px;height:2px;margin:30px 0 4px;background:linear-gradient(90deg,transparent,#c8a85a,transparent)}
  #v-raiz .card .fl{position:absolute;width:150px;height:150px;opacity:.9}
  `;
  const st = document.createElement('style'); st.textContent = css;
  const root = document.createElement('div'); root.id = 'v-raiz';
  root.innerHTML = `<div class="hl"></div><div class="tag"></div>
    <div class="cap"><div class="n"></div><div class="t"></div></div><div class="nota"></div>
    <svg class="cur" viewBox="0 0 24 24"><path d="M4 2.5v17l4.6-4.2 3.1 7 3-1.4-3.1-6.9H19z" fill="#fff" stroke="#16110a" stroke-width="1.6" stroke-linejoin="round"/></svg>
    <div class="rip"></div><div class="card"></div>`;
  const $ = (s) => root.querySelector(s);
  const montar = () => { document.head.appendChild(st); document.documentElement.appendChild(root);
    const p = JSON.parse(sessionStorage.getItem('__vcur') || 'null'); if (p) $('.cur').style.transform = `translate(${p.x}px,${p.y}px)`; };
  if (document.documentElement) montar(); else document.addEventListener('DOMContentLoaded', montar);

  // Esquina de fileteado (la misma de la web), espejada para las cuatro.
  const FIL = `<svg viewBox="0 0 48 48" fill="none" stroke="#c8a85a" stroke-width="0.8" stroke-linecap="round"><path d="M2 46V16C2 8 8 2 16 2h30"/><path d="M7 46V19c0-7 5-12 12-12h27" opacity=".6"/><path d="M12 12c4 0 7 3 7 7s-3 6-6 6-5-2-5-4 2-4 4-3" /><circle cx="22" cy="22" r="1.6" fill="#c8a85a" stroke="none"/></svg>`;

  // Seguimiento continuo: el recuadro y la tarjeta se recalculan en cada cuadro a partir del elemento real,
  // así acompañan cualquier cambio de tamaño, desplazamiento o reacomodo de la pantalla.
  let seg = null;
  const rectDe = (els) => {
    const rs = els.map((e) => e.getBoundingClientRect());
    const x1 = Math.min(...rs.map((r) => r.left)), y1 = Math.min(...rs.map((r) => r.top));
    const x2 = Math.max(...rs.map((r) => r.right)), y2 = Math.max(...rs.map((r) => r.bottom));
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  };
  function ubicarNota(n, rect, lado) {
    const vw = innerWidth, vh = innerHeight, g = 40, m = 10, W = 450, MIN = 340;
    const libreDer = vw - 16 - (rect.x + rect.w + m + g), libreIzq = rect.x - m - g - 16;
    // Prefiere el lado pedido a tamaño completo; si no entra, achica la tarjeta (hasta MIN) antes de taparle algo al elemento.
    let lado2 = null, ancho = W;
    if (lado === 'izq' && libreIzq >= W) lado2 = 'izq';
    else if (lado !== 'izq' && libreDer >= W) lado2 = 'der';
    else if (libreDer >= W) lado2 = 'der';
    else if (libreIzq >= W) lado2 = 'izq';
    else if (Math.max(libreDer, libreIzq) >= MIN) { lado2 = libreDer >= libreIzq ? 'der' : 'izq'; ancho = Math.floor(Math.max(libreDer, libreIzq)); }
    n.style.width = ancho + 'px';
    const h = n.offsetHeight;
    let x, y = Math.min(Math.max(20, rect.y + rect.h / 2 - h / 2), vh - h - 150);
    if (lado2 === 'izq') x = rect.x - m - g - ancho;
    else if (lado2 === 'der') x = rect.x + rect.w + m + g;
    else { n.style.width = W + 'px'; x = Math.min(Math.max(16, rect.x + rect.w / 2 - W / 2), vw - W - 16); y = rect.y + rect.h + m + 24; if (y + n.offsetHeight > vh - 130) y = Math.max(16, rect.y - m - 24 - n.offsetHeight); }
    n.style.left = Math.round(x) + 'px'; n.style.top = Math.round(y) + 'px';
  }
  function pintar() {
    if (!seg) return;
    const rect = rectDe(seg.els), h = $('.hl'), t = $('.tag'), n = $('.nota'), m = 10;
    Object.assign(h.style, { left: rect.x - m + 'px', top: rect.y - m + 'px', width: rect.w + 2 * m + 'px', height: rect.h + 2 * m + 'px' });
    if (seg.etiqueta) { t.style.left = Math.max(16, rect.x - m) + 'px'; t.style.top = seg.lado === 'abajo' ? rect.y + rect.h + m + 14 + 'px' : Math.max(12, rect.y - m - 58) + 'px'; }
    if (seg.tarjeta) ubicarNota(n, rect, seg.lado);
    requestAnimationFrame(pintar);
  }

  // Solo cosmético para el video: la dirección ficticia de pruebas se muestra como la real.
  const REEMPLAZOS = [['tangoqr.example.com', 'tangoqr.net']];
  function limpiarTextos() {
    const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) for (const [a, b] of REEMPLAZOS) if (n.nodeValue.includes(a)) n.nodeValue = n.nodeValue.split(a).join(b);
  }
  let pendiente = false;
  const observador = new MutationObserver(() => { if (pendiente) return; pendiente = true; requestAnimationFrame(() => { pendiente = false; limpiarTextos(); }); });
  const vigilar = () => observador.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  if (document.documentElement) vigilar(); else document.addEventListener('DOMContentLoaded', vigilar);

  window.__v = {
    cursor(x, y, ms) { $('.cur').style.transitionDuration = (ms || 750) + 'ms'; $('.cur').style.transform = `translate(${x}px,${y}px)`; sessionStorage.setItem('__vcur', JSON.stringify({ x, y })); },
    clic(x, y) { const r = $('.rip'); r.style.left = x + 'px'; r.style.top = y + 'px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go'); },
    /** Resalta uno o varios elementos y, si se pide, muestra al lado una tarjeta de información. */
    seguir(els, etiqueta, lado, tarjeta) {
      const h = $('.hl'), t = $('.tag'), n = $('.nota');
      h.style.transition = 'opacity .35s'; // el recuadro nace en su lugar; después solo sigue al elemento
      if (etiqueta) { t.textContent = etiqueta; t.classList.add('on'); } else t.classList.remove('on');
      if (tarjeta) {
        n.classList.remove('on');
        n.innerHTML = `<div class="nh"><div class="ni">i</div><div class="nt">${tarjeta.titulo}</div></div><ul>${tarjeta.items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
      }
      const yaEstaba = !!seg;
      seg = { els, etiqueta, lado, tarjeta: !!tarjeta };
      const rect = rectDe(els);
      Object.assign(h.style, { left: rect.x - 10 + 'px', top: rect.y - 10 + 'px', width: rect.w + 20 + 'px', height: rect.h + 20 + 'px' });
      if (tarjeta) ubicarNota(n, rect, lado);
      void h.offsetWidth; h.classList.add('on'); if (tarjeta) { void n.offsetWidth; n.classList.add('on'); }
      if (!yaEstaba) requestAnimationFrame(pintar);
    },
    quitarResalte() { seg = null; $('.hl').classList.remove('on'); $('.tag').classList.remove('on'); $('.nota').classList.remove('on'); },
    subtitulo(texto, n) { const c = $('.cap'); if (!texto) { c.classList.remove('on'); return; }
      $('.n').textContent = n ?? ''; $('.n').style.display = n ? '' : 'none'; $('.t').innerHTML = texto; c.classList.add('on'); },
    cartel(o) { const c = $('.card');
      if (!o) { c.classList.remove('on'); return; }
      c.innerHTML = `<div class="fl" style="left:56px;top:50px">${FIL}</div><div class="fl" style="right:56px;top:50px;transform:scaleX(-1)">${FIL}</div>
        <div class="fl" style="left:56px;bottom:50px;transform:scaleY(-1)">${FIL}</div><div class="fl" style="right:56px;bottom:50px;transform:scale(-1)">${FIL}</div>
        ${o.logo ? '<img src="/logo-light.png">' : ''}${o.kicker ? `<div class="k">${o.kicker}</div>` : ''}<h1>${o.titulo}</h1><div class="ln"></div>${o.texto ? `<p>${o.texto}</p>` : ''}`;
      if (o.instante) { c.style.transition = 'none'; c.classList.add('on'); void c.offsetWidth; c.style.transition = ''; } else { void c.offsetWidth; c.classList.add('on'); } },
  };
})();
