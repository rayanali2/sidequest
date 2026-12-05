const samples = {
  "0042": { ask: "Test my onboarding", place: "Demo Hall · today, 3 pm", duration: "5 min", cents: 2000, scout: "maya" },
  "0087": { ask: "Try my event check-in", place: "Demo Studio · tomorrow, 1 pm", duration: "10 min", cents: 0, scout: "jules" },
};

const names = new Map([
  ["maya", "Maya"],
  ["imani", "Imani"],
  ["jules", "Jules"],
]);

const params = new URLSearchParams(location.search);
const number = params.get("quest") === "0087" ? "0087" : "0042";
const sample = samples[number];
const suppliedCents = params.get("cents");
const scoutParam = params.get("scout");
const state = {
  ...sample,
  number,
  ask: params.get("ask")?.trim().slice(0, 100) || sample.ask,
  cents: /^\d{1,5}$/.test(suppliedCents ?? "") ? Number(suppliedCents) : sample.cents,
  scout: names.has(scoutParam) ? scoutParam : sample.scout,
};

const money = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
const formatCents = (cents) => money.format(cents / 100);

function rewardLabels(cents) {
  if (cents === null) return { total: "—", scoutPay: "—", helperPay: "—" };
  const scoutCents = Math.round(cents / 5);
  return {
    total: cents === 0 ? "Free" : formatCents(cents) + " CAD",
    scoutPay: formatCents(scoutCents),
    helperPay: formatCents(cents - scoutCents),
  };
}

function showBindings(values) {
  document.querySelectorAll("[data-bind]").forEach((element) => {
    const key = element.dataset.bind;
    if (Object.hasOwn(values, key)) element.textContent = values[key];
  });
}

const destinations = {
  create: "create.html",
  scout: "scout.html",
  helper: "helper.html",
  "check-in": "check-in.html",
  "check-route": "timeline.html?stage=helper",
  vouch: "timeline.html?stage=scout&advance=scout",
  accept: "timeline.html?stage=helper&advance=helper",
};

function nextUrl(destination) {
  const [path, search] = destination.split("?");
  const query = new URLSearchParams(search);
  if (state.number !== "0042") query.set("quest", state.number);
  if (state.ask !== sample.ask) query.set("ask", state.ask);
  if (state.cents !== sample.cents) query.set("cents", state.cents);
  if (state.scout !== sample.scout) query.set("scout", state.scout);
  return query.size ? path + "?" + query : path;
}

function setupCreate(form) {
  const ask = form.elements.namedItem("ask");
  const reward = form.elements.namedItem("reward");
  const custom = form.elements.namedItem("custom");
  const customWrap = document.querySelector("#custom-wrap");
  const preset = ["0", "1000", "2000"].includes(String(state.cents));
  ask.value = state.ask;
  reward.value = preset ? String(state.cents) : "custom";
  if (!preset) custom.value = (state.cents / 100).toFixed(2);

  function selectedCents() {
    if (reward.value !== "custom") return Number(reward.value);
    return custom.value !== "" && custom.validity.valid ? Math.round(custom.valueAsNumber * 100) : null;
  }

  function updatePreview() {
    const isCustom = reward.value === "custom";
    customWrap.hidden = !isCustom;
    custom.disabled = !isCustom;
    custom.required = isCustom;
    showBindings(rewardLabels(selectedCents()));
  }

  form.addEventListener("input", (event) => {
    if (event.target === ask) ask.setCustomValidity("");
    if (event.target === custom || event.target.name === "reward") updatePreview();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!ask.value.trim()) {
      ask.setCustomValidity("Enter a short ask for the Helper.");
      ask.reportValidity();
      return;
    }
    state.ask = ask.value.trim();
    state.cents = selectedCents();
    location.assign(nextUrl("scouts.html"));
  });

  updatePreview();
}

function setupShortlist(form) {
  const scout = form.elements.namedItem("scout");
  scout.value = state.scout;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    state.scout = scout.value;
    location.assign(nextUrl("timeline.html?stage=requested"));
  });
}

const stages = {
  requested: {
    badge: "Waiting for Scout",
    next: "scout",
    action: "Open Scout link",
    hint: "Open the link as the sample Scout to vouch and forward the ticket.",
  },
  scout: {
    badge: "Scout vouched",
    next: "helper",
    action: "Open Helper link",
    hint: "The Helper can open the link and accept the sample quest.",
  },
  helper: {
    badge: "Helper accepted",
    next: "check-in",
    action: "Open check-in",
    hint: "After the sample favor, both roles confirm using the check-in ticket.",
  },
};

function setupTimeline() {
  const suppliedStage = params.get("stage");
  const stage = Object.hasOwn(stages, suppliedStage) ? suppliedStage : "scout";
  const advance = params.get("advance");
  const details = stages[stage];
  const route = document.querySelector(".route");
  route.dataset.stage = stage;

  if ((advance === "scout" || advance === "helper") && stage === advance) {
    route.dataset.animate = advance;
  }

  const scout = route.querySelector('[data-stop="scout"]');
  const helper = route.querySelector('[data-stop="helper"]');
  scout.toggleAttribute("data-reached", stage !== "requested");
  helper.toggleAttribute("data-reached", stage === "helper");
  scout.querySelector("[data-route-label]").textContent = stage === "requested" ? "Awaiting reply" : "Vouched";
  helper.querySelector("[data-route-label]").textContent = stage === "helper" ? "Accepted" : "Pending acceptance";

  document.querySelector("#route-status").textContent = details.badge;
  document.querySelector("#next-stop").textContent = details.hint;
  const link = document.querySelector("#route-link");
  link.dataset.next = details.next;
  link.firstChild.textContent = details.action + " ";
}

function setupCheckIn(form) {
  const pin = form.elements.namedItem("pin");
  const pinHelp = pin.getAttribute("aria-describedby");
  const error = document.querySelector("#pin-error");

  pin.addEventListener("input", () => {
    error.hidden = true;
    pin.removeAttribute("aria-invalid");
    pin.setAttribute("aria-describedby", pinHelp);
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (pin.value !== "2042") {
      error.hidden = false;
      pin.setAttribute("aria-invalid", "true");
      pin.setAttribute("aria-describedby", pinHelp + " pin-error");
      pin.focus();
      return;
    }
    location.assign(nextUrl("receipt.html"));
  });
}

showBindings({ ...state, ...rewardLabels(state.cents), scout: names.get(state.scout) });

document.querySelectorAll("[data-paid]").forEach((label) => {
  label.hidden = state.cents === 0;
});

const screen = document.body.dataset.screen;
if (screen === "create") setupCreate(document.querySelector("#create-form"));
if (screen === "scouts") setupShortlist(document.querySelector("#scout-form"));
if (screen === "timeline") setupTimeline();
if (screen === "check-in") setupCheckIn(document.querySelector("#check-in-form"));

document.querySelectorAll("[data-next]").forEach((link) => {
  link.href = nextUrl(destinations[link.dataset.next]);
});
