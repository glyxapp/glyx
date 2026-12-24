// Weather's details (docs/widget-architecture.md §6, §10.1): the widget's panel, route "detail".
// Ten days to pick from; the picked one with a chart of its hours (temperature, chance of rain,
// wind or UV) and its figures. Today's hours are the 24 from now, another day's are its own 24.
//
// Loaded after glyx-charts.js and before main.js: it runs nothing at load, and reads main.js's
// helpers (fmt, round, pct, hourText, condition, today, …) when it draws. Both are classic scripts
// in one global scope, so everything here stays inside this function; WeatherDetail is its one
// global.
const WeatherDetail = (() => {
  "use strict";
  const S = {
    days: { en: "Days", vi: "Các ngày" },
    chart: { en: "Chart", vi: "Biểu đồ" },
    next24: { en: "Next 24 hours", vi: "24 giờ tới" },
    allDay: { en: "Hour by hour", vi: "Theo từng giờ" },
    temp: { en: "Temperature", vi: "Nhiệt độ" },
    rain: { en: "Rain", vi: "Mưa" },
    wind: { en: "Wind", vi: "Gió" },
    uv: { en: "UV", vi: "UV" },
    feels: { en: "Feels like", vi: "Cảm giác như" },
    chance: { en: "Chance of rain", vi: "Khả năng mưa" },
    amount: { en: "Amount", vi: "Lượng mưa" },
    gusts: { en: "Gusts", vi: "Gió giật" },
    from: { en: "From", vi: "Hướng" },
    noRain: { en: "No rain expected in these hours", vi: "Không có mưa trong những giờ này" },
    noUv: { en: "No UV in these hours", vi: "Không có tia UV trong những giờ này" },
    noHours: { en: "No hourly forecast for this day", vi: "Ngày này chưa có dự báo theo giờ" },
    figures: { en: "The day's figures", vi: "Số liệu trong ngày" },
    gustsTo: { en: "{dir} · gusts {v}", vi: "{dir} · giật {v}" },
    uvAt: { en: "highest at {t}", vi: "cao nhất lúc {t}" },
    humidity: { en: "Humidity", vi: "Độ ẩm" },
    average: { en: "average", vi: "trung bình" },
    lowHigh: { en: "lowest to highest", vi: "thấp nhất đến cao nhất" },
    dew: { en: "Dew point {t}", vi: "Điểm sương {t}" },
    visibility: { en: "Visibility", vi: "Tầm nhìn" },
    lowest: { en: "at its lowest", vi: "lúc thấp nhất" },
    pressure: { en: "Pressure", vi: "Áp suất" },
    rising: { en: "rising", vi: "đang tăng" },
    falling: { en: "falling", vi: "đang giảm" },
    steady: { en: "steady", vi: "ổn định" },
    sunrise: { en: "Sunrise", vi: "Bình minh" },
    sunsetAt: { en: "Sunset {t}", vi: "Hoàng hôn {t}" },
    daylight: { en: "{h} h {m} min of daylight", vi: "{h} giờ {m} phút ban ngày" },
    asOf: { en: "As of {t}, the place's time", vi: "Cập nhật lúc {t}, giờ địa phương" },
  };
  const DIRS = {
    en: ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"],
    vi: ["Bắc", "Đông Bắc", "Đông", "Đông Nam", "Nam", "Tây Nam", "Tây", "Tây Bắc"],
  };
  const tr = (k, vars) => host.strings(S)(k, vars);
  const METRICS = ["temp", "rain", "wind", "uv"];
  const num = (v) => typeof v === "number" && Number.isFinite(v);

  // ---- Pure parts (the test calls them) ----------------------------------------------------

  /** Where wind from `deg` degrees comes from, in words; "" when not known. */
  function direction(deg) {
    if (!num(deg)) return "";
    const i = ((Math.round(deg / 45) % 8) + 8) % 8;
    return host.t({ en: DIRS.en[i], vi: DIRS.vi[i] });
  }

  /**
   * The hours of day `d` (its index in the daily series) as indices of the hourly one: today
   * (`now`, main.js nowIn) the 24 from this hour, so what is ahead is not cut off at midnight;
   * another day its own.
   */
  function hoursOf(w, now, d) {
    const times = w.hourly.time;
    if (d === now.day) return Array.from({ length: 25 }, (_, k) => now.hour + k).filter((i) => i >= 0 && i < times.length);
    return ownHours(w, d);
  }
  /** Every hour of day `d`, from its midnight. */
  function ownHours(w, d) {
    const date = w.daily.time[d];
    return w.hourly.time.flatMap((t, i) => (t.slice(0, 10) === date ? [i] : []));
  }

  /** The lowest, highest and mean of `name` over the hours `idx`, and the hour of the highest; null without a value. */
  function spanOf(w, name, idx) {
    const at = idx.filter((i) => num(w.hourly[name]?.[i]));
    if (!at.length) return null;
    const v = at.map((i) => w.hourly[name][i]);
    const max = Math.max(...v);
    return { min: Math.min(...v), max, mean: v.reduce((a, b) => a + b, 0) / v.length, peak: at[v.indexOf(max)], first: v[0], last: v[v.length - 1] };
  }

  /** The day to show for the route's date: its index, or today's when it is not in the forecast or past. */
  function dayIndex(w, now, date) {
    const i = w.daily.time.indexOf(String(date || ""));
    return i >= now.day ? i : now.day;
  }

  // ---- Drawing -----------------------------------------------------------------------------

  // What is picked in the panel: its own view, kept while it is open. `routeOf` is the route it
  // was picked under: opened at another day, that day is the picked one.
  const view = { date: null, metric: "temp", routeOf: undefined };
  let chart = null;

  const measure = (unit, v, digits = 0) => (num(v) ? fmt("num", { style: "unit", unit, maximumFractionDigits: digits }).format(v) : "–");
  const speed = (d, v) => measure(d.imperial ? "mile-per-hour" : "kilometer-per-hour", v);
  // Rain in mm, or in inches, whose hundredths matter.
  const depth = (d, v) => (d.imperial ? measure("inch", v, 2) : measure("millimeter", v, 1));
  /** Visibility comes in metres, or in feet with inches: shown in km or miles, a decimal when near. */
  function distance(d, v) {
    if (!num(v)) return "–";
    const far = d.imperial ? v / 5280 : v / 1000;
    return measure(d.imperial ? "mile" : "kilometer", far, far < 10 ? 1 : 0);
  }
  const dateText = (iso, opts) => fmt("date", { ...opts, timeZone: "UTC" }).format(placeDate(iso));
  const upper = (s) => s.charAt(0).toLocaleUpperCase(host.locale) + s.slice(1);

  /** The panel for forecast `d` ({ place, imperial, w }) at `ms`, opened at `route`. */
  function draw(d, ms, route) {
    const box = document.getElementById("panel");
    const now = nowIn(d.w, ms);
    const asked = route?.params?.date ?? null;
    if (view.routeOf !== asked || view.date == null) Object.assign(view, { date: asked, routeOf: asked });
    const pick = dayIndex(d.w, now, view.date);
    view.date = d.w.daily.time[pick];

    const head = el("div", "wd-head");
    const hours = el("section", "wd-sec");
    const figures = el("section", "wd-sec");
    const days = el("div", "wd-days");
    days.setAttribute("role", "group");
    days.setAttribute("aria-label", tr("days"));
    const buttons = d.w.daily.time.slice(now.day).map((date, k) => {
      const b = dayButton(d.w, now.day + k, k === 0);
      b.onclick = () => {
        view.date = date;
        show(now.day + k);
      };
      return b;
    });
    days.append(...buttons);
    // Picking a day draws its parts alone: the row of days stays, and the focus with it.
    const show = (i) => {
      buttons.forEach((b, k) => b.setAttribute("aria-pressed", String(now.day + k === i)));
      drawHead(head, d, ms, now, i);
      drawHours(hours, d, now, i);
      drawFigures(figures, d, i);
    };
    const link = el("a", "", T("credit"));
    link.href = "https://open-meteo.com/";
    box.replaceChildren(head, days, hours, figures,
      el("div", "wd-foot", el("span", "", tr("asOf", { t: hhmm(d.w.current.time) })), link));
    show(pick);
  }

  function dayButton(w, i, isToday) {
    const rain = w.daily.precipitation_probability_max?.[i];
    const b = el("button", "wd-day",
      el("b", "", isToday ? T("today") : dateText(w.daily.time[i], { weekday: "short" })),
      el("small", "", dateText(w.daily.time[i], { day: "numeric", month: "numeric" })),
      el("span", "ic", weatherEmoji(w.daily.weather_code[i])),
      el("span", "hl", el("b", "", round(w.daily.temperature_2m_max[i])), " ", el("span", "", round(w.daily.temperature_2m_min[i]))),
      el("small", "wet", rain >= 20 ? pct(rain) : ""));
    b.type = "button";
    b.title = condition(w.daily.weather_code[i]);
    return b;
  }

  /** Today: the weather now. Another day: its conditions, high and low. */
  function drawHead(node, d, ms, now, i) {
    const { w, place } = d;
    const isToday = i === now.day;
    const t = isToday ? today(d, ms) : null;
    const code = t ? t.c.weather_code : w.daily.weather_code[i];
    const hi = round(w.daily.temperature_2m_max[i]), lo = round(w.daily.temperature_2m_min[i]);
    const range = [el("i", "up", "↑"), el("b", "", hi), " ", el("i", "dn", "↓"), el("b", "", lo)];
    node.replaceChildren(
      el("span", "ic", weatherEmoji(code, t ? t.c.is_day === 1 : true)),
      el("span", "wd-temp", t ? round(t.c.temperature_2m) : hi),
      el("div", "wd-what",
        el("h2", "", place.name || ""),
        el("div", "", [condition(code), t ? `${tr("feels")} ${round(t.c.apparent_temperature)}` : ""].filter(Boolean).join(" · ")),
        el("div", "wd-range", upper(dateText(w.daily.time[i], { weekday: "long", day: "numeric", month: "long" })), " · ", ...range)));
  }

  /** The hours: what the chart shows, a look at every third hour, then the chart. */
  function drawHours(node, d, now, i) {
    const { w } = d;
    const idx = hoursOf(w, now, i);
    const title = el("h3", "g-eyebrow", tr(i === now.day ? "next24" : "allDay"));
    chart?.destroy?.();
    chart = null;
    // One hour is no line; a day at the forecast's end may have none.
    if (idx.length < 2) return void node.replaceChildren(title, el("p", "wd-none", tr("noHours")));
    const plot = el("div", "wd-plot");
    const seg = el("div", "g-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", tr("chart"));
    const buttons = METRICS.map((m) => {
      const b = el("button", "", tr(m));
      b.type = "button";
      b.onclick = () => {
        view.metric = m;
        pick();
      };
      return b;
    });
    seg.append(...buttons);
    const pick = () => {
      buttons.forEach((b, k) => b.setAttribute("aria-pressed", String(METRICS[k] === view.metric)));
      chart?.destroy?.();
      chart = drawChart(plot, d, idx, view.metric);
    };
    const strip = el("div", "wd-strip", ...idx.filter((_, k) => k % 3 === 0 && k < 24).map((h) => {
      const rain = w.hourly.precipitation_probability?.[h];
      return el("div", "",
        el("small", "", i === now.day && h === now.hour ? T("now") : hourText(w.hourly.time[h])),
        el("span", "ic", weatherEmoji(w.hourly.weather_code[h], w.hourly.is_day[h] === 1)),
        el("b", "", round(w.hourly.temperature_2m[h])),
        el("small", "wet", rain >= 20 ? pct(rain) : ""));
    }));
    node.replaceChildren(el("div", "wd-bar", title, seg), strip, plot);
    pick();
  }

  /** Metric `m` over the hours `idx`, drawn in `node`; the chart, or null where there is nothing to draw. */
  function drawChart(node, d, idx, m) {
    const kit = globalThis.GlyxCharts;
    const h = d.w.hourly;
    const of = (name) => idx.map((i) => h[name]?.[i] ?? null);
    const none = (text) => (node.replaceChildren(el("p", "wd-none", text)), null);
    const when = (i) => hourText(h.time[i]);
    // An hour of tomorrow says its day too: "Fri 25, 1h".
    const full = (i) => `${dateText(h.time[i], { weekday: "short", day: "numeric" })}, ${when(i)}`;
    if (!kit) return null;
    const common = { left: 48, height: 190, label: tr(m) };
    const lines = (series, format, extra, axisFormat = format) => kit.line(node, { ...common, x: idx, series, format, axisFormat, xFormat: when, tipFormat: full, extra });
    const bars = (values, o) => {
      // The kit's bars have no hours under them.
      const plot = el("div");
      const last = idx.length - 1;
      node.replaceChildren(plot, el("div", "wd-axis", ...[0, 6, 12, 18, last].filter((k, n, all) => k <= last && all.indexOf(k) === n).map((k) => el("span", "", when(idx[k])))));
      return kit.bars(plot, { ...common, labels: idx.map(full), values, maxWidth: 16, ...o });
    };
    if (m === "temp") {
      const deg = (v) => (num(v) ? round(v) : "–");
      return lines([
        { name: tr("temp"), values: of("temperature_2m"), color: "var(--wx-warm)", width: 2.25 },
        { name: tr("feels"), values: of("apparent_temperature"), color: "var(--dim)", width: 1.5, dash: true },
      ], deg, (k) => [[condition(h.weather_code[idx[k]]), ""]],
      // The kit's steps may be of 2.5: rounded, they would read 13, 15, 18.
      (v) => `${fmt("num", { maximumFractionDigits: 1 }).format(v)}°`);
    }
    if (m === "wind") {
      return lines([
        { name: tr("wind"), values: of("wind_speed_10m"), color: "var(--accent)" },
        { name: tr("gusts"), values: of("wind_gusts_10m"), color: "var(--dim)", width: 1.5, dash: true },
      ], (v) => speed(d, v), (k) => {
        const dir = direction(h.wind_direction_10m?.[idx[k]]);
        return dir ? [[tr("from"), dir]] : [];
      });
    }
    if (m === "uv") {
      const values = of("uv_index");
      if (!values.some((v) => v > 0)) return none(tr("noUv"));
      return bars(values, { name: tr("uv"), color: "var(--wx-warm)", format: (v) => (num(v) ? fmt("num", { maximumFractionDigits: 1 }).format(v) : "–") });
    }
    const values = of("precipitation_probability");
    if (!values.some((v) => v > 0)) return none(tr("noRain"));
    return bars(values, { name: tr("chance"), color: "var(--accent)", format: pct, extra: (k) => [[tr("amount"), depth(d, h.precipitation?.[idx[k]])]] });
  }

  /** The day's figures, of its own 24 hours: today's too, so its rain and wind are the whole day's. */
  function drawFigures(node, d, i) {
    const { w } = d;
    const day = w.daily;
    const idx = ownHours(w, i);
    const of = (name) => spanOf(w, name, idx);
    const tile = (name, value, small, { tone = "", title = "" } = {}) => {
      const t = el("div", "g-kpi", el("span", "", name), el("b", tone, value), el("small", "", small));
      if (title) t.title = title;
      return t;
    };
    const rain = day.precipitation_probability_max?.[i];
    const feels = of("apparent_temperature"), uv = of("uv_index"), wet = of("relative_humidity_2m");
    const dew = of("dew_point_2m"), seen = of("visibility"), press = of("pressure_msl"), windy = of("wind_speed_10m");
    const turn = press ? press.last - press.first : 0;
    const uvMax = day.uv_index_max?.[i];
    const light = day.daylight_duration?.[i];
    const minutes = num(light) ? Math.round(light / 60) : 0;
    const gust = day.wind_gusts_10m_max?.[i];
    node.replaceChildren(el("h3", "g-eyebrow", tr("figures")), el("div", "g-kpis",
      tile(tr("chance"), num(rain) ? pct(rain) : "–", depth(d, day.precipitation_sum?.[i]), { tone: rain >= 20 ? "wet" : "", title: tr("amount") }),
      tile(tr("feels"), feels ? `${round(feels.min)} – ${round(feels.max)}` : "–", feels ? tr("lowHigh") : ""),
      tile(tr("wind"), speed(d, day.wind_speed_10m_max?.[i] ?? windy?.max),
        num(gust) ? tr("gustsTo", { dir: direction(day.wind_direction_10m_dominant?.[i]), v: speed(d, gust) }) : ""),
      tile(tr("uv"), num(uvMax) ? uvLabel(uvMax) : "–", uv?.max > 0 ? tr("uvAt", { t: hourText(w.hourly.time[uv.peak]) }) : "", { tone: uvTone(uvMax) }),
      tile(tr("humidity"), wet ? pct(Math.round(wet.mean)) : "–", dew ? tr("dew", { t: round(dew.mean) }) : tr("average"), { title: tr("average") }),
      tile(tr("visibility"), distance(d, seen?.min), seen ? tr("lowest") : ""),
      tile(tr("pressure"), press ? `${fmt("num", { maximumFractionDigits: 0 }).format(press.mean)} hPa` : "–", press ? tr(turn >= 2 ? "rising" : turn <= -2 ? "falling" : "steady") : ""),
      tile(tr("sunrise"), hhmm(day.sunrise[i]), tr("sunsetAt", { t: hhmm(day.sunset[i]) }), { title: minutes ? tr("daylight", { h: Math.floor(minutes / 60), m: minutes % 60 }) : "" }),
    ));
  }

  return Object.freeze({ draw, direction, hoursOf, ownHours, spanOf, dayIndex, view });
})();
