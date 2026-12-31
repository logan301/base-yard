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
  let progs, meshes, slots, vaos, blank, shadeFbo, cur;
  const resetGl = () => {
    progs = []; meshes = []; slots = []; vaos = new Map();
    blank = gl.createVertexArray();
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADE, SHADE);
    for (const [k, v] of [['MIN_FILTER', 'LINEAR'], ['MAG_FILTER', 'LINEAR'], ['WRAP_S', 'CLAMP_TO_EDGE'], ['WRAP_T', 'CLAMP_TO_EDGE'], ['COMPARE_MODE', 'COMPARE_REF_TO_TEXTURE']])
      gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], gl[v]);
    shadeFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadeFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  };
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) console.error(gl.getShaderInfoLog(s));
    return s;
  };
  const vaoOf = (mesh, slot) => {
    const key = mesh * 1000 + slot;
    if (vaos.has(key)) return vaos.get(key);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, meshes[mesh].buf);
    [[3, 0], [3, 12], [2, 24], [1, 32]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, at); });
    gl.bindBuffer(gl.ARRAY_BUFFER, slots[slot].buf);
    for (const i of [4, 5]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, (i - 4) * 16); gl.vertexAttribDivisor(i, 1); }
    vaos.set(key, vao);
    return vao;
  };

  // ── Sound ────────────────────────────────────────────────────────────────────────────────────
  let audio = null;
  const clips = [];
  const wakeSound = () => {
    if (audio) { if (audio.state === 'suspended') audio.resume(); return; }
    try { audio = new AudioContext(); call('by_sound'); } catch { audio = null; }
  };

  // ── What Blood can ask for ───────────────────────────────────────────────────────────────────
  let locked = false, wantLock = false;
  const touch = matchMedia('(pointer: coarse)').matches;
  const grab = () => {
    if (touch) return;
    try { view.requestPointerLock()?.catch?.(() => {}); } catch {}
  };
  const env = {
    h_log: (p, n) => console.log(text(p, n)),
    h_prog: (id, vp, vn, fp, fn) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, text(vp, vn)));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, text(fp, fn)));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) console.error(gl.getProgramInfoLog(p));
      progs[id] = { p, u: gl.getUniformLocation(p, 'u') };
    },
    h_mesh: (id, p, n) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, nums(p, n), gl.STATIC_DRAW);
      meshes[id] = { buf, n: (n >>> 0) / 9 };
    },
    h_inst: (slot, p, n) => {
      const s = slots[slot] ??= { buf: gl.createBuffer(), n: 0 };
      s.n = (n >>> 0) / 8;
      if (!s.n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.bufferData(gl.ARRAY_BUFFER, nums(p, n), gl.DYNAMIC_DRAW);
    },
    h_pass: (target) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target ? shadeFbo : null);
      gl.viewport(0, 0, target ? SHADE : view.width, target ? SHADE : view.height);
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
    h_sky: () => { gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 3); },
    h_html: (ip, inn, p, n) => { $(text(ip, inn)).innerHTML = text(p, n); },
    h_class: (ip, inn, p, n, on) => $(text(ip, inn)).classList.toggle(text(p, n), !!on),
    h_save: (kp, kn, p, n) => put(text(kp, kn), text(p, n)),
    h_lock: (on) => { wantLock = !!on; if (on) grab(); else if (locked) document.exitPointerLock(); },
    h_sound: (id, p, n) => { const b = audio.createBuffer(1, n >>> 0, 22050); b.copyToChannel(nums(p, n).slice(), 0); clips[id] = b; },
    h_play: (id, vol, rate) => {
      if (!audio || !clips[id] || vol <= 0) return;
      const s = audio.createBufferSource(), g = audio.createGain();
      s.buffer = clips[id]; s.playbackRate.value = rate; g.gain.value = vol;
      s.connect(g).connect(audio.destination); s.start();
    },
    h_share: (p, n) => {
      const url = location.href.split('#')[0] + '#b=' + text(p, n);
      const done = (ok) => { if (!ok) history.replaceState(null, '', url); call('by_load', game, 'copied', ok ? 'yes' : 'no'); };
      setTimeout(() => (navigator.clipboard ? navigator.clipboard.writeText(url).then(() => done(true), () => done(false)) : done(false)));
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
  for (const k of ['best', 'set', 'base']) { const v = get(k); if (v) call('by_load', game, k, v); }
  const openLink = () => { const m = /^#b=([\w-]+)$/.exec(location.hash); if (m) call('by_load', game, 'link', m[1]); };
  openLink();
  addEventListener('hashchange', openLink);

  view.addEventListener('webglcontextlost', (e) => e.preventDefault());
  view.addEventListener('webglcontextrestored', () => { resetGl(); call('by_regpu', game); });

  // ── Input ────────────────────────────────────────────────────────────────────────────────────
  document.addEventListener('pointerlockchange', () => {
    const was = locked;
    locked = document.pointerLockElement === view;
    if (was && !locked && wantLock) call('by_ui', game, 'pause');
  });
  addEventListener('keydown', (e) => {
    if (e.target.matches?.('input') || e.metaKey || e.altKey) return;
    if (app.classList.contains('playing') && (['Space', 'Tab', 'Minus', 'Equal'].includes(e.code) || e.code.startsWith('Arrow') || e.ctrlKey)) e.preventDefault();
    if (!e.repeat) call('by_key', game, e.code, 1);
  });
  addEventListener('keyup', (e) => call('by_key', game, e.code, 0));
  addEventListener('blur', () => { for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'KeyC', 'KeyG', 'ControlLeft']) call('by_key', game, k, 0); });
  addEventListener('contextmenu', (e) => { if (e.target === view || app.classList.contains('playing')) e.preventDefault(); });
  view.addEventListener('wheel', (e) => { e.preventDefault(); call('by_wheel', game, e.deltaY); }, { passive: false });

  // With the pointer locked the mouse always looks. Without it (touch, or a refused lock), dragging looks and a tap clicks.
  let drag = null;
  view.addEventListener('pointerdown', (e) => {
    wakeSound();
    if (!app.classList.contains('playing')) return;
    if (locked) return call('by_press', game, e.button, 1);
    if (e.button === 2) return call('by_press', game, 2, 1);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 };
    view.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse') grab();
  });
  addEventListener('pointermove', (e) => {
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
      return;
    }
    if (e.pointerType === 'mouse') call('by_press', game, e.button, 0);
  });
  addEventListener('pointercancel', () => { drag = null; });

  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    wakeSound();
    b.blur?.();
    call('by_ui', game, b.dataset.a);
  });
  app.addEventListener('input', (e) => { if (e.target.dataset.i) call('by_set', game, e.target.dataset.i, +e.target.value); });
  for (const b of document.querySelectorAll('[data-k]')) {
    b.addEventListener('pointerdown', () => call('by_key', game, b.dataset.k, 1));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, () => call('by_key', game, b.dataset.k, 0));
  }
  const stick = $('stick'), knob = stick.firstElementChild;
  const steer = (e) => {
    const r = stick.getBoundingClientRect(), half = r.width / 2;
    let x = (e.clientX - r.left - half) / half, y = (e.clientY - r.top - half) / half;
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    knob.style.transform = `translate(${x * half * .6}px,${y * half * .6}px)`;
    call('by_stick', game, x, -y);
  };
  stick.addEventListener('pointerdown', (e) => { stick.setPointerCapture(e.pointerId); steer(e); });
  stick.addEventListener('pointermove', (e) => { if (stick.hasPointerCapture(e.pointerId)) steer(e); });
  for (const t of ['pointerup', 'pointercancel']) stick.addEventListener(t, () => { knob.style.transform = ''; call('by_stick', game, 0, 0); });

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
