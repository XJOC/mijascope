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
