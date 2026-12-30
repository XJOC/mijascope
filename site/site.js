"use strict";

// What every page needs. The home page also loads home.js, which uses the names below.
const $ = selector => document.querySelector(selector);
const root = document.documentElement;
const arabic = root.lang === "ar";
// The pages sit at different depths, and this file is beside the English home page.
const home = new URL(".", document.currentScript.src).pathname;
const t = (en, ar) => arabic ? ar : en;

function address(route) {
  return home + "demo/?lang=" + root.lang + "&theme=" + root.dataset.theme + (route ? "#" + route : "");
}

function keepPlace() {
  $("#language").hash = location.hash;
}

function theme(mode) {
  root.dataset.theme = mode;
  const label = mode === "dark" ? t("Switch to light mode", "تفعيل الوضع الفاتح")
    : t("Switch to dark mode", "تفعيل الوضع الداكن");
  $("#theme").title = label;
  $("#theme").setAttribute("aria-label", label);
  for (const link of document.querySelectorAll("[data-demo]")) link.href = address(link.dataset.demo);
  root.dispatchEvent(new Event("palette"));
}

// Where the browser refuses the clipboard, the text is left selected for the reader to copy.
async function copy(code) {
  try {
    await navigator.clipboard.writeText(code.textContent);
    return true;
  } catch {
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return false;
  }
}

// The commands of an article are there to be run.
for (const code of document.querySelectorAll(".article pre code")) {
  const button = document.createElement("button");
  const name = t("Copy", "نسخ");
  button.className = "button";
  button.textContent = name;
  button.setAttribute("aria-live", "polite");
  button.onclick = async () => {
    button.textContent = await copy(code) ? t("Copied", "نُسخ") : t("Selected, now copy it", "حُدّد، فانسخه");
    setTimeout(() => { button.textContent = name; }, 2000);
  };
  code.closest(".command").append(button);
}

function menu(open) {
  $("#menu").setAttribute("aria-expanded", String(open));
}

$("#menu").onclick = () => menu($("#menu").getAttribute("aria-expanded") !== "true");
$("#navigation").onclick = () => menu(false);
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && $("#menu").getAttribute("aria-expanded") === "true") {
    menu(false);
    $("#menu").focus();
  }
});
root.classList.remove("no-script");
$("#theme").onclick = () => {
  const mode = root.dataset.theme === "dark" ? "light" : "dark";
  theme(mode);
  try { localStorage.setItem("theme", mode); } catch { /* Storage is optional. */ }
};

let initial = "dark";
try { initial = localStorage.getItem("theme") === "light" ? "light" : "dark"; } catch { /* Use the default. */ }
theme(initial);
addEventListener("hashchange", keepPlace);
keepPlace();
