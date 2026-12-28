// Who uses the microphone and the camera, as the host reads it from Windows' own notes
// (svc/capture.rs). Nothing is recorded or kept here.
const STR = {
  microphone: { en: "Microphone", vi: "Micro" },
  camera: { en: "Camera", vi: "Camera" },
  free: { en: "Not in use", vi: "Không ai dùng" },
  mic: { en: "Mic", vi: "Mic" },
  started: { en: "{app} is using the {what}", vi: "{app} đang dùng {what}" },
  microphoneIn: { en: "microphone", vi: "micro" },
  cameraIn: { en: "camera", vi: "camera" },
};
const T = host.strings(STR);
const KINDS = ["microphone", "camera"];

function draw(data) {
  for (const kind of KINDS) {
    const row = document.getElementById(kind);
    const apps = data[kind];
    row.toggleAttribute("data-on", apps.length > 0);
    row.querySelector("b").textContent = T(kind);
    row.querySelector("span").textContent = apps.join(", ") || T("free");
    row.title = apps.join(", ");
  }
}

/** The pill shows only while one is in use: none otherwise. */
function glanceOf(data) {
  const on = KINDS.filter((k) => data?.[k].length);
  if (!on.length) return null;
  return {
    emoji: on.includes("camera") ? "📷" : "🎙️",
    text: "●",
    sub: on.map((k) => `${T(k === "microphone" ? "mic" : k)}: ${data[k].join(", ")}`).join("\n"),
    level: "warn",
    // A call going on: worth a place in the smart pill, not ahead of what wants an answer.
    stage: "now",
  };
}

/** The programs that began since `was`, as the notifications to show. */
const begun = (was, data) => (was ? KINDS.flatMap((k) => data[k].filter((app) => !was[k].includes(app)).map((app) => T("started", { app, what: T(`${k}In`) }))) : []);

host.widget({
  source: { load: () => host.capture.status(), shared: true },
  render({ data }) {
    if (data) draw(data);
  },
  glance: ({ data }) => glanceOf(data),
  onData({ data, prev, config, runner }) {
    if (runner && config.notify && data) for (const title of begun(prev, data)) host.notify(title, "");
  },
});
