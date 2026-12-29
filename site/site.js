"use strict";

const $ = selector => document.querySelector(selector);
const root = document.documentElement;
const arabic = root.lang === "ar";
// Both pages load this file, and the Arabic one sits a folder deeper.
const home = new URL(".", document.currentScript.src).pathname;
const t = (en, ar) => arabic ? ar : en;
const cities = [
  [t("Dammam", "الدمام"), 216179],
  [t("Jeddah", "جدة"), 345330],
  [t("Riyadh", "الرياض"), 567072],
  [t("Makkah", "مكة المكرمة"), 146220],
  [t("Khobar", "الخبر"), 78264],
];
const screens = {
  dashboard: {
    route: "/dashboards/1",
    mobileHeight: 3246,
    caption: t("Filter November sales by channel, then select a city to see the figures behind its total.",
      "صفِّ مبيعات نوفمبر حسب قناة البيع، ثم اختر مدينة لتستعرض تفاصيل مبيعاتها."),
    action: t("Open dashboard", "افتح اللوحة"),
    alt: t("Sales overview in the MijaScope demo store", "لوحة أداء المبيعات في متجر مِجهَر التجريبي"),
  },
  data: {
    route: "/data/1/orders",
    mobileHeight: 1992,
    caption: t("Search 6,132 sample orders, sort by amount or follow a city link to see its total sales.",
      "ابحث في 6,132 طلبًا تجريبيًا، ورتّبها حسب المبلغ أو افتح رابط المدينة لمعرفة إجمالي مبيعاتها."),
    action: t("Browse orders", "تصفّح الطلبات"),
    alt: t("November orders in the data explorer", "جدول طلبات نوفمبر في مستعرض البيانات"),
  },
  question: {
    route: "/questions/14?view=line",
    mobileHeight: 2394,
    caption: t("Compare daily sales across channels. Switch between a line chart, bars and a table, then download the results.",
      "قارن المبيعات اليومية بين القنوات. بدّل بين الخطوط والأعمدة والجدول، ثم نزّل النتائج."),
    action: t("Open saved question", "افتح السؤال المحفوظ"),
    alt: t("Daily sales by channel in a saved question", "المبيعات اليومية حسب القناة في سؤال محفوظ"),
  },
};
let view = "dashboard";
let selected = 2;

function address(route) {
  return home + "demo/?lang=" + root.lang + "&theme=" + root.dataset.theme + (route ? "#" + route : "");
}

// Links shared before Arabic had its own page carry the language in the query.
function openLanguage() {
  if (arabic || new URLSearchParams(location.search).get("lang") !== "ar") return false;
  location.replace(home + "ar/" + location.hash);
  return true;
}

function keepPlace() {
  $("#language").hash = location.hash;
}

function preview() {
  const screen = screens[view];
  const suffix = t("", "-ar") + "-" + root.dataset.theme + ".png";
  const mobile = view === "dashboard" ? "mobile" : view + "-mobile";
  for (const button of $(".views").children) {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  }
  $("#caption").textContent = screen.caption;
  $("#open-screen span").textContent = screen.action;
  $("#open-screen").href = $("#full").href = address(screen.route);
  $("#preview").alt = screen.alt;
  $("source").height = screen.mobileHeight;
  $("source").srcset = home + "previews/" + mobile + suffix;
  $("#preview").src = home + "previews/" + view + suffix;
}

function money(amount) {
  const value = amount.toLocaleString("en-US");
  return t("$" + value, value + " ريال");
}

function selectCity(index) {
  selected = index;
  const [city, value] = cities[index];
  const query = new URLSearchParams({ card: "15", col: t("City", "المدينة"), value: city });
  const place = city + " · " + t("November", "نوفمبر");
  for (const button of $("#points").children) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.city) === index));
  }
  $("#place").textContent = place;
  $("#price").textContent = money(value);
  $("#reading").setAttribute("aria-label", t("View sales rows for ", "اعرض صفوف مبيعات ") + place + " · " + money(value));
  $("#reading").href = address("/dashboards/1/rows?" + query.toString());
  $("#reading").hidden = false;
  root.dispatchEvent(new CustomEvent("focus-city", { detail: index }));
}

function theme(mode) {
  root.dataset.theme = mode;
  const label = mode === "dark" ? t("Switch to light mode", "تفعيل الوضع الفاتح")
    : t("Switch to dark mode", "تفعيل الوضع الداكن");
  $("#theme").title = label;
  $("#theme").setAttribute("aria-label", label);
  for (const link of document.querySelectorAll("[data-demo]")) link.href = address(link.dataset.demo);
  preview();
  root.dispatchEvent(new Event("palette"));
  selectCity(selected);
}

async function copyCommand() {
  const code = $("code");
  try {
    await navigator.clipboard.writeText(code.textContent);
    $("#notice").textContent = t("Command copied.", "نُسخ الأمر.");
  } catch {
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $("#notice").textContent = t("Copy the selected command manually.", "انسخ الأمر المحدّد يدويًا.");
  }
}

function menu(open) {
  $("#menu").setAttribute("aria-expanded", String(open));
}

cities.forEach(([city, value], index) => {
  const point = document.createElement("button");
  point.dataset.city = index;
  point.title = city + " · " + money(value);
  point.setAttribute("aria-label", point.title);
  point.onclick = () => selectCity(index);
  $("#points").append(point);
});
for (const button of $(".views").children) {
  button.onclick = () => {
    view = button.dataset.view;
    preview();
  };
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

$("#copy").onclick = copyCommand;
let initial = "dark";
try { initial = localStorage.getItem("theme") === "light" ? "light" : "dark"; } catch { /* Use the default. */ }
// Shared links in the README and older posts still use the original fragment.
function openDemo() {
  if (location.hash === "#demo") location.replace($("[data-demo]").href);
}

theme(initial);
addEventListener("hashchange", keepPlace);
addEventListener("hashchange", openDemo);
keepPlace();
if (!openLanguage()) openDemo();
