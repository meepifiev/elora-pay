import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const SITE = "https://elora-entertainment.ru/ru";
// The stylesheet is kept by browsers for an hour: its address changes with its content, so a new look is seen at once
const STYLE = createHash("sha1").update(readFileSync(new URL("../public/elora.css", import.meta.url))).digest("hex").slice(0, 10);

const TEXTS = {
  paid: ["Оплата", "прошла", "Вернитесь в игру."],
  delivered: ["Оплата", "прошла", "Вернитесь в игру."],
  pending: ["Платёж", "обрабатывается", "Покупка появится в игре после подтверждения."],
  canceled: ["Оплата", "не прошла", "Деньги не списаны. Вернитесь в игру и попробуйте ещё раз."],
  failed: ["Оплата", "не открылась", "Деньги не списаны. Вернитесь в игру и попробуйте ещё раз."],
  unknown: ["Заказ", "не найден", "Вернитесь в игру и попробуйте ещё раз."]
};

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

export function documentPage(title, body) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="/assets/icon.png" type="image/png" sizes="512x512">
<link rel="apple-touch-icon" href="/assets/apple-icon.png" type="image/png" sizes="180x180">
<link rel="stylesheet" href="/assets/elora.css?v=${STYLE}">
</head>
<body>
${body}
</body>
</html>
`;
}

export function authPage({ tab, label, title, accent = "", lead = "", body = "", top = "" }) {
  return documentPage(tab, `<main class="auth-page">
<div class="auth-bg"></div>
<header class="auth-top">
<a href="${SITE}" aria-label="Elora Entertainment"><img src="/assets/elora-logo.png" alt="elora" width="400" height="176"></a>
${top}
</header>
<div class="auth-center">
<div class="auth-box">
<p class="label" style="margin:0">${escapeHtml(label)}</p>
<h1 class="auth-title">${escapeHtml(title)}${accent ? ` <span class="accent">${escapeHtml(accent)}</span>` : ""}</h1>
${lead ? `<p class="auth-lead">${escapeHtml(lead)}</p>` : ""}
${body}
</div>
</div>
</main>`);
}

export function checkoutPage({ order, title, label, email = "", error = "" }) {
  return authPage({
    tab: "Оплата",
    label: "Оплата",
    title,
    body: `<p class="auth-price">${escapeHtml(label)}</p>
<form method="post" action="checkout" id="form" class="auth-form">
<input type="hidden" name="order" value="${escapeHtml(order)}">
<div class="field"><label for="email">Email для чека</label>
<input class="input" id="email" name="email" type="email" inputmode="email" autocomplete="email" required maxlength="254" placeholder="name@example.com" value="${escapeHtml(email)}"></div>
${error ? `<p class="notice-error">${escapeHtml(error)}</p>` : ""}
<button class="button button-primary" type="submit">Перейти к оплате</button>
</form>
<script>
(function () {
  var field = document.getElementById("email");
  try {
    if (!field.value) { field.value = localStorage.getItem("elora-pay-email") || ""; }
    document.getElementById("form").addEventListener("submit", function () { localStorage.setItem("elora-pay-email", field.value); });
  } catch (error) {}
})();
</script>`
  });
}

export function returnPage(status) {
  const [title, accent, lead] = TEXTS[status] ?? TEXTS.unknown;
  return authPage({ tab: `${title} ${accent}`, label: "Elora Pay", title, accent, lead });
}
