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
    // the core of the line with stray edge sounds left out, used only for lining up
    const cs = take ? { a, z } : span(db, true), ca = Math.max(a, cs.a - (take ? 0 : 5)), cz = Math.min(z, cs.z + (take ? 0 : 5));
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
      a, z, st: s, env, hz, voiced: v, medHz: med, voicedFrac: vs / (z - a + 1), n, ...mfcc(x, a, z, db, top), ca, cz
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


  // ---- Sound features (MFCC) for lining a take up with the model ----
  const NFFT = 512, NMEL = 26, NCEP = 13, FW = 400;
  const hamm = Float32Array.from({ length: FW }, (_, i) => 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (FW - 1)));
  const mel = h => 2595 * Math.log10(1 + h / 700), imel = m => 700 * (10 ** (m / 2595) - 1);
  const FB = (() => { // triangular mel filters, 80 Hz to 7.6 kHz
    const lo = mel(80), hi = mel(7600), pts = [];
    for (let k = 0; k < NMEL + 2; k++) pts.push(Math.floor((NFFT + 1) * imel(lo + (hi - lo) * k / (NMEL + 1)) / SR));
    return Array.from({ length: NMEL }, (_, m) => { const w = new Float32Array(NFFT / 2 + 1);
      for (let b = pts[m]; b < pts[m + 1]; b++) w[b] = (b - pts[m]) / Math.max(1, pts[m + 1] - pts[m]);
      for (let b = pts[m + 1]; b <= pts[m + 2]; b++) w[b] = (pts[m + 2] - b) / Math.max(1, pts[m + 2] - pts[m + 1]);
      return w; });
  })();
  const DCT = Array.from({ length: 12 }, (_, c) => Float32Array.from({ length: NMEL }, (_, m) => Math.cos(Math.PI * (c + 1) * (m + 0.5) / NMEL)));
  function fft(re, im) { // in place, radix 2
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) { const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
          re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
    }
  }
  // 12 cepstra per frame for frames a..z (centred like the pitch frames), each
  // normalised over the span so microphone and voice colour matter less, plus
  // loudness below the peak, so pauses line up with pauses
  function mfcc(x, a, z, db, top) {
    const n = z - a + 1, out = new Float32Array(n * NCEP), re = new Float32Array(NFFT), im = new Float32Array(NFFT), e = new Float32Array(NMEL), NB2 = NFFT / 2 + 1, pw = new Float32Array(n * NB2);
    for (let f = 0; f < n; f++) {
      const o = (a + f) * HOP + WIN / 2 - FW / 2;
      re.fill(0); im.fill(0);
      for (let j = 0; j < FW; j++) re[j] = (x[o + j] - 0.97 * (x[o + j - 1] || 0)) * hamm[j];
      fft(re, im);
      for (let b = 0; b < NB2; b++) pw[f * NB2 + b] = re[b] * re[b] + im[b] * im[b];
      for (let m = 0; m < NMEL; m++) { let s = 0; const w = FB[m]; for (let b = 0; b <= NFFT / 2; b++) if (w[b]) s += w[b] * (re[b] * re[b] + im[b] * im[b]); e[m] = Math.log(s + 1e-10); }
      for (let c = 0; c < 12; c++) { let s = 0; for (let m = 0; m < NMEL; m++) s += DCT[c][m] * e[m]; out[f * NCEP + c] = s; }
      out[f * NCEP + 12] = Math.max(-30, db[a + f] - top) / 6;
    }
    for (let c = 0; c < 12; c++) {
      let mu = 0, v = 0; for (let f = 0; f < n; f++) mu += out[f * NCEP + c]; mu /= n;
      for (let f = 0; f < n; f++) v += (out[f * NCEP + c] - mu) ** 2; const sd = Math.sqrt(v / n) || 1;
      for (let f = 0; f < n; f++) out[f * NCEP + c] = (out[f * NCEP + c] - mu) / sd;
    }
    return { mf: out, pw }; // pw: power spectrum per frame (257 bins), kept for the sound picture
  }

  // ---- Sound picture: log mel spectrogram, 64 bands from 100 Hz to 7.6 kHz ----
  const NB = 64;
  // band edges scaled by alpha: alpha > 1 reads a voice whose resonances sit higher
  // (a shorter vocal tract) as if it were the reference voice
  function bands(alpha) {
    const lo = mel(100), hi = mel(7600), e = [];
    for (let k = 0; k < NB + 2; k++) e.push(imel(lo + (hi - lo) * k / (NB + 1)) * alpha * NFFT / SR);
    return Array.from({ length: NB }, (_, m) => { const a = e[m], c = e[m + 1], z = e[m + 2], w = [];
      for (let b = Math.max(0, Math.floor(a)); b <= Math.min(NFFT / 2, Math.ceil(z)); b++) { const v = b < c ? (b - a) / Math.max(1e-6, c - a) : (z - b) / Math.max(1e-6, z - c); if (v > 0) w.push(b, v); }
      if (!w.length) w.push(Math.min(NFFT / 2, Math.round(c)), 1);
      return w; });
  }
  // dB per frame and band for frames a..z (or only the listed frame offsets)
  function specgram(A, alpha = 1, only) {
    const n = A.z - A.a + 1, F = bands(alpha), out = new Float32Array(n * NB).fill(NaN), NB2 = NFFT / 2 + 1;
    const fr = only || Array.from({ length: n }, (_, k) => k);
    for (const f of fr) for (let m = 0; m < NB; m++) { const w = F[m]; let s = 0; for (let i = 0; i < w.length; i += 2) s += w[i + 1] * A.pw[f * NB2 + w[i]]; out[f * NB + m] = 10 * Math.log10(s + 1e-10); }
    return out;
  }
  // A rough allowance for voice size: the band scaling (0.8 to 1.25) that makes B's average
  // voiced spectrum most like A's. It shifts where the bands sit; it doesn't change the sounds.
  function voiceScale(A, B) {
    const vf = X => { const r = []; for (let k = 0; k <= X.z - X.a; k++) if (X.voiced[X.a + k]) r.push(k); return r; };
    const mean = (X, al, fr) => { const S = specgram(X, al, fr), v = new Float64Array(NB); for (const f of fr) for (let m = 0; m < NB; m++) v[m] += S[f * NB + m] / fr.length; return v; };
    const fa = vf(A), fb = vf(B); if (fa.length < 10 || fb.length < 10) return 1;
    const ma = mean(A, 1, fa), corr = (x, y) => { let mx = 0, my = 0; for (let i = 0; i < NB; i++) { mx += x[i]; my += y[i]; } mx /= NB; my /= NB; let sxy = 0, sx = 0, sy = 0; for (let i = 0; i < NB; i++) { sxy += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return sxy / Math.sqrt(sx * sy + 1e-12); };
    let best = 1, bc = -2;
    for (let k = -10; k <= 10; k++) { const al = Math.pow(1.25, k / 10), c = corr(ma, mean(B, al, fb)); if (c > bc + 1e-9) { bc = c; best = al; } }
    return best;
  }

  // ---- Shadowing lag: how far behind the model the take was, along the model's line ----
  // t0 is the time in B's recording when the model's sound at A.start reached the ear.
  // Returns seconds per model frame (NaN where the model has no pitch or no match),
  // smoothed over 150 ms.
  function lags(A, B, al, t0) {
    const n = A.z - A.a + 1, raw = new Float32Array(n).fill(NaN);
    for (let k = 0; k < n; k++) { const p = al.map[k]; if (isNaN(p) || !A.voiced[A.a + k]) continue; raw[k] = p * HOP / SR - (t0 + (A.a + k) * HOP / SR - A.start); }
    const out = Float32Array.from(raw);
    for (let k = 0; k < n; k++) { if (isNaN(raw[k])) continue; const w = []; for (let j = k - 7; j <= k + 7; j++) if (j >= 0 && j < n && !isNaN(raw[j])) w.push(raw[j]); out[k] = median(w); }
    return out;
  }

  // ---- Leak check: how much of the model's own waveform is in a recording ----
  // Normalised cross-correlation of the raw waveforms, best value within span samples of at.
  // A speaker leaking the model into the mic gives a clear peak; a person saying the same
  // words in their own voice gives almost none.
  function leak(rec, model, at, span) {
    const L = model.length; if (L < 1600 || rec.length < L / 2) return { r: 0, lag: 0 };
    let N = 1; while (N < rec.length + L) N <<= 1;
    const ar = new Float32Array(N), ai = new Float32Array(N), br = new Float32Array(N), bi = new Float32Array(N);
    // first differences whiten both signals, so low-frequency hum and the pitch of any voice
    // don't line up by chance; a speaker leaking the model carries little bass anyway
    for (let t = 1; t < rec.length; t++) ar[t] = rec[t] - rec[t - 1];
    for (let t = 1; t < L; t++) br[t] = model[t] - model[t - 1];
    rec = ar.slice(0, rec.length); model = br.slice(0, L);
    fft(ar, ai); fft(br, bi);
    for (let k = 0; k < N; k++) { const r = ar[k] * br[k] + ai[k] * bi[k], i = ai[k] * br[k] - ar[k] * bi[k]; ar[k] = r; ai[k] = -i; }
    fft(ar, ai); // conj(fft(conj X)) = N * ifft(X): ar[lag]/N = sum rec[t + lag] * model[t]
    let em = 0; for (let t = 0; t < L; t++) em += model[t] * model[t];
    const cs = new Float64Array(rec.length + 1); for (let t = 0; t < rec.length; t++) cs[t + 1] = cs[t] + rec[t] * rec[t];
    let best = 0, bl = 0;
    for (let lag = Math.max(0, Math.round(at - span)); lag <= Math.min(rec.length - 1, Math.round(at + span)); lag++) {
      const er = cs[Math.min(rec.length, lag + L)] - cs[lag]; if (er <= 0) continue;
      const r = Math.abs(ar[lag] / N) / Math.sqrt(em * er);
      if (r > best) { best = r; bl = lag; }
    }
    return { r: best, lag: bl };
  }

  // Dynamic time warping of take B onto model A (both analyse() results).
  // Either end may skip up to 0.6 s (at most 15% of the shorter one) of the other
  // recording (a breath, a click, a stray sound in a clip), so the two edges don't
  // have to be forced together.
  // Returns, for every model frame a..z, the take frame it lines up with (NaN where
  // the model has sound the take was not matched to), and the mean frame distance
  // along the path (lower = the two sound more alike).
  function align(A, B) {
    const ao = A.ca - A.a, bo = B.ca - B.a, N = A.cz - A.ca + 1, M = B.cz - B.ca + 1;
    if (!A.mf || !B.mf || N < 5 || M < 5) return null;
    const X = A.mf.subarray(ao * NCEP), Y = B.mf.subarray(bo * NCEP);
    // tuned on the app's clips: a wider band let different speakers' alignments wander
    const band = Math.max(25, Math.ceil(0.25 * Math.max(N, M))), INF = 1e30, SL = Math.min(60, Math.round(0.15 * Math.min(N, M)));
    const D = new Float64Array(N * M).fill(INF), L = new Int32Array(N * M);
    const d = (i, j) => { let s = 0; for (let c = 0; c < NCEP; c++) { const v = X[i * NCEP + c] - Y[j * NCEP + c]; s += v * v; } return Math.sqrt(s); };
    // the band follows the diagonal between the ends, widened by the slack
    for (let i = 0; i < N; i++) {
      const jc = i * (M - 1) / Math.max(1, N - 1), j0 = Math.max(0, Math.floor(jc - band - SL)), j1 = Math.min(M - 1, Math.ceil(jc + band + SL));
      for (let j = j0; j <= j1; j++) {
        const c = d(i, j);
        // a path may start fresh anywhere in the slack at the start of either edge
        let best = (!i && j < SL) || (!j && i < SL) ? 2 * c : INF, len = best < INF ? 2 : 0;
        // symmetric steps; a diagonal step counts twice so paths of any shape compare fairly
        if (i && j && D[(i - 1) * M + j - 1] + 2 * c < best) { best = D[(i - 1) * M + j - 1] + 2 * c; len = L[(i - 1) * M + j - 1] + 2; }
        if (i && D[(i - 1) * M + j] + c < best) { best = D[(i - 1) * M + j] + c; len = L[(i - 1) * M + j] + 1; }
        if (j && D[i * M + j - 1] + c < best) { best = D[i * M + j - 1] + c; len = L[i * M + j - 1] + 1; }
        D[i * M + j] = best; L[i * M + j] = len;
      }
    }
    // end at the best place within the slack of either far edge, judged per step
    let ei = N - 1, ej = M - 1, ec = INF;
    for (let i = Math.max(0, N - SL); i < N; i++) { const k = i * M + M - 1; if (L[k] && D[k] / L[k] < ec) { ec = D[k] / L[k]; ei = i; ej = M - 1; } }
    for (let j = Math.max(0, M - SL); j < M; j++) { const k = (N - 1) * M + j; if (L[k] && D[k] / L[k] < ec) { ec = D[k] / L[k]; ei = N - 1; ej = j; } }
    if (ec >= INF) return null;
    const lo = new Int32Array(N).fill(M), hi = new Int32Array(N).fill(-1);
    let i = ei, j = ej;
    for (;;) {
      if (j < lo[i]) lo[i] = j; if (j > hi[i]) hi[i] = j;
      const k = i * M + j;
      if (L[k] === 2 && (!i || !j)) break; // the path started here
      const dg = i && j ? D[k - M - 1] : INF, up = i ? D[k - M] : INF, lf = j ? D[k - 1] : INF;
      if (dg <= up && dg <= lf) { i--; j--; } else if (up <= lf) i--; else j--;
    }
    const map = new Float32Array(A.z - A.a + 1).fill(NaN);
    for (let k = 0; k < N; k++) if (hi[k] >= 0) map[ao + k] = B.ca + (lo[k] + hi[k]) / 2;
    return { map, cost: ec };
  }

  // The take's pitch and loudness redrawn on the model's frames
  function warp(A, B, al) {
    const n = A.n, st = new Float32Array(n).fill(NaN), env = new Float32Array(n);
    for (let k = 0; k <= A.z - A.a; k++) {
      const p = al.map[k];
      if (isNaN(p)) continue;
      const j = Math.round(p);
      st[A.a + k] = B.st[j]; env[A.a + k] = B.env[j];
    }
    return { ...B, a: A.a, z: A.z, n, st, env };
  }

  const api = { SR, analyse, quietNear, median, align, warp, specgram, voiceScale, leak, lags, NB };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else g.Prosody = api;
})(typeof self !== 'undefined' ? self : this);
