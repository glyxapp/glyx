// Vietnamese lunar calendar, worked out from the astronomy.
//
// Astronomy: new moons from Jean Meeus, Astronomical Algorithms (2nd ed., 1998), ch. 49; the Sun
// from the VSOP87 theory (Bretagnon and Francou 1988, IMCCE), truncated to 117 terms (within
// 0.4" over 1800-2200), with IAU 1980 nutation and annual aberration (Meeus ch. 22, 25); ΔT from
// the Espenak-Meeus polynomials, measured values since 2005. Checked against JPL's DE440
// ephemeris: every new moon and solar term within a minute of a local midnight lands on the same
// day (the largest difference is 6 s), and against the Hong Kong Observatory tables (see
// docs/lunar.md).
//
// Rules (Aslaksen, The Mathematics of the Chinese Calendar, 2010; Hồ Ngọc Đức's articles on the
// Vietnamese calendar): a month begins on the local day of a new moon; the 11th month holds the
// December solstice; when 13 months lie between two 11th months, the first after the 11th
// without a major solar term (trung khí) is the leap month and repeats the previous number.
//
// Local time follows history: UTC+7 from 1968 (Decision 121-CP, 8 August 1967), UTC+8 before,
// and the Beijing meridian (116°25'E) before 1929, as the Hiệp Kỷ calendar followed the Chinese
// one. South Vietnam kept UTC+8 until 1975; this follows Hanoi. Before 1813 Vietnam used the
// older Đại Thống method with mean solar terms, so leap months there may differ from almanacs
// of the time. Good for 1800-2199. Exposes a global `Lunar`.
(() => {
  "use strict";
  const RAD = Math.PI / 180;
  const SYNODIC = 29.530588861;
  const sin = (deg) => Math.sin(deg * RAD);
  const norm = (deg) => ((deg % 360) + 360) % 360;

  // ---- Calendar days (Meeus ch. 7). A day is named by its Julian Day Number, the JD of its noon.

  function dayNumber(year, month, day) {
    if (month <= 2) {
      year -= 1;
      month += 12;
    }
    const a = Math.floor(year / 100);
    const b = 2 - a + Math.floor(a / 4); // Gregorian calendar
    return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + b - 1524;
  }

  function fromDayNumber(n) {
    const alpha = Math.floor((n - 1867216.25) / 36524.25);
    const a = n + 1 + alpha - Math.floor(alpha / 4);
    const b = a + 1524;
    const c = Math.floor((b - 122.1) / 365.25);
    const d = Math.floor(365.25 * c);
    const e = Math.floor((b - d) / 30.6001);
    const day = b - d - Math.floor(30.6001 * e);
    const month = e < 14 ? e - 1 : e - 13;
    return { day, month, year: month > 2 ? c - 4716 : c - 4715 };
  }

  // ---- ΔT = TT - UT in seconds, for a decimal year (Espenak and Meeus, NASA eclipse canon).

  function deltaT(y) {
    let t;
    if (y < 1860) {
      t = y - 1800;
      return 13.72 - 0.332447 * t + 0.0068612 * t ** 2 + 0.0041116 * t ** 3 - 0.00037436 * t ** 4
        + 0.0000121272 * t ** 5 - 0.0000001699 * t ** 6 + 0.000000000875 * t ** 7;
    }
    if (y < 1900) {
      t = y - 1860;
      return 7.62 + 0.5737 * t - 0.251754 * t ** 2 + 0.01680668 * t ** 3 - 0.0004473624 * t ** 4 + t ** 5 / 233174;
    }
    if (y < 1920) {
      t = y - 1900;
      return -2.79 + 1.494119 * t - 0.0598939 * t ** 2 + 0.0061966 * t ** 3 - 0.000197 * t ** 4;
    }
    if (y < 1941) {
      t = y - 1920;
      return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3;
    }
    if (y < 1961) {
      t = y - 1950;
      return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547;
    }
    if (y < 1986) {
      t = y - 1975;
      return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718;
    }
    if (y < 2005) {
      t = y - 2000;
      return 63.86 + 0.3345 * t - 0.060374 * t ** 2 + 0.0017275 * t ** 3 + 0.000651814 * t ** 4 + 0.00002373599 * t ** 5;
    }
    // Measured since 2005 (IERS); the polynomial for these years ran ahead of what happened.
    if (y < 2025) {
      const i = Math.min(3, Math.floor((y - 2005) / 5));
      return MEASURED[i] + ((MEASURED[i + 1] - MEASURED[i]) * (y - 2005 - i * 5)) / 5;
    }
    // Ahead: from today's value back to the long-term parabola by 2150, as Espenak and Meeus
    // join theirs. Nobody knows this part; a day near midnight late in the range could move.
    const u = (y - 1820) / 100;
    return y < 2150 ? -20 + 32 * u ** 2 - 0.36304 * (2150 - y) : -20 + 32 * u ** 2;
  }
  /** ΔT on 1 January 2005, 2010, 2015, 2020 and 2025. */
  const MEASURED = [64.69, 66.07, 67.64, 69.36, 69.1];

  /** Days to add to a UT instant to get TT. */
  const ttMinusUt = (jd) => deltaT(2000 + (jd - 2451545) / 365.25) / 86400;

  // ---- New moons (Meeus ch. 49). Lunation k = 0 is the new moon of 2000 January 6.

  // Periodic terms of the new moon: [coefficient, power of E, multiples of M, M', F, Ω].
  const NEW_MOON_TERMS = [
    [-0.4072, 0, 0, 1, 0, 0], [0.17241, 1, 1, 0, 0, 0], [0.01608, 0, 0, 2, 0, 0], [0.01039, 0, 0, 0, 2, 0],
    [0.00739, 1, -1, 1, 0, 0], [-0.00514, 1, 1, 1, 0, 0], [0.00208, 2, 2, 0, 0, 0], [-0.00111, 0, 0, 1, -2, 0],
    [-0.00057, 0, 0, 1, 2, 0], [0.00056, 1, 1, 2, 0, 0], [-0.00042, 0, 0, 3, 0, 0], [0.00042, 1, 1, 0, 2, 0],
    [0.00038, 1, 1, 0, -2, 0], [-0.00024, 1, -1, 2, 0, 0], [-0.00017, 0, 0, 0, 0, 1], [-0.00007, 0, 2, 1, 0, 0],
    [0.00004, 0, 0, 2, -2, 0], [0.00004, 0, 3, 0, 0, 0], [0.00003, 0, 1, 1, -2, 0], [0.00003, 0, 0, 2, 2, 0],
    [-0.00003, 0, 1, 1, 2, 0], [0.00003, 0, -1, 1, 2, 0], [-0.00002, 0, -1, 1, -2, 0], [-0.00002, 0, 1, 3, 0, 0],
    [0.00002, 0, 0, 4, 0, 0],
  ];
  // Planetary arguments A1-A14: [coefficient, constant, rate per lunation, t² term].
  const PLANETARY = [
    [0.000325, 299.77, 0.107408, -0.009173], [0.000165, 251.88, 0.016321], [0.000164, 251.83, 26.651886],
    [0.000126, 349.42, 36.412478], [0.00011, 84.66, 18.206239], [0.000062, 141.74, 53.303771],
    [0.00006, 207.14, 2.453732], [0.000056, 154.84, 7.30686], [0.000047, 34.52, 27.261239],
    [0.000042, 207.19, 0.121824], [0.00004, 291.34, 1.844379], [0.000037, 161.72, 24.198154],
    [0.000035, 239.56, 25.513099], [0.000023, 331.55, 3.592518],
  ];

  /** The instant (JD, UT) of new moon k. */
  function newMoon(k) {
    const t = k / 1236.85;
    let jde = 2451550.09766 + SYNODIC * k + 0.00015437 * t ** 2 - 0.00000015 * t ** 3 + 0.00000000073 * t ** 4;
    const e = 1 - 0.002516 * t - 0.0000074 * t ** 2;
    const m = 2.5534 + 29.1053567 * k - 0.0000014 * t ** 2 - 0.00000011 * t ** 3;
    const mm = 201.5643 + 385.81693528 * k + 0.0107582 * t ** 2 + 0.00001238 * t ** 3 - 0.000000058 * t ** 4;
    const f = 160.7108 + 390.67050284 * k - 0.0016118 * t ** 2 - 0.00000227 * t ** 3 + 0.000000011 * t ** 4;
    const om = 124.7746 - 1.56375588 * k + 0.0020672 * t ** 2 + 0.00000215 * t ** 3;
    for (const [c, pe, a, b, cf, co] of NEW_MOON_TERMS) jde += c * e ** pe * sin(a * m + b * mm + cf * f + co * om);
    for (const [c, base, rate, t2 = 0] of PLANETARY) jde += c * sin(base + rate * k + t2 * t ** 2);
    return jde - ttMinusUt(jde);
  }

  // ---- The Sun: VSOP87D Earth series (heliocentric, ecliptic and equinox of date), truncated.
  // Each row is one power of τ (Julian millennia from J2000, TT) as [amplitude, phase, frequency]...

  const EARTH_L = [
    [1.753470457,0,0,.03341656456,4.669256804,6283.07585,.00034894275,4.626102418,12566.1517,.00003417571,2.828865796,3.523118349,.00003497056,2.74411801,5753.384885,.00003135896,3.627670418,77713.77147,.00002676218,4.418083514,7860.419392,.00002342687,6.135162376,3930.209696,.00001273166,2.037096558,529.6909651,.00001324292,.7424635635,11506.76977,.00000901855,2.045054435,26.2983198,.00001199167,1.109629443,1577.343542,.00000857223,3.50849157,398.1490034,.00000779786,1.178826521,5223.69392,.0000099025,5.232681296,5884.926847,.00000753141,2.533390538,5507.553239,.00000505264,4.582925631,18849.22755,.00000492379,4.205066399,775.5226113,.00000356655,2.919541169,.0673103028,.00000284125,1.898690342,796.2980068,.0000024281,.3448114091,5486.777843,.00000317087,5.849019522,11790.62909,.00000271039,.3148860765,10977.0788,.0000020616,4.806466061,2544.31442,.00000205385,1.869478137,5573.142801,.00000202261,2.457677955,6069.776755,.00000126184,1.083026302,20.77539549,.00000155516,.8330607381,213.2990954,.00000115132,.6454491168,.9803210682,.00000102851,.6359984673,4694.002955,.00000101724,4.266798214,7.113547001,9.9206e-7,6.209929403,2146.165416,.00000132212,3.411182756,2942.463423,9.7607e-7,.6810127227,155.4203994,8.5128e-7,1.29870743,6275.962303,7.4651e-7,1.755089162,5088.62884,.00000101895,.9756922182,15720.83878,8.4711e-7,3.67080093,71430.69562,7.3547e-7,4.679265655,801.8209311,7.3874e-7,3.503194432,3154.687085,7.8756e-7,3.036983131,12036.46073,7.9637e-7,1.807913307,17260.15465,8.5803e-7,5.983226313,161000.6857,5.6963e-7,2.78430398,6286.598968,6.1148e-7,1.81839811,7084.896781,6.9627e-7,.8329759697,9437.762935,5.6116e-7,4.386948808,14143.49524,6.2449e-7,3.977638806,8827.39027,5.1145e-7,.283068645,5856.477659,5.5577e-7,3.470060091,6279.552732,4.1036e-7,5.368173514,8429.241266,5.1605e-7,1.33282747,1748.016413,5.1992e-7,.1891494583,12139.55351,4.9e-7,.4873506503,1194.44701,3.92e-7,6.16832995,10447.38784,3.5566e-7,1.775973147,6812.766815,3.677e-7,6.041338593,10213.28555,3.6596e-7,2.569552386,1059.38193,3.3291e-7,.5930949946,17789.84562,3.5954e-7,1.708761119,2352.866154,4.0938e-7,2.398508817,19651.04848,3.0047e-7,2.739751239,1349.86741,3.0412e-7,.4429446414,83996.84732,2.3663e-7,.4847356776,8031.092263,2.3574e-7,2.0652772,3340.612427,2.1089e-7,4.148254641,951.7184063,2.4738e-7,.2148476214,3.590428652,2.5352e-7,3.164709534,4690.479836,2.282e-7,5.22197888,4705.732308,2.1419e-7,1.425637355,16730.46369,2.1891e-7,5.555943026,553.5694028,1.7481e-7,4.560529004,135.06508,1.9925e-7,5.222084713,12168.0027,1.986e-7,5.774701677,6309.37417,2.03e-7,.3713379295,283.8593189,1.4421e-7,4.193153325,242.728604,1.6225e-7,5.988377226,11769.85369,1.5077e-7,4.195671811,6256.77753,1.9124e-7,3.822199969,23581.25818,1.8888e-7,5.38626881,149854.4001,1.4346e-7,3.723550844,38.02767264,1.7898e-7,2.214907356,13367.97263,1.2054e-7,2.622295883,955.5997416,1.1287e-7,.1773932809,4164.31199,1.3971e-7,4.4013814,6681.224853,1.3621e-7,1.889344714,7632.94326,1.2503e-7,1.130524122,5.522924307,1.0498e-7,5.359095187,1592.596014,1.0327e-7,6.199825661,6438.496249,1.2003e-7,1.003514567,632.7837393,1.0827e-7,.3273452022,103.0927742,1.0005e-7,6.029149633,5746.271338,1.0523e-7,.9387180551,11926.25441],
    [6283.319667,0,0,.00206058863,2.678234556,6283.07585,.0000430343,2.635126504,12566.1517,.00000425264,1.590469807,3.523118349,.00000108977,2.96618002,1577.343542,9.3478e-7,2.592128354,18849.22755,.00000119261,5.795574878,26.2983198,7.2122e-7,1.138461582,529.6909651,6.7768e-7,1.874723048,398.1490034,6.7327e-7,4.409182352,5507.553239,5.9027e-7,2.887970385,5223.69392,5.5976e-7,2.174716803,155.4203994],
    [.0005291887,0,0,.00008719837,1.072096652,6283.07585,.00000309125,.8672881883,12566.1517],
    [],
    [],
    [],
  ];
  const EARTH_R = [
    [1.000139888,0,0,.01670699626,3.098463508,6283.07585,.00013956023,3.055246096,12566.1517,.0000308372,5.198466744,77713.77147,.00001628461,1.17387749,5753.384885,.00001575568,2.846852458,7860.419392,.00000924799,5.452922341,11506.76977,.00000542444,4.564091498,3930.209696],
    [.00103018608,1.107489696,6283.07585],
    [],
    [],
    [],
    [],
  ];

  const series = (rows, tau) => {
    let sum = 0;
    for (let p = rows.length - 1; p >= 0; p--) {
      const row = rows[p];
      let s = 0;
      for (let i = 0; i < row.length; i += 3) s += row[i] * Math.cos(row[i + 1] + row[i + 2] * tau);
      sum = sum * tau + s;
    }
    return sum;
  };

  // Nutation in longitude, IAU 1980, the terms above 0.01" (Meeus ch. 22): [D, M, M', F, Ω, 0.0001", per century].
  const NUTATION = [
    [0, 0, 0, 0, 1, -171996, -174.2], [-2, 0, 0, 2, 2, -13187, -1.6], [0, 0, 0, 2, 2, -2274, -0.2],
    [0, 0, 0, 0, 2, 2062, 0.2], [0, 1, 0, 0, 0, 1426, -3.4], [0, 0, 1, 0, 0, 712, 0.1],
    [-2, 1, 0, 2, 2, -517, 1.2], [0, 0, 0, 2, 1, -386, -0.4], [0, 0, 1, 2, 2, -301, 0],
    [-2, -1, 0, 2, 2, 217, -0.5], [-2, 0, 1, 0, 0, -158, 0], [-2, 0, 0, 2, 1, 129, 0.1],
    [0, 0, -1, 2, 2, 123, 0], [2, 0, 0, 0, 0, 63, 0], [0, 0, 1, 0, 1, 63, 0.1],
    [2, 0, -1, 2, 2, -59, 0], [0, 0, -1, 0, 1, -58, -0.1], [0, 0, 1, 2, 1, -51, 0],
  ];

  /** Apparent geocentric longitude of the Sun in degrees at a UT instant. */
  function sunLongitude(jd) {
    const tau = (jd + ttMinusUt(jd) - 2451545) / 365250;
    const t = tau * 10;
    const l = series(EARTH_L, tau) / RAD + 180; // geocentric: the Earth seen from the Sun, turned around
    const r = series(EARTH_R, tau);
    const d = 297.85036 + 445267.11148 * t;
    const m = 357.52772 + 35999.05034 * t;
    const mm = 134.96298 + 477198.867398 * t;
    const f = 93.27191 + 483202.017538 * t;
    const om = 125.04452 - 1934.136261 * t;
    let dpsi = 0;
    for (const [a, b, c, e, g, s, st] of NUTATION) dpsi += (s + st * t) * sin(a * d + b * m + c * mm + e * f + g * om);
    // FK5 frame (-0.09033"), nutation, and aberration (-20.4898" at 1 au).
    return norm(l + (-0.09033 + dpsi / 10000 - 20.4898 / r) / 3600);
  }

  // ---- The calendar.

  const memo = (fn) => {
    const cache = new Map();
    return (x) => {
      if (!cache.has(x)) cache.set(x, fn(x));
      return cache.get(x);
    };
  };

  // Hours ahead of UT of the calendar's local time, by era (see the top of the file).
  const UTC7_FROM = dayNumber(1968, 1, 1) - 0.5 - 7 / 24;
  const UTC8_FROM = dayNumber(1929, 1, 1) - 0.5 - 8 / 24;
  const zone = (jd) => (jd >= UTC7_FROM ? 7 : jd >= UTC8_FROM ? 8 : (116 + 25 / 60) / 15) / 24;

  /** The local day that holds a UT instant. */
  const localDay = (jd) => Math.floor(jd + 0.5 + zone(jd));
  /** The UT instant that starts local day n. */
  const dayStart = (n) => n - 0.5 - zone(n - 0.5 - 7 / 24);
  /** The day lunation k begins on. */
  const monthStart = memo((k) => localDay(newMoon(k)));
  /** Which of the 24 solar terms (0 = from 0°, 1 = from 15°, ...) the Sun is in at a UT instant. */
  const termAt = (jd) => Math.floor(sunLongitude(jd) / 15);
  /** Which 30° sector (major solar term) the Sun is in at the start of day n. */
  const sector = (n) => Math.floor(termAt(dayStart(n)) / 2);

  /** The lunation whose month holds day n. */
  function lunationOf(n) {
    let k = Math.round((n - 2451550.1) / SYNODIC);
    while (monthStart(k + 1) <= n) k++;
    while (monthStart(k) > n) k--;
    return k;
  }

  /** Lunation of the 11th month that holds the December solstice of solar year y. */
  const month11 = memo((y) => {
    // The first local day that ends in the term of the solstice (Đông chí, term 18).
    let n = dayNumber(y, 12, 19);
    while (termAt(dayStart(n + 1)) !== 18) n++;
    return lunationOf(n);
  });

  /**
   * For the lunar year from the 11th month of solar year y to the next 11th month: how many
   * months after that 11th month the leap month comes, or 0 when the year has 12 months.
   */
  const leapAfter = memo((y) => {
    const a = month11(y);
    if (month11(y + 1) - a !== 13) return 0;
    for (let i = 1; i <= 12; i++) if (sector(monthStart(a + i)) === sector(monthStart(a + i + 1))) return i;
    return 0;
  });

  /** { day, month, year, leap, jd } for a solar date; `jd` is the day's Julian Day Number. */
  function fromSolar(dd, mm, yy) {
    const n = dayNumber(yy, mm, dd);
    const k = lunationOf(n);
    // The 11th month at or before this one: December of this solar year or of the one before.
    const y = month11(yy) <= k ? yy : yy - 1;
    let i = k - month11(y);
    const leapAt = leapAfter(y);
    let leap = false;
    if (leapAt && i >= leapAt) {
      leap = i === leapAt;
      i -= 1;
    }
    // i = 0 is the 11th month, 1 the 12th (both in lunar year y), 2 the 1st of year y + 1.
    return { day: n - monthStart(k) + 1, month: ((i + 10) % 12) + 1, year: i >= 2 ? y + 1 : y, leap, jd: n };
  }

  /** Solar { day, month, year } of a lunar date, or null for a leap month that year does not have. */
  function toSolar(day, month, year, leap = false) {
    // The 11th and 12th months belong to the 11th month of the same solar year, the rest to the one before.
    const y = month >= 11 ? year : year - 1;
    let i = (month + 1) % 12;
    const leapAt = leapAfter(y);
    if (leap) {
      if (!leapAt || leapAt - 1 !== i) return null;
      i += 1;
    } else if (leapAt && i >= leapAt) {
      i += 1;
    }
    return fromDayNumber(monthStart(month11(y) + i) + day - 1);
  }

  const CAN = ["Giáp", "Ất", "Bính", "Đinh", "Mậu", "Kỷ", "Canh", "Tân", "Nhâm", "Quý"];
  const CHI = ["Tý", "Sửu", "Dần", "Mão", "Thìn", "Tỵ", "Ngọ", "Mùi", "Thân", "Dậu", "Tuất", "Hợi"];
  // The branches' animals as the Vietnamese zodiac has them (Sửu the buffalo, Mão the cat), by
  // their pictures' names in zodiac/.
  const ANIMALS = ["rat", "buffalo", "tiger", "cat", "dragon", "snake", "horse", "goat", "monkey", "rooster", "dog", "pig"];
  // Starting at 0° (spring equinox), 15° apart.
  const TERMS = [
    "Xuân phân", "Thanh minh", "Cốc vũ", "Lập hạ", "Tiểu mãn", "Mang chủng",
    "Hạ chí", "Tiểu thử", "Đại thử", "Lập thu", "Xử thử", "Bạch lộ",
    "Thu phân", "Hàn lộ", "Sương giáng", "Lập đông", "Tiểu tuyết", "Đại tuyết",
    "Đông chí", "Tiểu hàn", "Đại hàn", "Lập xuân", "Vũ thủy", "Kinh trập",
  ];
  // Auspicious two-hour periods, from Tý, by the day's earthly branch (Tý/Ngọ, Sửu/Mùi, ...).
  const GOOD_HOURS = ["110100101100", "001101001011", "110011010010", "101100110100", "001011001101", "010010110011"];

  /** Names for a lunar date from `fromSolar`. */
  function describe(l) {
    const branch = (l.jd + 1) % 12;
    return {
      year: `${CAN[(l.year + 6) % 10]} ${CHI[(l.year + 8) % 12]}`,
      month: `${CAN[(l.year * 12 + l.month + 3) % 10]} ${CHI[(l.month + 1) % 12]}`,
      day: `${CAN[(l.jd + 9) % 10]} ${CHI[branch]}`,
      // The animals of the year's, month's and day's branches.
      animal: { year: ANIMALS[(l.year + 8) % 12], month: ANIMALS[(l.month + 1) % 12], day: ANIMALS[branch] },
      // Solar term the day is in, measured at the end of the local day.
      term: TERMS[termAt(dayStart(l.jd + 1))],
      goodHours: [...GOOD_HOURS[branch % 6]].flatMap((on, i) =>
        on === "1" ? [{ name: CHI[i], animal: ANIMALS[i], from: (i * 2 + 23) % 24, to: (i * 2 + 1) % 24 }] : []),
    };
  }

  globalThis.Lunar = Object.freeze({ fromSolar, toSolar, describe });
})();
