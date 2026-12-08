// Custos V12 Sigfox frame decoder (12 bytes, MSB first). A line-for-line port of TAG-CODE
// tools/custos_frames.py, which follows the packing in nRF/gps_monitor/src/frames.c. Used by the tag2 page
// in the browser and by scripts/update.mjs in Node.
// Layout 2 (firmware 0.7 on): a 3-bit type (000 position, 001 activity, 010 health, 011 start-up), times as
// minutes since 2026-01-01 UTC in 22 bits, positions covering Africa in 22 + 22 bits.
// Layout 1 (before 0.7, frames agreed 2026-11-16): a 2-bit type, month/day/hour/minute, a South Africa box.
// The payload does not say which: layoutFor(device, time) does, from LAYOUT2_FROM.
(function (root, factory) {
  const C = factory();
  if (typeof module === 'object' && module.exports) module.exports = C; else root.CustosFrames = C;
})(typeof self !== 'undefined' ? self : this, () => {
  const LAT_MIN = -35.5, LAT_SPAN = 14.5, LON_MIN = 16.0, LON_SPAN = 17.5, BOX_MAX = 0xFFFFE;
  const LAT2_MIN = -35.5, LAT2_SPAN = 73.5, LON2_MIN = -18.0, LON2_SPAN = 70.0, BOX2_MAX = 0x3FFFFE;
  const EPOCH_MS = Date.UTC(2026, 0, 1), NO_TIME = 0x3FFFFF;
  // Tags that sent layout-1 frames before their update to 0.7: layout 2 from this time (Unix seconds).
  // Every other tag sends layout 2.
  const LAYOUT2_FROM = { '3B4D873': 1795915840 };   // 2026-11-29 01:30:40 UTC, its update to 0.7.0
  const layoutFor = (device, time) => { const t = LAYOUT2_FROM[String(device || '').toUpperCase()]; return t === undefined || time >= t ? 2 : 1; };
  // Activity scale. From firmware 0.8.11 a frame's activity values (position act_median/act_max,
  // activity frame act_median) are the index of the cycle's MEAN movement - the change of the total
  // acceleration, no orientation in it - on a doubling scale: 0 under 5 mg, 1 = 5-10, 2 = 10-20,
  // 3 = 20-40 (walking), 4 = 40-80, 5 = 80-160, 6 = 160-320, 7 = 320 mg and over. Before, Prof. Meyer's
  // index (orientation included), the cycle's median. Scale 2 from this time (Unix seconds, when the
  // frame was first sent); tags not listed send scale 2. Add a tag's time here when it gets 0.8.11.
  const ACT2_FROM = {
    '3B4D873': 1796125265,   // V12.1, 2026-12-01 11:41:05 UTC, flashed with 0.8.11
    '3B4B171': 1796131849,   // V12.2, 2026-12-01 13:30:49 UTC, updated to 0.8.13 over Bluetooth
  };
  // GPS accuracy. From firmware 0.8.12 the position frame's 3 HDOP bits carry the fix's accuracy class
  // instead (the module's own estimate, hAcc, which picks the fix from 0.8.8): up to 2, 3, 5, 8, 12, 20,
  // 50 m; 7 = not known. Accuracy from this time (Unix seconds, when first sent); tags not listed send it.
  const ACC_M = [2, 3, 5, 8, 12, 20, 50, null];
  // From firmware 0.8.17 the classes are up to 2, 5, 10, 15, 20, 30 and 50 m, so the fix levels can be
  // told apart: good up to 15 m, fix up to 30 m, poor beyond (the tag's FIX_POOR). The page picks the
  // table by the firmware in the start-up frame before each position frame
  const ACC_M2 = [2, 5, 10, 15, 20, 30, 50, null];
  const ACC_FROM = {
    '3B4D873': 1796125966,   // V12.1, 2026-12-01 11:52:46 UTC, flashed with 0.8.12
    '3B4B171': 1796131849,   // V12.2, 2026-12-01 13:30:49 UTC, updated to 0.8.13 over Bluetooth
  };
  const gpsAccFor = (device, time) => { const t = ACC_FROM[String(device || '').toUpperCase()]; return t === undefined || time >= t; };
  const actScaleFor = (device, time) => { const t = ACT2_FROM[String(device || '').toUpperCase()]; return t === undefined || time >= t ? 2 : 1; };
  const FIX = ["FIX", "FIX_POOR", "NO_FIX", "NO_SKY"];
  const TESTS = ["GPS", "SD", "acc", "flash", "LSM", "PMIC"];
  const START = ["first power-on", "power loss or brown-out", "watchdog", "firmware update",
    "after a Bluetooth visit", "reset button", "other", "by hand or downlink"];
  const SD = ["done", "partial", "failed", "no card"];
  const MORT = ["normal", "suspected", "confirmed", "moved again"];
  const STILL_MIN = [0, 15, 30, 60, 120, 180, 240, 360, 480, 600, 720, 960, 1200, 1440, 2160, 2880];
  // Firmware 0.8.23: the position frame's last 3 bits, the GPS's ephemeris (orbit data) check after
  // a fix since the last position frame (the worst, else the newest). 0 in frames from older firmware
  const EPH = ["no check", "complete at the fix", "refreshed within 10 s", "refreshed within 30 s",
    "refreshed in over 30 s", "incomplete at the limit", "cut short", "GPS gave no report"];

  function bits(bytes) {
    let v = 0n;
    for (const x of bytes) v = (v << 8n) | BigInt(x);
    let left = bytes.length * 8;
    return { take(n) { left -= n; return Number((v >> BigInt(left)) & ((1n << BigInt(n)) - 1n)); } };
  }
  const r6 = x => Math.round(x * 1e6) / 1e6;
  function pos(b) {
    const y = b.take(20), x = b.take(20);
    if (y === 0xFFFFF && x === 0xFFFFF) return null;
    return [r6(LAT_MIN + y / BOX_MAX * LAT_SPAN), r6(LON_MIN + x / BOX_MAX * LON_SPAN)];
  }
  function pos2(b) {
    const y = b.take(22), x = b.take(22);
    if (y === BOX2_MAX + 1 && x === BOX2_MAX + 1) return null;
    return [r6(LAT2_MIN + y / BOX2_MAX * LAT2_SPAN), r6(LON2_MIN + x / BOX2_MAX * LON2_SPAN)];
  }
  function when2(b) {
    const m = b.take(22);
    return m === NO_TIME ? null : new Date(EPOCH_MS + m * 60000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
  const p2 = n => String(n).padStart(2, "0");
  function when(b) {
    const mo = b.take(4), d = b.take(5), h = b.take(5), mi = b.take(6);
    return mo ? `${p2(mo)}-${p2(d)} ${p2(h)}:${p2(mi)} UTC` : null;
  }
  const noneIf = (v, none, f) => (v === none ? null : f(v));
  const mv8 = v => 2500 + 10 * v;
  function tests(v) {
    const o = {};
    TESTS.forEach((n, i) => { o[n] = ((v >> (5 - i)) & 1) === 1; });
    return o;
  }

  // Layout 2, firmware 0.7 on
  function decode2(bytes) {
    const b = bits(bytes);
    let kind = b.take(3);
    // 100, 101, 110: a position, activity or health frame sent again (firmware 0.8 resends)
    const resent = kind >= 4 && kind <= 6;
    if (resent) kind -= 4;
    let f;
    if (kind === 0) {
      f = { type: "position" };
      f.fix_time = when2(b);
      f.position = pos2(b);
      f.fix = FIX[b.take(2)];
      f.hdop = b.take(3);
      f.ttf_s = b.take(7);
      f.act_median = b.take(3); f.act_max = b.take(3);
      f.mortality = MORT[b.take(2)];
      f.still_min_at_least = STILL_MIN[b.take(4)];
      f.eph = b.take(3);                   // 0.8.23
      f.ephemeris = EPH[f.eph];
    } else if (kind === 1) {
      f = { type: "acc", hour_end: when2(b) };
      const lo = [0, 1, 2, 3].map(() => noneIf(b.take(5), 31, v => v * 6 - 90));
      const hi = [0, 1, 2, 3].map(() => noneIf(b.take(5), 31, v => v * 6 - 90));
      const roll = [0, 1, 2, 3].map(() => noneIf(b.take(4), 15, v => v * 24 - (v > 7 ? 360 : 0)));
      const act = [0, 1, 2, 3].map(() => b.take(3));
      f.pitch_min_deg = lo; f.pitch_max_deg = hi; f.roll_deg = roll;
      f.act_median = act.map((a, i) => (lo[i] !== null ? a : null));
      f.turns = b.take(3);                 // 6 = 6 or more
    } else if (kind === 2) {
      f = { type: "health", cycle_end: when2(b) };
      f.supply_mv = mv8(b.take(8));
      f.supply_min_mv = mv8(b.take(8));
      f.level = b.take(3);
      f.temp_c = b.take(6);
      f.tests = tests(b.take(6));
      f.errors = b.take(4);
      f.last_error = b.take(6);
      f.days_waiting = b.take(4);
      f.last_sd = SD[b.take(2)];
      f.days_since_sd = b.take(5);
      const free = b.take(7);
      f.sd_free_pct = free === 127 ? null : free;
      f.gps_misses = b.take(4);
      f.restarts = b.take(4);
      f.visits = b.take(2);
      f.mortality = MORT[b.take(2)];
    } else if (kind === 3) {
      f = { type: "start-up", sent: when2(b) };
      f.reason = START[b.take(3)];
      f.tests = tests(b.take(6));
      f.fix = FIX[b.take(2)];
      f.ttf_s = b.take(9);
      f.battery_mv = 2700 + 100 * b.take(4);
      const major = b.take(4), minor = b.take(6), patch = b.take(6);
      f.firmware = minor; f.version = `${major}.${minor}.${patch}`;
      f.config = b.take(6);
      f.boots = b.take(10);
    } else if (kind === 7 && ((bytes[0] << 8 | bytes[1]) >> 7 & 0x3f) === 0x3e) {
      // firmware 0.8.17: the app's test run (111 then 111110; frames.c frame_test)
      b.take(6);
      f = { type: "test", sent: when2(b), results: {} };
      const RES = ["not run", "pass", "fail", "?"];
      for (const n of ["restart", "gps", "acc", "supercap", "temp", "sd", "lsm", "charging"]) f.results[n] = RES[b.take(2)];
      f.gps_ttf_s = b.take(9);
      f.gps_accuracy_m = b.take(7);
      f.gps_sats = b.take(5);
      f.charge_start_mv = mv8(b.take(8));
      f.charge_end_mv = mv8(b.take(8));
      f.temp_c = b.take(6);
      f.version = `0.8.${b.take(6)}`;
    } else if (kind === 7) {
      // firmware 0.8.13: mortality confirmed, sent in a spare slot (two copies)
      f = { type: "mortality", confirmed: when2(b) };
      f.position = pos2(b);
      f.still_min = b.take(10);
      f.check_max_mg = b.take(6);          // 63 = 63 or more
      f.temp_c = b.take(6);
      f.battery_mv = 2700 + 100 * b.take(4);
    } else {
      f = { type: "unknown", code: kind };
    }
    f.layout = 2;
    if (resent) f.resent = true;
    return f;
  }

  // layout: 2 (firmware 0.7 on) or 1 (before); see layoutFor
  function decode(bytes, layout = 2) {
    return layout === 1 ? decode1(bytes) : decode2(bytes);
  }

  // Layout 1, before firmware 0.7
  function decode1(bytes) {
    const b = bits(bytes);
    const kind = b.take(2);
    let f;
    if (kind === 0) {
      f = { type: "position" };
      f.fix_time = when(b);
      f.position = pos(b);
      f.fix = FIX[b.take(2)];
      f.hdop = b.take(3);
      f.ttf_s = b.take(7);
      f.act_median = b.take(3); f.act_max = b.take(3);
      f.battery_mv = 2700 + 100 * b.take(4);
      f.tests = tests(b.take(6));
      f.mortality = MORT[b.take(2)];
      f.still_min_at_least = STILL_MIN[b.take(4)];
    } else if (kind === 1) {
      f = { type: "acc", hour_end: when(b) };
      const lo = [0, 1, 2, 3].map(() => noneIf(b.take(5), 31, v => v * 6 - 90));
      const hi = [0, 1, 2, 3].map(() => noneIf(b.take(5), 31, v => v * 6 - 90));
      const roll = [0, 1, 2, 3].map(() => noneIf(b.take(4), 15, v => v * 24 - (v > 7 ? 360 : 0)));
      const act = [0, 1, 2, 3].map(() => b.take(3));
      f.pitch_min_deg = lo; f.pitch_max_deg = hi; f.roll_deg = roll;
      f.act_median = act.map((a, i) => (lo[i] !== null ? a : null));
      f.turns = b.take(6);
    } else if (kind === 2) {
      f = { type: "health", cycle_end: when(b) };
      f.supply_mv = mv8(b.take(8));
      f.supply_min_mv = mv8(b.take(8));
      f.level = b.take(3);
      f.temp_c = b.take(6);
      f.tests = tests(b.take(6));
      f.errors = b.take(4);
      f.last_error = b.take(6);
      f.days_waiting = b.take(4);
      f.last_sd = SD[b.take(2)];
      f.days_since_sd = b.take(5);
      const free = b.take(7);
      f.sd_free_pct = free === 127 ? null : free;
      f.gps_misses = b.take(4);
      f.restarts = b.take(4);
      f.visits = b.take(2);
      f.mortality = MORT[b.take(2)];
      const h = b.take(3);
      f.still_min_last_hour = h === 7 ? 60 : h ? `up to ${h * 10}` : 0;
    } else {
      f = { type: "start-up", sent: when(b) };
      f.reason = START[b.take(3)];
      f.tests = tests(b.take(6));
      f.fix = FIX[b.take(2)];
      f.ttf_s = b.take(7) * 5;
      f.position = pos(b);
      f.battery_mv = 2700 + 100 * b.take(4);
      f.firmware = b.take(6);
      f.config = b.take(6);
    }
    f.layout = 1;
    return f;
  }

  function hexToBytes(h) {
    const out = [];
    for (let i = 0; i < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
    return out;
  }
  return { decode, decode1, decode2, layoutFor, actScaleFor, gpsAccFor, ACC_M, ACC_M2, hexToBytes, FIX, TESTS };
});
