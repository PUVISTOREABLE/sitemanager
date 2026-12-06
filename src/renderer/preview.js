"use strict";

const buttons = [...document.querySelectorAll("[data-mode]")];
const deviceSelect = document.getElementById("preview-device");
const deviceWrap = document.getElementById("preview-device-wrap");
const api = window.previewApi;
let currentMode = "desktop";

async function applyMode(mode) {
  const result = await api.setMode(mode, deviceSelect.value);
  if (!result?.ok) return;
  currentMode = mode;
  for (const item of buttons) item.classList.toggle("is-active", item.dataset.mode === mode);
  deviceWrap.hidden = mode !== "phone";
}

for (const button of buttons) {
  button.addEventListener("click", () => applyMode(button.dataset.mode));
}

deviceSelect.addEventListener("change", () => {
  if (currentMode === "phone") applyMode("phone");
});
