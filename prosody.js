/* Prosody: pitch (YIN) and loudness for short speech clips, run on the viewer's device.
   Input: mono Float32Array at 16 kHz. Nothing here grades speech; it only measures. */
(function (g) {
  const SR = 16000, HOP = 160, WIN = 640, FMIN = 70, FMAX = 500, TH = 0.15;
  const TMIN = Math.floor(SR / FMAX), TMAX = Math.ceil(SR / FMIN);

  // Loudness of every frame (cheap), so pitch is only searched where it can count
  function energy(x) {
    const n = Math.max(0, Math.floor((x.length - WIN - TMAX) / HOP) + 1);
    const db = new Float32Array(n);
    for (let f = 0; f < n; f++) {
      const o = f * HOP;
      let e = 0;
      for (let j = 0; j < WIN; j++) e += x[o + j] * x[o + j];
      db[f] = 10 * Math.log10(e / WIN + 1e-12);
    }
    return db;
  }

  // YIN pitch for one frame: [Hz, aperiodicity]
  function yin(x, f, d) {
    const o = f * HOP;
    // YIN difference function and cumulative mean normalisation
    let run = 0;
    d[0] = 1;
    for (let t = 1; t <= TMAX + 1; t++) {
      let s = 0;
      for (let j = 0; j < WIN; j++) { const v = x[o + j] - x[o + j + t]; s += v * v; }
      run += s;
      d[t] = run > 0 ? s * t / run : 1;
    }
    let tau = -1;
    for (let t = TMIN; t <= TMAX; t++) {
      if (d[t] < TH) { while (t + 1 <= TMAX && d[t + 1] < d[t]) t++; tau = t; break; }
    }
    if (tau < 0) { // no dip under threshold: take the global minimum, marked as weak
      let m = TMIN;
      for (let t = TMIN; t <= TMAX; t++) if (d[t] < d[m]) m = t;
      tau = m;
    }
    const a = d[tau - 1], b = d[tau], c = d[tau + 1], den = a - 2 * b + c;
    const sh = den > 0 ? 0.5 * (a - c) / den : 0;
    return [SR / (tau + Math.max(-0.5, Math.min(0.5, sh))), b];
  }

  // Speech span: frames within 30 dB of the loudest, first to last.
  // With trim (used for the learner's takes, never for model clips), loud frames are
  // grouped into stretches that pauses under 250 ms don't split, and a stretch under
  // 120 ms at either edge, cut off from the rest by a longer pause, is dropped: on a
  // phone that is usually the tap on Stop, a bump or a breath. The peak is then found
  // again without it.
  function span(db, trim) {
    const n = db.length;
    let lo = 0, hi = n - 1, top = -Infinity;
    for (let pass = 0; pass < 4; pass++) {
      top = -Infinity;
      for (let f = lo; f <= hi; f++) if (db[f] > top) top = db[f];
      const seg = [];
      for (let f = lo; f <= hi; f++) {
        if (!(db[f] > top - 30)) continue;
        const L = seg[seg.length - 1];
        if (L && f - L[1] <= 25) L[1] = f; else seg.push([f, f]);
      }
      let i = 0, j = seg.length - 1;
      if (!trim) return { a: seg[0][0], z: seg[seg.length - 1][1], top };
      while (j > i && seg[i][1] - seg[i][0] < 12) i++;
      while (j > i && seg[j][1] - seg[j][0] < 12) j--;
      if (i === 0 && j === seg.length - 1) return { a: seg.length ? seg[0][0] : 0, z: seg.length ? seg[j][1] : n - 1, top };
      // the dropped burst is left out of the next pass by more than its margin
      lo = Math.max(lo, seg[i][0] - 15); hi = Math.min(hi, seg[j][1] + 15);
    }
    return { a: lo, z: hi, top };
  }

  const st = (h, ref) => 12 * Math.log2(h / ref);
  function median(a) { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  // opt.take: the learner's own recording, so drop stray taps at the edges and
  // measure pitch only inside the speech span
  function analyse(x, opt) {
    const take = !!(opt && opt.take), db = energy(x), n = db.length;
    if (!n) return null;
    let { a, z, top } = span(db, take);
    a = Math.max(0, a - 5); z = Math.min(n - 1, z + 5);
    // pitch only where a frame could count as voiced (quiet frames never do)
    const hz = new Float32Array(n), ap = new Float32Array(n).fill(1), d = new Float32Array(TMAX + 2);
    for (let f = take ? a : 0; f <= (take ? z : n - 1); f++) if (db[f] > top - 35) { const r = yin(x, f, d); hz[f] = r[0]; ap[f] = r[1]; }
    const v = new Uint8Array(n);
    for (let f = 0; f < n; f++) v[f] = ap[f] < 0.3 && db[f] > top - 35 && hz[f] >= FMIN && hz[f] <= FMAX ? 1 : 0;
    // drop voiced runs shorter than 40 ms (usually noise or a creak)
    for (let f = 0; f < n;) {
      if (!v[f]) { f++; continue; }
      let e = f; while (e < n && v[e]) e++;
      if (e - f < 4) for (let k = f; k < e; k++) v[k] = 0;
      f = e;
    }
    const vh = []; for (let f = 0; f < n; f++) if (v[f]) vh.push(hz[f]);
    const med = median(vh);
    const s = new Float32Array(n).fill(NaN);
    if (vh.length) {
      for (let f = 0; f < n; f++) if (v[f]) s[f] = st(hz[f], med);
      // octave jumps: pull a frame back toward its neighbours if it sits 9+ semitones away
      for (let f = 0; f < n; f++) {
        if (isNaN(s[f])) continue;
        const nb = []; for (let k = Math.max(0, f - 10); k <= Math.min(n - 1, f + 10); k++) if (k !== f && !isNaN(s[k])) nb.push(s[k]);
        const m = median(nb);
        if (!isNaN(m)) { while (s[f] - m > 9) s[f] -= 12; while (m - s[f] > 9) s[f] += 12; }
      }
      // 5-frame median smoothing inside voiced stretches
      const c = Float32Array.from(s);
      for (let f = 0; f < n; f++) {
        if (isNaN(c[f])) continue;
        const w = []; for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < n && !isNaN(c[k])) w.push(c[k]);
        s[f] = median(w);
      }
    }
    const env = new Float32Array(n);
    for (let f = 0; f < n; f++) env[f] = Math.max(0, Math.min(1, (db[f] - (top - 40)) / 40));
    let vs = 0; for (let f = a; f <= z; f++) vs += v[f];
    return {
      hop: HOP / SR, start: a * HOP / SR, end: (z * HOP + WIN) / SR, dur: (z - a) * HOP / SR + WIN / SR,
      a, z, st: s, env, hz, voiced: v, medHz: med, voicedFrac: vs / (z - a + 1), n
    };
  }

  // Lowest-energy point near a time, for cutting a clip between syllables
  function quietNear(x, t, span) {
    const c = Math.round(t * SR), w = Math.round(span * SR), step = 80, L = 320;
    let best = c, bv = Infinity;
    for (let i = Math.max(0, c - w); i <= Math.min(x.length - L, c + w); i += step) {
      let e = 0; for (let j = 0; j < L; j++) e += x[i + j] * x[i + j];
      if (e < bv) { bv = e; best = i + L / 2; }
    }
    return best / SR;
  }

  const api = { SR, analyse, quietNear, median };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else g.Prosody = api;
})(typeof self !== 'undefined' ? self : this);
