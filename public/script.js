// ---------- 24-hour dial ----------
const now = new Date();
const hour = now.getHours();

const dayParts = [
  { until: 5, name: "night", color: "#8fc1cf" },
  { until: 12, name: "morning", color: "#bcd0cd" },
  { until: 17, name: "afternoon", color: "#f2a71b" },
  { until: 21, name: "evening", color: "#e58a4a" },
  { until: 24, name: "night", color: "#8fc1cf" },
];
const part = dayParts.find((p) => hour < p.until);
document.getElementById("day-part").textContent = part.name;
document.documentElement.style.setProperty("--accent", part.color);

// 48 bars, one per half hour, with midnight at the bottom and noon at the top.
const currentBar = hour * 2 + (now.getMinutes() >= 30 ? 1 : 0);
let shapes = "";
for (let i = 0; i < 48; i++) {
  const length = 32 + 22 * Math.sin(i * 0.9) + 20 * Math.sin(i * 2.3 + 1);
  const state = i === currentBar ? "now" : i < currentBar ? "past" : "";
  const end = 95 + (i === currentBar ? 90 : Math.max(8, length));
  shapes += `<line class="bar ${state}" x1="0" y1="95" x2="0" y2="${end.toFixed(1)}" transform="rotate(${i * 7.5})"/>`;
}
const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dial = document.getElementById("dial");
dial.innerHTML = `${shapes}<circle class="core" r="72"/><text class="dial-time">${time}</text>`;
dial.querySelectorAll(".bar").forEach((bar, i) => (bar.style.animationDelay = `${i * 12}ms`));

// ---------- Switching between welcome, sign up and log in ----------
const views = document.querySelectorAll(".view");

function showView(moveFocus) {
  const id = location.hash.slice(1);
  const target = [...views].find((v) => v.id === id) || views[0];
  views.forEach((v) => (v.hidden = v !== target));
  document.querySelectorAll(".status").forEach((s) => (s.textContent = ""));
  if (moveFocus) target.querySelector("input, .btn").focus();
}
window.addEventListener("hashchange", () => showView(true));
showView(false);

// ---------- Show / hide password ----------
document.querySelectorAll(".reveal").forEach((button) => {
  button.addEventListener("click", () => {
    const input = button.previousElementSibling;
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.textContent = show ? "Hide" : "Show";
    button.setAttribute("aria-label", show ? "Hide password" : "Show password");
  });
});

// ---------- Forms: check here for quick feedback; the server checks again ----------
function errorFor(input) {
  if (input.type === "checkbox") return input.checked ? "" : input.dataset.missing;
  if (!input.value.trim()) return `Enter your ${input.name}.`;
  if (input.validity.typeMismatch) return "Enter an email like name@example.com.";
  if (input.minLength > 0 && input.value.length < input.minLength) return `Use at least ${input.minLength} characters.`;
  return "";
}
function check(input) {
  const message = errorFor(input);
  document.getElementById(`${input.id}-e`).textContent = message;
  input.setAttribute("aria-invalid", String(Boolean(message)));
  return !message;
}
document.querySelectorAll("form").forEach((form) => {
  const inputs = [...form.querySelectorAll("input")];
  const submit = form.querySelector("[type=submit]");
  const status = form.querySelector(".status");
  inputs.forEach((input) =>
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true") check(input);
    })
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    status.textContent = "";
    const invalid = inputs.filter((input) => !check(input));
    if (invalid.length) return invalid[0].focus();
    submit.disabled = true;
    try {
      const response = await fetch(form.dataset.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(inputs.map((i) => [i.name, i.type === "checkbox" ? i.checked : i.value]))),
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) return location.assign("/app");
      status.textContent = (await response.json()).error;
    } catch {
      status.textContent = "Can't reach the server. Check your connection and try again.";
    }
    submit.disabled = false;
  });
});
