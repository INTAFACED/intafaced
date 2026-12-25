// World: book, restart
import { test, expect } from './journey.mjs';
test('Markets layout prices vs identical positions, synthetic TEST data', async ({ page }) => {
  const rows = await page.evaluate(() => {
    const SIDE = 18,
      HEAD = 12,
      FOOT = 22,
      NEAR = 0.012;
    function pack0(dots, w, h) {
      const cx = w / 2,
        half = cx - SIDE - 16,
        base = h - FOOT,
        far = Math.max(0.08, ...dots.map((d) => Math.abs(d.day) * 1.06)),
        top = Math.max(3.2, ...dots.map((d) => d.times * 1.05)),
        most = Math.max(1, ...dots.map((d) => d.volume)),
        big = Math.min(1.25, Math.max(0.86, Math.sqrt(w * h) / 560));
      const X = (v) => cx + Math.sign(v) * half * (Math.log1p(Math.abs(v) / NEAR) / Math.log1p(far / NEAR)),
        Y = (t) => base - (base - HEAD - 14) * (Math.log1p(t * 1.5) / Math.log1p(top * 1.5));
      const all = [...dots]
        .sort((a, b) => b.volume - a.volume || (a.a.id < b.a.id ? -1 : 1))
        .map((d) => {
          const r = (4 + 17 * (d.volume / most) ** 0.38) * big;
          return { d, r, tx: X(d.day), ty: Math.min(base - r - 1, Y(d.times)), x: 0, y: 0 };
        });
      for (const p of all) {
        p.x = p.tx;
        p.y = p.ty;
      }
      const marks = [1, 2, 4, 8].filter((t) => t < top * 0.94).map(Y);
      for (let n = 0; n < 130; n++) {
        for (let i = 0; i < all.length; i++)
          for (let j = i + 1; j < all.length; j++) {
            const p = all[i],
              q = all[j],
              dx = q.x - p.x || (i % 2 ? 0.01 : -0.01),
              dy = q.y - p.y || 0.01,
              need = p.r + q.r + 1.6,
              near = dx * dx + dy * dy;
            if (near >= need * need) continue;
            const len = Math.sqrt(near) || 0.01,
              k = (need - len) / len / 2,
              heavy = q.r / (p.r + q.r);
            p.x -= dx * k * heavy * 2;
            p.y -= dy * k * heavy * 2;
            q.x += dx * k * (1 - heavy) * 2;
            q.y += dy * k * (1 - heavy) * 2;
          }
        const pull = n < 110 ? 0.05 : 0;
        for (const p of all) {
          p.x += (p.tx - p.x) * pull;
          p.y = Math.max(HEAD + p.r, Math.min(base - p.r - 1, p.y + (p.ty - p.y) * pull));
          p.x = Math.max(SIDE + p.r, Math.min(w - SIDE - p.r, p.x));
          const l = p.x < 108 + p.r ? marks.find((v) => p.y + p.r > v - 17 && p.y - p.r < v + 1) : undefined;
          if (l !== undefined) p.y = l + 2 + p.r;
        }
      }
      const levels = [1, 2, 4, 8].filter((t) => t < top * 0.94).map((t) => ({ t, y: Y(t) })),
        ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v < far * 0.97),
        sides = ticks.flatMap((v) => [
          { v: -v, x: X(-v) },
          { v, x: X(v) },
        ]);
      return { all, base, cx, levels, sides };
    }

    function pack1(dots, w, h) {
      const cx = w / 2,
        half = cx - SIDE - 16,
        base = h - FOOT,
        far = Math.max(0.08, ...dots.map((d) => Math.abs(d.day) * 1.06)),
        top = Math.max(3.2, ...dots.map((d) => d.times * 1.05)),
        most = Math.max(1, ...dots.map((d) => d.volume)),
        big = Math.min(1.25, Math.max(0.86, Math.sqrt(w * h) / 560));
      const X = (v) => cx + Math.sign(v) * half * (Math.log1p(Math.abs(v) / NEAR) / Math.log1p(far / NEAR)),
        Y = (t) => base - (base - HEAD - 14) * (Math.log1p(t * 1.5) / Math.log1p(top * 1.5));
      const all = [...dots]
        .sort((a, b) => b.volume - a.volume || (a.a.id < b.a.id ? -1 : 1))
        .map((d) => {
          const r = (4 + 17 * (d.volume / most) ** 0.38) * big;
          return { d, r, tx: X(d.day), ty: Math.min(base - r - 1, Y(d.times)), x: 0, y: 0 };
        });
      for (const p of all) {
        p.x = p.tx;
        p.y = p.ty;
      }
      const marks = [1, 2, 4, 8].filter((t) => t < top * 0.94).map(Y);
      for (let n = 0; n < 130; n++) {
        for (let i = 0; i < all.length; i++) {
          const p = all[i],
            radius = p.r;
          let x = p.x,
            y = p.y;
          for (let j = i + 1; j < all.length; j++) {
            const q = all[j],
              need = radius + q.r + 1.6;
            const across = q.x - x;
            if (Math.abs(across) >= need) continue;
            const dx = across || (i % 2 ? 0.01 : -0.01),
              dy = q.y - y || 0.01,
              near = dx * dx + dy * dy;
            if (near >= need * need) continue;
            const len = Math.sqrt(near) || 0.01,
              k = (need - len) / len / 2,
              heavy = q.r / (radius + q.r);
            x -= dx * k * heavy * 2;
            y -= dy * k * heavy * 2;
            q.x += dx * k * (1 - heavy) * 2;
            q.y += dy * k * (1 - heavy) * 2;
          }
          p.x = x;
          p.y = y;
        }
        const pull = n < 110 ? 0.05 : 0;
        for (const p of all) {
          p.x += (p.tx - p.x) * pull;
          p.y = Math.max(HEAD + p.r, Math.min(base - p.r - 1, p.y + (p.ty - p.y) * pull));
          p.x = Math.max(SIDE + p.r, Math.min(w - SIDE - p.r, p.x));
          const l = p.x < 108 + p.r ? marks.find((v) => p.y + p.r > v - 17 && p.y - p.r < v + 1) : undefined;
          if (l !== undefined) p.y = l + 2 + p.r;
        }
      }
      const levels = [1, 2, 4, 8].filter((t) => t < top * 0.94).map((t) => ({ t, y: Y(t) })),
        ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v < far * 0.97),
        sides = ticks.flatMap((v) => [
          { v: -v, x: X(-v) },
          { v, x: X(v) },
        ]);
      return { all, base, cx, levels, sides };
    }

    function pack2(dots, w, h) {
      const cx = w / 2,
        half = cx - SIDE - 16,
        base = h - FOOT,
        far = Math.max(0.08, ...dots.map((d) => Math.abs(d.day) * 1.06)),
        top = Math.max(3.2, ...dots.map((d) => d.times * 1.05)),
        most = Math.max(1, ...dots.map((d) => d.volume)),
        big = Math.min(1.25, Math.max(0.86, Math.sqrt(w * h) / 560));
      const X = (v) => cx + Math.sign(v) * half * (Math.log1p(Math.abs(v) / NEAR) / Math.log1p(far / NEAR)),
        Y = (t) => base - (base - HEAD - 14) * (Math.log1p(t * 1.5) / Math.log1p(top * 1.5));
      const all = [...dots]
        .sort((a, b) => b.volume - a.volume || (a.a.id < b.a.id ? -1 : 1))
        .map((d) => {
          const r = (4 + 17 * (d.volume / most) ** 0.38) * big;
          return { d, r, tx: X(d.day), ty: Math.min(base - r - 1, Y(d.times)), x: 0, y: 0 };
        });
      for (const p of all) {
        p.x = p.tx;
        p.y = p.ty;
      }
      const marks = [1, 2, 4, 8].filter((t) => t < top * 0.94).map(Y);
      for (let n = 0; n < 130; n++) {
        for (let i = 0; i < all.length; i++) {
          const p = all[i],
            radius = p.r;
          let x = p.x,
            y = p.y;
          for (let j = i + 1; j < all.length; j++) {
            const q = all[j],
              need = radius + q.r + 1.6;
            const across = q.x - x;

            const dx = across || (i % 2 ? 0.01 : -0.01),
              dy = q.y - y || 0.01,
              near = dx * dx + dy * dy;
            if (near >= need * need) continue;
            const len = Math.sqrt(near) || 0.01,
              k = (need - len) / len / 2,
              heavy = q.r / (radius + q.r);
            x -= dx * k * heavy * 2;
            y -= dy * k * heavy * 2;
            q.x += dx * k * (1 - heavy) * 2;
            q.y += dy * k * (1 - heavy) * 2;
          }
          p.x = x;
          p.y = y;
        }
        const pull = n < 110 ? 0.05 : 0;
        for (const p of all) {
          p.x += (p.tx - p.x) * pull;
          p.y = Math.max(HEAD + p.r, Math.min(base - p.r - 1, p.y + (p.ty - p.y) * pull));
          p.x = Math.max(SIDE + p.r, Math.min(w - SIDE - p.r, p.x));
          const l = p.x < 108 + p.r ? marks.find((v) => p.y + p.r > v - 17 && p.y - p.r < v + 1) : undefined;
          if (l !== undefined) p.y = l + 2 + p.r;
        }
      }
      const levels = [1, 2, 4, 8].filter((t) => t < top * 0.94).map((t) => ({ t, y: Y(t) })),
        ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v < far * 0.97),
        sides = ticks.flatMap((v) => [
          { v: -v, x: X(-v) },
          { v, x: X(v) },
        ]);
      return { all, base, cx, levels, sides };
    }

    function pack3(dots, w, h) {
      const cx = w / 2,
        half = cx - SIDE - 16,
        base = h - FOOT,
        far = Math.max(0.08, ...dots.map((d) => Math.abs(d.day) * 1.06)),
        top = Math.max(3.2, ...dots.map((d) => d.times * 1.05)),
        most = Math.max(1, ...dots.map((d) => d.volume)),
        big = Math.min(1.25, Math.max(0.86, Math.sqrt(w * h) / 560));
      const X = (v) => cx + Math.sign(v) * half * (Math.log1p(Math.abs(v) / NEAR) / Math.log1p(far / NEAR)),
        Y = (t) => base - (base - HEAD - 14) * (Math.log1p(t * 1.5) / Math.log1p(top * 1.5));
      const all = [...dots]
        .sort((a, b) => b.volume - a.volume || (a.a.id < b.a.id ? -1 : 1))
        .map((d) => {
          const r = (4 + 17 * (d.volume / most) ** 0.38) * big;
          return { d, r, tx: X(d.day), ty: Math.min(base - r - 1, Y(d.times)), x: 0, y: 0 };
        });
      for (const p of all) {
        p.x = p.tx;
        p.y = p.ty;
      }
      const marks = [1, 2, 4, 8].filter((t) => t < top * 0.94).map(Y);
      const xs = new Float64Array(all.length),
        ys = new Float64Array(all.length),
        radii = Float64Array.from(all, (p) => p.r);
      for (let n = 0; n < 130; n++) {
        for (let i = 0; i < all.length; i++) {
          xs[i] = all[i].x;
          ys[i] = all[i].y;
        }
        for (let i = 0; i < all.length; i++) {
          const radius = radii[i];
          let x = xs[i],
            y = ys[i];
          for (let j = i + 1; j < all.length; j++) {
            const need = radius + radii[j] + 1.6;
            const across = xs[j] - x;
            if (Math.abs(across) >= need) continue;
            const dx = across || (i % 2 ? 0.01 : -0.01),
              dy = ys[j] - y || 0.01,
              near = dx * dx + dy * dy;
            if (near >= need * need) continue;
            const len = Math.sqrt(near) || 0.01,
              k = (need - len) / len / 2,
              heavy = radii[j] / (radius + radii[j]);
            x -= dx * k * heavy * 2;
            y -= dy * k * heavy * 2;
            xs[j] += dx * k * (1 - heavy) * 2;
            ys[j] += dy * k * (1 - heavy) * 2;
          }
          xs[i] = x;
          ys[i] = y;
        }
        for (let i = 0; i < all.length; i++) {
          all[i].x = xs[i];
          all[i].y = ys[i];
        }
        const pull = n < 110 ? 0.05 : 0;
        for (const p of all) {
          p.x += (p.tx - p.x) * pull;
          p.y = Math.max(HEAD + p.r, Math.min(base - p.r - 1, p.y + (p.ty - p.y) * pull));
          p.x = Math.max(SIDE + p.r, Math.min(w - SIDE - p.r, p.x));
          const l = p.x < 108 + p.r ? marks.find((v) => p.y + p.r > v - 17 && p.y - p.r < v + 1) : undefined;
          if (l !== undefined) p.y = l + 2 + p.r;
        }
      }
      const levels = [1, 2, 4, 8].filter((t) => t < top * 0.94).map((t) => ({ t, y: Y(t) })),
        ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v < far * 0.97),
        sides = ticks.flatMap((v) => [
          { v: -v, x: X(-v) },
          { v, x: X(v) },
        ]);
      return { all, base, cx, levels, sides };
    }

    function pack4(dots, w, h) {
      const cx = w / 2,
        half = cx - SIDE - 16,
        base = h - FOOT,
        far = Math.max(0.08, ...dots.map((d) => Math.abs(d.day) * 1.06)),
        top = Math.max(3.2, ...dots.map((d) => d.times * 1.05)),
        most = Math.max(1, ...dots.map((d) => d.volume)),
        big = Math.min(1.25, Math.max(0.86, Math.sqrt(w * h) / 560));
      const X = (v) => cx + Math.sign(v) * half * (Math.log1p(Math.abs(v) / NEAR) / Math.log1p(far / NEAR)),
        Y = (t) => base - (base - HEAD - 14) * (Math.log1p(t * 1.5) / Math.log1p(top * 1.5));
      const all = [...dots]
        .sort((a, b) => b.volume - a.volume || (a.a.id < b.a.id ? -1 : 1))
        .map((d) => {
          const r = (4 + 17 * (d.volume / most) ** 0.38) * big;
          return { d, r, tx: X(d.day), ty: Math.min(base - r - 1, Y(d.times)), x: 0, y: 0 };
        });
      for (const p of all) {
        p.x = p.tx;
        p.y = p.ty;
      }
      const marks = [1, 2, 4, 8].filter((t) => t < top * 0.94).map(Y);
      const xs = new Float64Array(all.length),
        ys = new Float64Array(all.length),
        radii = Float64Array.from(all, (p) => p.r);
      for (let n = 0; n < 130; n++) {
        for (let i = 0; i < all.length; i++) {
          xs[i] = all[i].x;
          ys[i] = all[i].y;
        }
        for (let i = 0; i < all.length; i++) {
          const radius = radii[i];
          let x = xs[i],
            y = ys[i];
          for (let j = i + 1; j < all.length; j++) {
            const need = radius + radii[j] + 1.6;
            const across = xs[j] - x;

            const dx = across || (i % 2 ? 0.01 : -0.01),
              dy = ys[j] - y || 0.01,
              near = dx * dx + dy * dy;
            if (near >= need * need) continue;
            const len = Math.sqrt(near) || 0.01,
              k = (need - len) / len / 2,
              heavy = radii[j] / (radius + radii[j]);
            x -= dx * k * heavy * 2;
            y -= dy * k * heavy * 2;
            xs[j] += dx * k * (1 - heavy) * 2;
            ys[j] += dy * k * (1 - heavy) * 2;
          }
          xs[i] = x;
          ys[i] = y;
        }
        for (let i = 0; i < all.length; i++) {
          all[i].x = xs[i];
          all[i].y = ys[i];
        }
        const pull = n < 110 ? 0.05 : 0;
        for (const p of all) {
          p.x += (p.tx - p.x) * pull;
          p.y = Math.max(HEAD + p.r, Math.min(base - p.r - 1, p.y + (p.ty - p.y) * pull));
          p.x = Math.max(SIDE + p.r, Math.min(w - SIDE - p.r, p.x));
          const l = p.x < 108 + p.r ? marks.find((v) => p.y + p.r > v - 17 && p.y - p.r < v + 1) : undefined;
          if (l !== undefined) p.y = l + 2 + p.r;
        }
      }
      const levels = [1, 2, 4, 8].filter((t) => t < top * 0.94).map((t) => ({ t, y: Y(t) })),
        ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v < far * 0.97),
        sides = ticks.flatMap((v) => [
          { v: -v, x: X(-v) },
          { v, x: X(v) },
        ]);
      return { all, base, cx, levels, sides };
    }

    const packers = [pack0, pack1, pack2, pack3, pack4];
    const rows = [];
    for (const [size, w, h, bunched] of [
      [85, 840, 500, false],
      [335, 840, 500, false],
      [335, 840, 500, true],
      [335, 1610, 820, false],
      [160, 850, 450, false],
    ]) {
      let seed = 1357;
      function unit() {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      }
      const dots = Array.from({ length: size }, (_, i) => ({
        a: { id: String(i) },
        volume: unit() ** 5,
        day: bunched && i % 4 === 0 ? 0 : (unit() - unit()) * 0.1,
        times: bunched && i % 4 === 0 ? 1 : unit() ** 2 * 4,
      }));
      const before = pack0(dots, w, h);
      const times = packers.map(() => []);
      let same = true;
      for (let t = 0; t < 8; t++)
        for (let order = 0; order < packers.length; order++) {
          const i = (t + order) % packers.length;
          const start = performance.now();
          const next = packers[i](dots, w, h);
          const elapsed = performance.now() - start;
          if (t) times[i].push(elapsed);
          if (JSON.stringify(before) !== JSON.stringify(next)) same = false;
        }
      rows.push({ size, w, bunched, same, median: times.map((list) => list.sort((a, b) => a - b)[3].toFixed(1)) });
    }
    return rows;
  });
  for (const row of rows) {
    console.log('PACK_ROW', JSON.stringify(row));
    expect(row.same).toBe(true);
  }
});
