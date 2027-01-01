// The only JavaScript here. It starts yard.wasm (built from src/*.blood) and lends it what only a
// browser has: WebGL, input, storage and sound. All game rules, 3D models, shaders and menus are Blood.
(async () => {
  const $ = (id) => document.getElementById(id);
  const app = $('app'), view = $('view');
  const fail = (msg) => { const f = $('fail'); f.textContent = msg; f.hidden = false; };
  const gl = view.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return fail('Base Yard needs WebGL 2. Turn on hardware acceleration in your browser settings, or try another browser.');

  let ex, game, dead = false;
  const mem = () => ex.memory.buffer;
  const text = (p, n) => new TextDecoder().decode(new Uint8Array(mem(), p >>> 0, n >>> 0));
  const nums = (p, n) => new Float32Array(mem(), p >>> 0, n >>> 0);

  // Calls into Blood. Strings are copied into its memory first.
  const call = (name, ...args) => {
    if (dead) return;
    const lent = [], flat = [];
    try {
      for (const a of args) {
        if (typeof a !== 'string') { flat.push(a); continue; }
        const b = new TextEncoder().encode(a);
        if (!b.length) { flat.push(0, 0); continue; }
        const p = ex.blood_alloc(b.length, 16) >>> 0;
        new Uint8Array(mem(), p, b.length).set(b);
        lent.push([p, b.length]); flat.push(p, b.length);
      }
      const r = ex[name](...flat);
      for (const [p, n] of lent) ex.blood_free(p, n);
      return r;
    } catch (e) {
      dead = true;
      console.error(e);
      document.exitPointerLock?.();
      fail('Something broke. Your base is saved: reload the page to carry on.');
    }
  };
  const put = (key, val) => { try { localStorage.setItem('by.' + key, val); } catch {} };
  const get = (key) => { try { return localStorage.getItem('by.' + key); } catch { return null; } };

  // ── WebGL ────────────────────────────────────────────────────────────────────────────────────
  const SHADE = 2048;
  const PIC = 192;
  let quiet, progs, meshes, slots, vaos, blank, shadeFbo, picFbo, cur, deck;
  const resetGl = () => {
    quiet = gl.getExtension('KHR_parallel_shader_compile');
    progs = []; meshes = []; slots = []; vaos = new Map(); deck = null;
    blank = gl.createVertexArray();
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADE, SHADE);
    for (const [k, v] of [['MIN_FILTER', 'LINEAR'], ['MAG_FILTER', 'LINEAR'], ['WRAP_S', 'CLAMP_TO_EDGE'], ['WRAP_T', 'CLAMP_TO_EDGE'], ['COMPARE_MODE', 'COMPARE_REF_TO_TEXTURE']])
      gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], gl[v]);
    shadeFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadeFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    picFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, picFbo);
    for (const [at, kind] of [[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]]) {
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, kind, PIC, PIC);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, rb);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.frontFace(gl.CW); // x right, y up, z forward
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  };
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    return s;
  };
  const vaoOf = (mesh, slot) => {
    const key = mesh * 4096 + slot;
    if (vaos.has(key)) return vaos.get(key);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, meshes[mesh].buf);
    [[3, 0], [3, 12], [2, 24], [1, 32]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, at); });
    gl.bindBuffer(gl.ARRAY_BUFFER, slots[slot].buf);
    for (const i of [4, 5, 6]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, (i - 4) * 16); gl.vertexAttribDivisor(i, 1); }
    vaos.set(key, vao);
    return vao;
  };

  // ── Sound ────────────────────────────────────────────────────────────────────────────────────
  let audio = null;
  const clips = [];
  let mix = null;
  // Every sound goes through a small, soft room and then a limiter, so a falling base never crackles.
  const mixer = () => {
    const rate = audio.sampleRate, n = Math.round(rate * .45), b = audio.createBuffer(2, n, rate);
    for (const c of [0, 1]) { const d = b.getChannelData(c); let y = 0; for (let i = 0; i < n; i++) { y += (Math.random() * 2 - 1 - y) * .2; d[i] = y * Math.min(1, i / rate / .012) * Math.exp(-i / rate / .07); } }
    const room = audio.createConvolver(), wet = audio.createGain(), lim = audio.createDynamicsCompressor(), out = audio.createGain();
    room.buffer = b; wet.gain.value = .26; out.gain.value = .85;
    lim.threshold.value = -9; lim.knee.value = 9; lim.ratio.value = 8; lim.attack.value = .006; lim.release.value = .2;
    mix = audio.createGain(); mix.connect(lim); mix.connect(room).connect(wet).connect(lim); lim.connect(out).connect(audio.destination);
  };
  const wakeSound = () => {
    if (audio) { if (audio.state !== 'running') audio.resume(); return; }
    try { audio = new AudioContext(); mixer(); call('by_sound'); } catch { audio = null; }
  };

  // ── What Blood can ask for ───────────────────────────────────────────────────────────────────
  let locked = false, wantLock = false;
  let touch = false;
  const grab = () => {
    if (touch) return;
    // Straight from the mouse, as the game reads it, without Windows' pointer speed. Browsers that can't do that get the plain lock.
    const plain = () => { try { view.requestPointerLock()?.catch?.(() => {}); } catch {} };
    try { view.requestPointerLock({ unadjustedMovement: true })?.catch?.((e) => { if (e.name === 'NotSupportedError') plain(); }); } catch { plain(); }
  };
  // Stays in the page: a loose file input can be thrown away before its file arrives.
  const picker = $('picker');
  picker.addEventListener('change', async () => {
    const f = picker.files[0];
    // Far bigger than any base: don't bother reading it, just let it be turned down.
    if (f) call('by_load', game, 'file', f.size > 6e7 ? '?' : await f.text().catch(() => '?'));
  });
  const pics = document.head.appendChild(document.createElement('style'));
  const big = document.createElement('canvas'); big.width = big.height = PIC;
  const env = {
    h_log: (p, n) => console.log(text(p, n)),
    h_prog: (id, vp, vn, fp, fn) => {
      const p = gl.createProgram(), parts = [compile(gl.VERTEX_SHADER, text(vp, vn)), compile(gl.FRAGMENT_SHADER, text(fp, fn))];
      for (const s of parts) gl.attachShader(p, s);
      gl.linkProgram(p);
      progs[id] = { p, parts, asked: 0 };
    },
    // Asking a program anything else before it has finished compiling stops the page, and often the whole browser, until it has.
    h_ready: (id) => {
      const g = progs[id];
      if (g.done) return 1;
      // A browser that can't tell us: let the menu appear first, then wait.
      if (quiet ? !gl.getProgramParameter(g.p, quiet.COMPLETION_STATUS_KHR) : ++g.asked < 10) return 0;
      if (!gl.getProgramParameter(g.p, gl.LINK_STATUS) && !gl.isContextLost()) console.error(gl.getProgramInfoLog(g.p), ...g.parts.map((s) => gl.getShaderInfoLog(s)));
      g.u = gl.getUniformLocation(g.p, 'u');
      const grain = gl.getUniformLocation(g.p, 'grain');
      if (grain) { gl.useProgram(g.p); gl.uniform1i(grain, 1); }
      const hulls = gl.getUniformLocation(g.p, 'deck');
      if (hulls) { gl.useProgram(g.p); gl.uniform1i(hulls, 2); }
      g.done = true;
      return 1;
    },
    h_grain: (p, n) => {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 256, 256);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(mem(), p >>> 0, n >>> 0));
      for (const k of ['MIN_FILTER', 'MAG_FILTER']) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], gl.NEAREST);
      gl.activeTexture(gl.TEXTURE0);
    },
    h_deck: (w, p, n) => {
      gl.activeTexture(gl.TEXTURE2);
      if (!deck) {
        gl.bindTexture(gl.TEXTURE_2D, deck = gl.createTexture());
        for (const [k, v] of [['MIN_FILTER', 'LINEAR'], ['MAG_FILTER', 'LINEAR'], ['WRAP_S', 'CLAMP_TO_EDGE'], ['WRAP_T', 'CLAMP_TO_EDGE']]) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], gl[v]);
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, (n >>> 0) / w, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(mem(), p >>> 0, n >>> 0));
      gl.activeTexture(gl.TEXTURE0);
    },
    h_mesh: (id, p, n) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, nums(p, n), gl.STATIC_DRAW);
      meshes[id] = { buf, n: (n >>> 0) / 9 };
    },
    h_inst: (slot, p, n) => {
      const s = slots[slot] ??= { buf: gl.createBuffer(), n: 0 };
      s.n = (n >>> 0) / 12;
      if (!s.n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.bufferData(gl.ARRAY_BUFFER, nums(p, n), gl.DYNAMIC_DRAW);
    },
    h_pass: (target) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, [null, shadeFbo, picFbo][target]);
      gl.viewport(0, 0, ...[[view.width, view.height], [SHADE, SHADE], [PIC, PIC]][target]);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
    },
    h_use: (id, p, n) => { cur = progs[id]; gl.useProgram(cur.p); if (cur.u) gl.uniform4fv(cur.u, nums(p, n)); },
    h_state: (b) => {
      const on = (cap, yes) => (yes ? gl.enable(cap) : gl.disable(cap));
      on(gl.BLEND, b & 1); gl.depthMask(!!(b & 2)); on(gl.CULL_FACE, b & 4); on(gl.POLYGON_OFFSET_FILL, b & 8);
      gl.polygonOffset(1.5, 3);
    },
    h_draw: (mesh, slot) => {
      if (!slots[slot]?.n || !meshes[mesh]) return;
      gl.bindVertexArray(vaoOf(mesh, slot));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, meshes[mesh].n, slots[slot].n);
    },
    // The picture just drawn becomes a CSS background for `.ic-<id>`, at half size for smooth edges.
    h_icon: (id) => {
      const px = new Uint8Array(PIC * PIC * 4);
      gl.readPixels(0, 0, PIC, PIC, gl.RGBA, gl.UNSIGNED_BYTE, px);
      big.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), PIC), 0, 0);
      const small = document.createElement('canvas'); small.width = small.height = PIC / 2;
      const c = small.getContext('2d');
      c.imageSmoothingQuality = 'high'; c.scale(1, -1); c.drawImage(big, 0, -PIC / 2, PIC / 2, PIC / 2);
      small.toBlob((b) => { if (b) pics.sheet.insertRule(`.ic-${id}{background-image:url(${URL.createObjectURL(b)})}`); });
    },
    h_sky: () => { gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 3); },
    h_html: (ip, inn, p, n) => { $(text(ip, inn)).innerHTML = text(p, n); },
    h_class: (ip, inn, p, n, on) => $(text(ip, inn)).classList.toggle(text(p, n), !!on),
    h_give: (p, n) => {
      const a = document.createElement('a'), d = new Date(), two = (x) => String(x).padStart(2, '0');
      a.href = URL.createObjectURL(new Blob([text(p, n)], { type: 'text/plain' }));
      a.download = `base-yard-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    },
    h_ask: () => { picker.value = ''; picker.click(); },
    h_save: (kp, kn, p, n) => put(text(kp, kn), text(p, n)),
    h_lock: (on) => { wantLock = !!on; if (on) grab(); else if (locked) document.exitPointerLock(); },
    h_sound: (id, p, n) => { const b = audio.createBuffer(1, n >>> 0, 44100); b.copyToChannel(nums(p, n).slice(), 0); clips[id] = b; },
    h_play: (id, vol, rate) => {
      if (!audio || !clips[id] || vol <= 0) return;
      const s = audio.createBufferSource(), g = audio.createGain();
      s.buffer = clips[id]; s.playbackRate.value = rate; g.gain.value = vol;
      s.connect(g).connect(mix); s.start();
    },
  };

  // ── Start ────────────────────────────────────────────────────────────────────────────────────
  try {
    const res = await fetch('yard.wasm');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    ex = (await WebAssembly.instantiate(await res.arrayBuffer(), { env })).instance.exports;
  } catch (e) { console.error(e); return fail('The game file did not load. Check your connection and reload.'); }
  ex.__wasm_call_ctors?.();
  resetGl();
  game = call('by_boot');
  for (const ks of [['set3', 'set2'], ['base3', 'base2'], ['belt4', 'belt3'], ['dummies'], ['boat1'], ['boatbelt1'], ['mode']]) { const k = ks.find(get); if (k) call('by_load', game, k, get(k)); }

  view.addEventListener('webglcontextlost', (e) => e.preventDefault());
  view.addEventListener('webglcontextrestored', () => { resetGl(); call('by_regpu', game); });

  // On-screen buttons show while fingers are in use, and go away when a mouse is.
  const fingers = (on) => { if (touch !== on) { touch = on; app.classList.toggle('touch', on); call('by_ui', game, 'touch:' + +on); } };
  const phone = matchMedia('(pointer: coarse)').matches;
  fingers(phone);

  // Crouch is Ctrl, so crouching forward is Ctrl+W, which closes the tab. Chrome, Brave and Edge give a page that key only in
  // full screen, so play there. Macs close with Cmd+W, and Firefox never lets go of the key: those keep their window.
  const fills = !phone && !!navigator.userAgentData && navigator.userAgentData.platform !== 'macOS';
  let fillDue = false;
  const fill = () => {
    // Needs a fresh click or key press. Without one, the next one does it.
    if (!fillDue || !locked || !navigator.userActivation?.isActive) return;
    fillDue = false;
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.()?.catch?.(() => {});
  };
  // In full screen the browser keeps Esc for leaving it, so the inventory never hears it.
  document.addEventListener('fullscreenchange', () => {
    if (fills && !document.fullscreenElement && app.classList.contains('bag')) for (const on of [1, 0]) call('by_key', game, 'Escape', on);
  });

  // ── Input ────────────────────────────────────────────────────────────────────────────────────
  document.addEventListener('pointerlockchange', () => {
    const was = locked;
    locked = document.pointerLockElement === view;
    if (was && !locked && wantLock) call('by_ui', game, 'pause');
    if (locked && !was) { fillDue = fills; fill(); }
  });
  addEventListener('keydown', (e) => {
    fill();
    const typing = e.target.matches?.('input[type=search],input[type=number]');
    if (typing && e.key === 'Enter') e.target.blur();
    if (typing && e.code !== 'Tab' && e.code !== 'Escape' || e.metaKey || e.altKey) return;
    if (typing) e.target.blur();
    if (app.classList.contains('playing') && (['Space', 'Tab'].includes(e.code) || e.code.startsWith('Arrow') || e.ctrlKey)) e.preventDefault();
    if (!e.repeat) call('by_key', game, e.code, 1);
  });
  addEventListener('keyup', (e) => call('by_key', game, e.code, 0));
  addEventListener('blur', () => { for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'KeyC', 'KeyE', 'ControlLeft']) call('by_key', game, k, 0); });
  // Where full screen can't keep Ctrl+W from closing the tab, ask first.
  addEventListener('beforeunload', (e) => { if (locked) e.preventDefault(); });
  addEventListener('contextmenu', (e) => { if (e.target === view || app.classList.contains('playing')) e.preventDefault(); });
  view.addEventListener('wheel', (e) => { e.preventDefault(); call('by_wheel', game, e.deltaY); }, { passive: false });

  // With the pointer locked the mouse always looks. Without it (touch, or a refused lock), dragging looks and a tap clicks.
  let drag = null;
  view.addEventListener('pointerdown', (e) => {
    wakeSound();
    fill();
    if (!app.classList.contains('playing')) return;
    if (locked) return call('by_press', game, e.button, 1);
    if (e.button === 2) return call('by_press', game, 2, 1);
    if (drag && e.pointerType !== 'mouse') return;
    if (touch && $('wheel').firstChild) call('by_ui', game, 'ring');
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 };
    view.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse') grab();
  });
  addEventListener('pointermove', (e) => {
    // A mouse button that changes while another is held comes as a move, not as a pointerdown or pointerup.
    if (e.pointerType === 'mouse' && e.button >= 0 && app.classList.contains('playing') && (locked || !e.target.closest?.('[data-a]'))) {
      call('by_press', game, e.button, e.buttons & [1, 4, 2][e.button] ? 1 : 0);
    }
    if (locked || (e.buttons & 2 && e.pointerType === 'mouse')) return call('by_look', game, e.movementX, e.movementY);
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY; drag.far += Math.abs(dx) + Math.abs(dy);
    const k = e.pointerType === 'mouse' ? 1 : 2.4;
    call('by_look', game, dx * k, dy * k);
  });
  addEventListener('pointerup', (e) => {
    if (drag && drag.id === e.pointerId) {
      if (drag.far < 6 && e.pointerType === 'mouse' && !locked) call('by_press', game, 0, 1);
      drag = null;
      if (e.button !== 2) return;
    }
    if (e.pointerType === 'mouse') call('by_press', game, e.button, 0);
  });
  addEventListener('pointercancel', (e) => { if (drag?.id === e.pointerId) drag = null; });

  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    wakeSound();
    b.blur?.();
    // Android can hide its bars, which a phone held sideways has no room for. iPhones say no, and that is fine.
    if (b.dataset.a === 'play' && phone && !document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: 'hidden' })?.catch?.(() => {});
    call('by_ui', game, b.dataset.a);
  });
  app.addEventListener('input', (e) => {
    const { i, t } = e.target.dataset;
    // A half-typed number waits until it is one the setting can take.
    if (i && e.target.value !== '' && !e.target.validity.rangeUnderflow && !e.target.validity.rangeOverflow) {
      call('by_set', game, i, +e.target.value);
      for (const o of app.querySelectorAll(`[data-i="${i}"]`)) { if (o !== e.target) o.value = e.target.value; o.dataset.ok = e.target.value; }
    }
    if (t) { call('by_text', game, t, e.target.value); $('grid').scrollTop = 0; }
  });
  app.addEventListener('change', (e) => {
    const t = e.target;
    if (t.type === 'number' && (t.value === '' || t.validity.rangeUnderflow || t.validity.rangeOverflow)) t.value = t.dataset.ok ?? t.defaultValue;
  });
  // The inventory: hover and press a number, click, or drag to and from the belt.
  $('bag').addEventListener('pointerover', (e) => call('by_ui', game, 'over:' + (e.target.closest('[data-over]')?.dataset.over ?? 9999)));
  $('bag').addEventListener('pointerleave', () => call('by_ui', game, 'over:9999'));
  $('tabs').addEventListener('click', () => { $('find').value = ''; call('by_text', game, 'find', ''); $('grid').scrollTop = 0; });
  let dragged = '';
  app.addEventListener('dragstart', (e) => {
    const b = e.target.closest?.('[data-drag]');
    if (!b) return;
    dragged = b.dataset.drag; e.dataTransfer.setData('text/plain', dragged);
    const r = b.firstElementChild.getBoundingClientRect(); e.dataTransfer.setDragImage(b.firstElementChild, r.width / 2, r.height / 2);
  });
  app.addEventListener('dragover', (e) => { if (dragged) e.preventDefault(); });
  app.addEventListener('drop', (e) => {
    if (!dragged) return;
    e.preventDefault();
    call('by_ui', game, `drop:${dragged},${e.target.closest('[data-slot]')?.dataset.slot ?? 9}`);
    dragged = '';
  });
  addEventListener('dragend', () => { dragged = ''; });

  // Fingers on the buttons, the belt and the wheel act as they land. Waiting for a click would not do: browsers
  // don't send one for a second finger, so nothing could be placed while walking. The inventory scrolls, so it keeps clicks.
  const hud = $('hud'), wheel = $('wheel'), downs = new Map();
  let ours = false;
  const onWheel = (e, up) => { const r = wheel.getBoundingClientRect(), h = r.width / 2; if (h) call('by_finger', game, (e.clientX - r.left) / h - 1, (e.clientY - r.top) / h - 1, up); };
  addEventListener('pointerdown', (e) => fingers(e.pointerType !== 'mouse'), true);
  hud.addEventListener('pointerdown', (e) => {
    ours = e.pointerType !== 'mouse' && !app.classList.contains('bag');
    if (!ours) return;
    if (e.target === wheel) {
      wheel.setPointerCapture(e.pointerId);
      onWheel(e, 0);
      downs.set(e.pointerId, { move: (m) => onWheel(m, 0), up: (u) => { if (u.type === 'pointerup') onWheel(u, 1); } });
      return;
    }
    const b = e.target.closest('button');
    if (!b) return;
    const { a, k, p } = b.dataset;
    b.classList.add('down');
    downs.set(e.pointerId, { up: () => { b.classList.remove('down'); if (k) call('by_key', game, k, 0); if (p) call('by_press', game, +p, 0); } });
    if (k) call('by_key', game, k, 1); else if (p) call('by_press', game, +p, 1); else call('by_ui', game, a);
  });
  // No click, zoom or long-press menu after a touch that has already been dealt with.
  hud.addEventListener('touchstart', (e) => { if (ours) e.preventDefault(); }, { passive: false });
  addEventListener('pointermove', (e) => downs.get(e.pointerId)?.move?.(e));
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { const d = downs.get(e.pointerId); downs.delete(e.pointerId); d?.up(e); });
  // Phones stop the sound when a call comes in or the page goes to the background.
  addEventListener('touchend', () => { if (audio) wakeSound(); });

  const stick = $('stick'), ring = stick.firstElementChild, knob = ring.firstElementChild;
  let thumb = null;
  const steer = (e) => {
    let x = (e.clientX - thumb.x) / thumb.half, y = (e.clientY - thumb.y) / thumb.half;
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    knob.style.transform = `translate(${x * thumb.half * .6}px,${y * thumb.half * .6}px)`;
    call('by_stick', game, x, -y);
  };
  stick.addEventListener('pointerdown', (e) => {
    if (thumb) return;
    stick.setPointerCapture(e.pointerId);
    const r = ring.getBoundingClientRect(), half = r.width / 2, x = r.left + half, y = r.top + half;
    // Never closer to the edge of the screen than where it rests, so there is room to pull it every way.
    thumb = { id: e.pointerId, half, x: Math.max(x, e.clientX), y: Math.min(y, e.clientY) };
    ring.style.transform = `translate(${thumb.x - x}px,${thumb.y - y}px)`;
    steer(e);
  });
  stick.addEventListener('pointermove', (e) => { if (thumb?.id === e.pointerId) steer(e); });
  for (const t of ['pointerup', 'pointercancel']) stick.addEventListener(t, (e) => {
    if (thumb?.id !== e.pointerId) return;
    thumb = null; ring.style.transform = knob.style.transform = ''; call('by_stick', game, 0, 0);
  });

  // ── Frames ───────────────────────────────────────────────────────────────────────────────────
  // Sharpness drops a notch when frames run long, so weak laptops and phones stay smooth.
  let last = performance.now(), sharp = Math.min(devicePixelRatio || 1, 2), slow = 0, count = 0;
  const frame = (now) => {
    if (dead) return;
    const ms = now - last; last = now;
    if (++count > 60 && ms < 200) {
      slow = slow * .95 + ms * .05;
      if (slow > 24 && sharp > .6) { sharp *= .85; slow = 16; count = 0; }
    }
    const w = Math.max(1, Math.round(view.clientWidth * sharp)), h = Math.max(1, Math.round(view.clientHeight * sharp));
    if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
    call('by_frame', game, ms / 1000, w, h);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();
