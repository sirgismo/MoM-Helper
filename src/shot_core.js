// ---------- screenshot reader ----------
// Finds the souvenir grid in a screenshot of the game's collection panel and works out
// which souvenirs are grey. Nothing in here touches the page: pixels in, list positions out.
const ShotReader = (() => {
  const CELL = 52;   // the screenshot is rescaled until neighbouring icons are this many pixels apart
  const S = 32;      // width of a souvenir picture at that scale
  const R = 14;      // radius of the round part of an icon that gets compared
  const MX = [], MY = [];
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (x * x + y * y <= R * R) { MX.push(x); MY.push(y); }
  const M = MX.length;

  const WEAK = 0.5;        // a match below this is shown to the person as doubtful
  const GREY_SAT = 20;     // average saturation (0-255) below which an icon counts as grey
  const MIN_SD = 8;        // a cell flatter than this holds no icon

  // weights for resampling n input pixels to n2: area average when shrinking, linear when enlarging
  function taps(n, n2) {
    const s = n2 / n, start = new Int32Array(n2), count = new Int32Array(n2), at = new Int32Array(n2), w = [];
    for (let i = 0; i < n2; i++) {
      at[i] = w.length;
      if (s < 1) {
        const a = i / s, b = Math.min(n, (i + 1) / s);
        const i0 = Math.floor(a), i1 = Math.max(i0 + 1, Math.min(n, Math.ceil(b)));
        let sum = 0;
        for (let k = i0; k < i1; k++) { const v = Math.max(0, Math.min(b, k + 1) - Math.max(a, k)); w.push(v); sum += v; }
        for (let k = at[i]; k < w.length; k++) w[k] /= sum || 1;
        start[i] = i0; count[i] = i1 - i0;
      } else {
        const c = (i + 0.5) / s - 0.5, f = Math.floor(c), t = c - f;
        const i0 = Math.max(0, Math.min(n - 1, f)), i1 = Math.max(0, Math.min(n - 1, f + 1));
        start[i] = i0;
        if (i0 === i1) { count[i] = 1; w.push(1); } else { count[i] = 2; w.push(1 - t, t); }
      }
    }
    return { start, count, at, w: Float32Array.from(w) };
  }
  // one colour channel of an RGBA picture, resized to w2 x h2
  function resizeChannel(rgba, w, h, ch, w2, h2, tx, ty) {
    const tmp = new Float32Array(w2 * h);
    for (let y = 0; y < h; y++) {
      const row = y * w * 4 + ch, o = y * w2;
      for (let x = 0; x < w2; x++) {
        let acc = 0;
        const s0 = tx.start[x], n = tx.count[x], a = tx.at[x];
        for (let k = 0; k < n; k++) acc += rgba[row + (s0 + k) * 4] * tx.w[a + k];
        tmp[o + x] = acc;
      }
    }
    const out = new Float32Array(w2 * h2);
    for (let y = 0; y < h2; y++) {
      const s0 = ty.start[y], n = ty.count[y], a = ty.at[y], o = y * w2;
      for (let k = 0; k < n; k++) {
        const wt = ty.w[a + k], src = (s0 + k) * w2;
        for (let x = 0; x < w2; x++) out[o + x] += tmp[src + x] * wt;
      }
    }
    return out;
  }
  const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

  // the 184 souvenir pictures (RGBA, any square size) as comparison vectors
  function prepare(icons) {
    const N = icons.length, RV = new Float32Array(N * M);
    icons.forEach((ic, i) => {
      const tx = taps(ic.width, S), ty = taps(ic.height, S);
      const r = resizeChannel(ic.data, ic.width, ic.height, 0, S, S, tx, ty);
      const g = resizeChannel(ic.data, ic.width, ic.height, 1, S, S, tx, ty);
      const b = resizeChannel(ic.data, ic.width, ic.height, 2, S, S, tx, ty);
      const v = new Float32Array(M);
      let mean = 0;
      for (let k = 0; k < M; k++) { const p = (S / 2 + MY[k]) * S + S / 2 + MX[k]; v[k] = lum(r[p], g[p], b[p]); mean += v[k]; }
      mean /= M;
      let nn = 0;
      for (let k = 0; k < M; k++) { v[k] -= mean; nn += v[k] * v[k]; }
      nn = Math.sqrt(nn) || 1;
      for (let k = 0; k < M; k++) RV[i * M + k] = v[k] / nn;
    });
    return { N, RV };
  }

  // grey picture shrunk by a whole factor k (used only to find the grid)
  function shrinkGrey(rgba, w, h, k) {
    const wk = Math.floor(w / k), hk = Math.floor(h / k), out = new Float32Array(wk * hk), inv = 1 / (k * k);
    for (let y = 0; y < hk; y++) for (let x = 0; x < wk; x++) {
      let acc = 0;
      for (let b = 0; b < k; b++) {
        let p = ((y * k + b) * w + x * k) * 4;
        for (let a = 0; a < k; a++, p += 4) acc += lum(rgba[p], rgba[p + 1], rgba[p + 2]);
      }
      out[y * wk + x] = acc * inv;
    }
    return { g: out, w: wk, h: hk };
  }

  // Distance between neighbouring icons. Every icon sits in the same frame, so the picture
  // repeats itself when shifted by exactly one icon, sideways and downwards.
  function findPitch(g, w, h, lo, hi) {
    const dx = new Float32Array(w * h), dy = new Float32Array(w * h);
    let ex = 0, ey = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = y * w + x, a = g[p + 1] - g[p - 1], b = g[p + w] - g[p - w];
      dx[p] = a; dy[p] = b; ex += a * a; ey += b * b;
    }
    ex /= w * h; ey /= w * h;
    if (ex < 1 || ey < 1) return null;
    const limX = Math.floor(w / 2.2), limY = Math.floor(h / 2.2);
    const memo = new Map();
    const corr = d => {
      if (memo.has(d)) return memo.get(d);
      let sum = 0, parts = 0;
      if (d <= limX) {
        let acc = 0, n = 0;
        for (let y = 1; y < h - 1; y += 2) { const o = y * w; for (let x = 1; x < w - 1 - d; x++) acc += dx[o + x] * dx[o + x + d]; n += w - 2 - d; }
        sum += acc / n / ex; parts++;
      }
      if (d <= limY) {
        let acc = 0, n = 0;
        for (let y = 1; y < h - 1 - d; y++) { const o = y * w, o2 = (y + d) * w; for (let x = 1; x < w - 1; x += 2) acc += dy[o + x] * dy[o2 + x]; n += (w - 2) >> 1; }
        sum += acc / n / ey; parts++;
      }
      const v = parts ? sum / parts : -1;
      memo.set(d, v);
      return v;
    };
    hi = Math.min(hi, Math.max(limX, limY));
    if (hi <= lo + 2) return null;
    let best = -1, bestD = 0;
    for (let d = lo; d <= hi; d++) { const v = corr(d); if (v > best) { best = v; bestD = d; } }
    // a shift of two icons repeats as well: take the shortest shift that repeats about as strongly
    let d0 = bestD;
    for (let d = lo + 1; d < bestD; d++) {
      const v = corr(d);
      if (v >= 0.8 * best && v >= corr(d - 1) && v >= corr(d + 1)) { d0 = d; break; }
    }
    const peak = c => {            // position of a peak to a fraction of a pixel
      const a = corr(c - 1), b = corr(c), e = corr(c + 1), den = a - 2 * b + e;
      return c + (den < 0 ? 0.5 * (a - e) / den : 0);
    };
    let p = peak(d0);
    const strength = corr(d0);
    // sharpen it on shifts of several icons
    for (let m = 2; m <= 6; m++) {
      const c = Math.round(p * m);
      if (c + 3 > Math.max(limX, limY)) break;
      let bv = -1, bd = c;
      for (let d = c - 2; d <= c + 2; d++) { const v = corr(d); if (v > bv) { bv = v; bd = d; } }
      if (bv < 0.5 * strength || bd === c - 2 || bd === c + 2) break;
      p = peak(bd) / m;
    }
    return { p, strength };
  }

  // Where the icon centres fall inside one repeat: average all repeats into one tile,
  // then look for the bright disc on the dark surround.
  function findPhase(g, w, h, p) {
    const T = Math.max(8, Math.round(p)), tile = new Float32Array(T * T), cnt = new Float32Array(T * T);
    const bx = new Int32Array(w), by = new Int32Array(h);
    for (let x = 0; x < w; x++) bx[x] = Math.min(T - 1, Math.floor((x - Math.floor(x / p) * p) * T / p));
    for (let y = 0; y < h; y++) by[y] = Math.min(T - 1, Math.floor((y - Math.floor(y / p) * p) * T / p));
    for (let y = 0; y < h; y++) { const o = y * w, t = by[y] * T; for (let x = 0; x < w; x++) { tile[t + bx[x]] += g[o + x]; cnt[t + bx[x]]++; } }
    for (let i = 0; i < T * T; i++) tile[i] /= cnt[i] || 1;
    const rin = 0.3 * T, rout = 0.44 * T, inX = [], inY = [], outX = [], outY = [];
    for (let y = -(T >> 1); y < T - (T >> 1); y++) for (let x = -(T >> 1); x < T - (T >> 1); x++) {
      const d = Math.hypot(x, y);
      if (d <= rin) { inX.push(x); inY.push(y); } else if (d >= rout) { outX.push(x); outY.push(y); }
    }
    let best = -1e9, ax = 0, ay = 0;
    for (let cy = 0; cy < T; cy++) for (let cx = 0; cx < T; cx++) {
      let a = 0, b = 0;
      for (let k = 0; k < inX.length; k++) a += tile[((cy + inY[k] + T) % T) * T + (cx + inX[k] + T) % T];
      for (let k = 0; k < outX.length; k++) b += tile[((cy + outY[k] + T) % T) * T + (cx + outX[k] + T) % T];
      const v = a / inX.length - b / outX.length;
      if (v > best) { best = v; ax = cx; ay = cy; }
    }
    return { x: (ax + 0.5) * p / T, y: (ay + 0.5) * p / T };
  }

  const fail = (why, extra) => Object.assign({ ok: false, why }, extra || {});

  // shot: { data: RGBA bytes, width, height }.  refs: what prepare() returned, in list order.
  function read(shot, refs, debug) {
    const W = shot.width, H = shot.height, data = shot.data, N = refs.N, RV = refs.RV;
    if (W < 120 || H < 80) return fail('small');

    // 1. spacing and position of the grid, on a reduced copy
    const k = Math.max(1, Math.ceil(Math.max(W, H) / 1100));
    const small = shrinkGrey(data, W, H, k);
    const pit = findPitch(small.g, small.w, small.h, Math.max(6, Math.floor(24 / k)), Math.ceil(260 / k));
    if (!pit || pit.strength < 0.08) return fail('nogrid', { stage: 'pitch', pit });
    const P = pit.p * k;
    const ph = findPhase(small.g, small.w, small.h, pit.p);
    const cxN = ph.x * k - 0.5, cyN = ph.y * k - 0.5;       // one icon centre, in screenshot pixels

    // 2. rescale the whole screenshot so icons are CELL apart
    const W2 = Math.round(W * CELL / P), H2 = Math.round(H * CELL / P);
    if (W2 < CELL || H2 < CELL || W2 * H2 > 9e6) return fail('scale', { P });
    const tx = taps(W, W2), ty = taps(H, H2);
    const grey = resizeChannel(data, W, H, 0, W2, H2, tx, ty);
    const sat = new Float32Array(W2 * H2);
    {
      const g = resizeChannel(data, W, H, 1, W2, H2, tx, ty), b = resizeChannel(data, W, H, 2, W2, H2, tx, ty);
      for (let i = 0; i < W2 * H2; i++) {
        const r = grey[i], mx = Math.max(r, g[i], b[i]), mn = Math.min(r, g[i], b[i]);
        sat[i] = mx > 0 ? 255 * (mx - mn) / mx : 0;
        grey[i] = lum(r, g[i], b[i]);
      }
    }
    let px = P * W2 / W, py = P * H2 / H;
    let ox = (cxN + 0.5) * W2 / W - 0.5, oy = (cyN + 0.5) * H2 / H - 0.5;
    ox -= Math.floor(ox / px) * px; oy -= Math.floor(oy / py) * py;

    // the round part of the picture around (cx, cy) as a comparison vector; null if it runs off the edge
    const v = new Float32Array(M);
    const patch = (cx, cy) => {
      if (cx - R < 0 || cy - R < 0 || cx + R >= W2 || cy + R >= H2) return null;
      let mean = 0;
      for (let i = 0; i < M; i++) { v[i] = grey[(cy + MY[i]) * W2 + cx + MX[i]]; mean += v[i]; }
      mean /= M;
      let nn = 0;
      for (let i = 0; i < M; i++) { v[i] -= mean; nn += v[i] * v[i]; }
      const sd = Math.sqrt(nn / M);
      if (nn > 1e-6) { const inv = 1 / Math.sqrt(nn); for (let i = 0; i < M; i++) v[i] *= inv; }
      return sd;
    };
    const meanSat = (cx, cy) => { let a = 0; for (let i = 0; i < M; i++) a += sat[(cy + MY[i]) * W2 + cx + MX[i]]; return a / M; };
    // best match of every souvenir to the icon near (cx, cy), trying small shifts
    const match = (cx, cy, reach, out) => {
      let best = -2, bi = -1, bdx = 0, bdy = 0;
      if (out) out.fill(-1);
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        if (patch(cx + dx, cy + dy) === null) continue;
        for (let r = 0, base = 0; r < N; r++, base += M) {
          let acc = 0;
          for (let i = 0; i < M; i++) acc += v[i] * RV[base + i];
          if (out && acc > out[r]) out[r] = acc;
          if (acc > best) { best = acc; bi = r; bdx = dx; bdy = dy; }
        }
      }
      return { score: best, ref: bi, dx: bdx, dy: bdy };
    };
    const lattice = () => {
      const cells = [];
      const nx = Math.floor((W2 - 1 - ox) / px) + 1, ny = Math.floor((H2 - 1 - oy) / py) + 1;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const cx = Math.round(ox + i * px), cy = Math.round(oy + j * py);
        const sd = patch(cx, cy);
        if (sd === null) continue;
        cells.push({ i, j, cx, cy, sd });
      }
      return { cells, nx, ny };
    };

    // 3. fine-tune spacing and position on a spread of icons
    let lat = lattice();
    let busy = lat.cells.filter(c => c.sd >= MIN_SD);
    if (busy.length < 6) return fail('nogrid', { stage: 'cells', P });
    const step = Math.max(1, busy.length / 64), fit = [];
    for (let t = 0; t < busy.length; t += step) {
      const c = busy[Math.floor(t)], m = match(c.cx, c.cy, 3, null);
      if (m.score >= 0.7) fit.push({ i: c.i, j: c.j, x: c.cx + m.dx, y: c.cy + m.dy, ex: c.cx + m.dx - (ox + c.i * px), ey: c.cy + m.dy - (oy + c.j * py) });
    }
    if (debug) debug.fit = fit.length;
    if (fit.length < 6) return fail('nogrid', { stage: 'fit', P, found: fit.length });
    const line = (pts, kx, ke) => {          // least squares e = a + b * x, with one pass of outlier removal
      let use = pts, a = 0, b = 0;
      for (let pass = 0; pass < 2; pass++) {
        let sx = 0, se = 0, sxx = 0, sxe = 0;
        const n = use.length;
        use.forEach(q => { sx += q[kx]; se += q[ke]; sxx += q[kx] * q[kx]; sxe += q[kx] * q[ke]; });
        const den = n * sxx - sx * sx;
        b = Math.abs(den) > 1e-9 ? (n * sxe - sx * se) / den : 0;
        a = (se - b * sx) / n;
        const kept = use.filter(q => Math.abs(q[ke] - a - b * q[kx]) <= 1.5);
        if (kept.length < 6 || kept.length === use.length) break;
        use = kept;
      }
      return { a, b };
    };
    const fx = line(fit, 'i', 'ex'), fy = line(fit, 'j', 'ey');
    ox += fx.a; px += fx.b; oy += fy.a; py += fy.b;

    // 4. Every icon sits in the same round frame. Learn what that frame looks like in this
    //    screenshot from the icons just matched, then use it to tell icon cells from anything else.
    const FX = [], FY = [];
    for (let y = -25; y <= 25; y++) for (let x = -25; x <= 25; x++) { const d = Math.hypot(x, y); if (d >= 16.5 && d <= 25.5) { FX.push(x); FY.push(y); } }
    const F = FX.length, ring = new Float32Array(F), seenPx = new Uint8Array(F);
    const readRing = (cx, cy) => {            // returns how many frame pixels are inside the picture
      let n = 0;
      for (let q = 0; q < F; q++) {
        const X = cx + FX[q], Y = cy + FY[q];
        if (X < 0 || Y < 0 || X >= W2 || Y >= H2) seenPx[q] = 0; else { seenPx[q] = 1; ring[q] = grey[Y * W2 + X]; n++; }
      }
      return n;
    };
    const frame = new Float32Array(F);
    const likeFrame = n => {                  // correlation of the ring just read with the learnt frame
      let ma = 0, mb = 0;
      for (let q = 0; q < F; q++) if (seenPx[q]) { ma += ring[q]; mb += frame[q]; }
      ma /= n; mb /= n;
      let ab = 0, aa = 0, bb = 0;
      for (let q = 0; q < F; q++) if (seenPx[q]) { const u = ring[q] - ma, w = frame[q] - mb; ab += u * w; aa += u * u; bb += w * w; }
      return aa > 1e-6 && bb > 1e-12 ? ab / Math.sqrt(aa * bb) : 0;
    };
    const learn = pts => {
      const acc = new Float32Array(F);
      let used = 0;
      pts.forEach(q => {
        if (readRing(q.x, q.y) < F) return;
        let m = 0;
        for (let t = 0; t < F; t++) m += ring[t];
        m /= F;
        let nn = 0;
        for (let t = 0; t < F; t++) nn += (ring[t] - m) * (ring[t] - m);
        if (nn < 1e-6) return;
        nn = Math.sqrt(nn);
        for (let t = 0; t < F; t++) acc[t] += (ring[t] - m) / nn;
        used++;
      });
      if (used) frame.set(acc);
      return used;
    };
    let teach = fit.filter(q => Math.abs(q.ex - fx.a - fx.b * q.i) <= 1.5 && Math.abs(q.ey - fy.a - fy.b * q.j) <= 1.5);
    if (learn(teach) < 4) return fail('nogrid', { stage: 'frame', P });
    teach = teach.filter(q => { const n = readRing(q.x, q.y); return n === F && likeFrame(n) >= 0.6; });
    if (learn(teach) < 4) return fail('nogrid', { stage: 'frame2', P });

    // 5. test every grid position for a frame, and line each icon up on its own frame
    const nx = Math.floor((W2 - 1 - ox) / px) + 1, ny = Math.floor((H2 - 1 - oy) / py) + 1;
    const at = new Map(), cells = [];
    // one position past each edge is looked at too, so an icon sliced by the edge still shows up
    for (let j = -1; j <= ny; j++) for (let i = -1; i <= nx; i++) {
      const cx = Math.round(ox + i * px), cy = Math.round(oy + j * py);
      let best = -1, bx = 0, by = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const n = readRing(cx + dx, cy + dy);
        if (n < 0.2 * F) continue;
        const f = likeFrame(n);
        if (f > best) { best = f; bx = dx; by = dy; }
      }
      const c = { i, j, cx: cx + bx, cy: cy + by, frame: best, judged: best > -1 };
      c.icon = best >= 0.6;
      c.whole = c.icon && c.cx - R - 1 >= 0 && c.cy - R - 1 >= 0 && c.cx + R + 1 < W2 && c.cy + R + 1 < H2;
      at.set(i + ',' + j, c);
      cells.push(c);
    }
    // the collection is the biggest connected patch of icons
    const seen = new Set();
    let block = [];
    cells.forEach(c0 => {
      if (!c0.whole || seen.has(c0)) return;
      const comp = [], todo = [c0];
      seen.add(c0);
      while (todo.length) {
        const c = todo.pop();
        comp.push(c);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([a, b]) => {
          const n = at.get((c.i + a) + ',' + (c.j + b));
          if (n && n.whole && !seen.has(n)) { seen.add(n); todo.push(n); }
        });
      }
      if (comp.length > block.length) block = comp;
    });
    if (debug) Object.assign(debug, { P, strength: pit.strength, block: block.length, cells: cells.length, taught: teach.length, map: cells.map(c => [c.i, c.j, c.frame]) });
    if (block.length < 4) return fail('nogrid', { stage: 'block', P, found: block.length });
    let i0 = 1e9, i1 = -1, j0 = 1e9, j1 = -1;
    block.forEach(c => { i0 = Math.min(i0, c.i); i1 = Math.max(i1, c.i); j0 = Math.min(j0, c.j); j1 = Math.max(j1, c.j); });
    const cols = i1 - i0 + 1;
    // icons sliced by the left, right or bottom edge of the picture would be lost without notice
    for (let j = j0; j <= j1; j++) for (const i of [i0 - 1, i1 + 1]) { const c = at.get(i + ',' + j); if (c && c.icon) return fail('cut', { side: 'side' }); }
    for (let i = i0; i <= i1; i++) { const c = at.get(i + ',' + (j1 + 1)); if (c && c.icon) return fail('cut', { side: 'bottom' }); }
    const seq = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) seq.push(at.get(i + ',' + j));
    let last = seq.length - 1;
    while (last >= 0 && !seq[last].whole) last--;
    seq.length = last + 1;
    if (seq.some(c => !c.whole)) return fail('gaps', { P });
    const n = seq.length;
    if (n > N) return fail('toomany', { n });
    seq.forEach(c => {
      c.scores = new Float32Array(N);
      const m = match(c.cx, c.cy, 1, c.scores);
      c.best = m.score; c.ref = m.ref;
      c.sat = meanSat(c.cx, c.cy);
    });

    // 6. owned icons come first, then the grey ones: find the place where colour stops
    let errs = seq.reduce((a, c) => a + (c.sat >= GREY_SAT ? 1 : 0), 0), bestErrs = errs, split = 0;
    for (let t = 0; t < n; t++) {
      errs += seq[t].sat >= GREY_SAT ? -1 : 1;
      if (errs < bestErrs) { bestErrs = errs; split = t + 1; }
    }
    const nu = split, nl = n - split;

    // 7. name them. Owned and grey icons each run in list order, so walk the list once and
    //    hand each souvenir to the next owned cell, the next grey cell, or (when the top of
    //    the collection is outside the picture) to nobody.
    const A = nu + 1, B = nl + 1, NEG = -1e9;
    let prev = new Float64Array(A * B).fill(NEG), next = new Float64Array(A * B);
    const how = new Uint8Array((N + 1) * A * B);
    prev[0] = 0;
    for (let s = 0; s < N; s++) {
      next.fill(NEG);
      const hb = (s + 1) * A * B;
      for (let u = 0; u <= nu; u++) for (let l = 0; l <= nl; l++) {
        const d = prev[u * B + l];
        if (d <= NEG / 2) continue;
        if (u < nu) { const t = d + seq[u].scores[s], q = (u + 1) * B + l; if (t > next[q]) { next[q] = t; how[hb + q] = 1; } }
        if (l < nl) { const t = d + seq[nu + l].scores[s], q = u * B + l + 1; if (t > next[q]) { next[q] = t; how[hb + q] = 2; } }
        if (u === 0) { const q = l; if (d > next[q]) { next[q] = d; how[hb + q] = 3; } }
      }
      const sw = prev; prev = next; next = sw;
    }
    const total = prev[nu * B + nl];
    if (total <= NEG / 2) return fail('order', { n });
    const missing = [], unsure = [];
    let sum = 0, clash = 0;
    const tally = (c, sc) => { sum += sc; if (sc < 0.65 && c.best - sc > 0.15) clash++; };   // looks like something else entirely
    for (let s = N, u = nu, l = nl; s > 0; s--) {
      const h = how[s * A * B + u * B + l];
      if (h === 1) { u--; tally(seq[u], seq[u].scores[s - 1]); }
      else if (h === 2) {
        l--;
        const c = seq[nu + l], sc = c.scores[s - 1];
        tally(c, sc);
        missing.push(s - 1);
        if (sc < WEAK || c.sat >= GREY_SAT) unsure.push(s - 1);
        if (debug) (debug.rows = debug.rows || []).push({ s: s - 1, score: sc, free: c.ref, freeScore: c.best, sat: c.sat });
      }
    }
    missing.reverse(); unsure.reverse();
    const quality = n ? sum / n : 0;
    const whole = n === N;
    if (debug) Object.assign(debug, { n, cols, nu, nl, quality, clash, satErrs: bestErrs, px, py,
      satOwnedMin: Math.min(999, ...seq.slice(0, nu).map(c => c.sat)), satGreyMax: Math.max(-1, ...seq.slice(nu).map(c => c.sat)) });
    if (bestErrs > 3) return fail('order', { quality, n, mixed: bestErrs });
    if (quality < 0.8) return fail('order', { quality, clash, n });
    if (!whole) {
      // Part of the collection can be enough, but only when nothing can have been lost:
      // the colour icons must still be in view above the grey ones, and the picture must reach
      // the true end of the list, where the last row always has the same length for this width.
      if (nu === 0) return fail('part', { side: 'top', n });
      const lastRow = n % cols || cols, under = at.get(i0 + ',' + (j1 + 1));
      if (lastRow !== (N % cols || cols)) return fail('part', { side: 'edge', n, cols });
      if (lastRow === cols && !(under && under.judged && !under.icon)) return fail('part', { side: 'bottom', n });
      if (clash > 1) return fail('order', { quality, clash, n });
    }
    return { ok: true, missing, unsure, seen: n, owned: nu, cols, whole, quality };
  }

  return { prepare, read };
})();
if (typeof module !== 'undefined') module.exports = ShotReader;
