import { authPage, documentPage, escapeHtml } from "./pages.js";
import { formatAmount } from "./yookassa.js";
import { priceLabel } from "./service.js";

const STATUSES = { created: "создан", pending: "ждёт оплаты", paid: "оплачен", delivered: "выдан", canceled: "отменён" };

const ICONS = {
  games: `<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>`,
  orders: `<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>`,
  cabinet: `<path d="M7 7h10v10"/><path d="M7 17 17 7"/>`,
  logout: `<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>`
};

function icon(name, size = 17) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

function shell({ tab, active, crumbs, title, body, cabinetAdminUrl = "" }) {
  const link = (key, href, label) => `<a href="${href}" class="nav-link${active === key ? " is-active" : ""}"${active === key ? ' aria-current="page"' : ""}>${icon(key)}${label}</a>`;
  const trail = crumbs.map((crumb, index) => index === crumbs.length - 1
    ? `<span class="current">${escapeHtml(crumb.label)}</span>`
    : `${crumb.href ? `<a href="${crumb.href}">${escapeHtml(crumb.label)}</a>` : escapeHtml(crumb.label)} <span class="separator">/</span>`).join(" ");
  return documentPage(tab, `<div class="cabinet-shell">
<nav aria-label="разделы elora pay" class="cabinet-sidebar">
<div class="sidebar-head">
<a href="/admin" aria-label="elora pay" style="display:block"><img src="/assets/elora-logo.png" alt="elora" width="400" height="176"></a>
<span class="label sidebar-meta">pay</span>
<form method="post" action="/admin/logout" class="sidebar-head-action"><button type="submit" class="button button-small" aria-label="выйти">${icon("logout", 14)}</button></form>
</div>
<div class="cabinet-nav">
${link("games", "/admin", "игры")}
${link("orders", "/admin/orders", "платежи")}
${cabinetAdminUrl ? `<a href="${escapeHtml(cabinetAdminUrl)}" class="nav-link">${icon("cabinet")}админка кабинета</a>` : ""}
</div>
<div class="sidebar-foot">
<form method="post" action="/admin/logout"><button type="submit" class="button" style="width:100%">${icon("logout", 15)}выйти</button></form>
</div>
</nav>
<main class="cabinet-main">
<header class="page-head"><span class="page-breadcrumb">${trail}</span></header>
<h1 class="page-title">${escapeHtml(title)}</h1>
${body}
</main>
</div>`);
}

function errorBlock(error) {
  return error ? `<p class="notice-error">${escapeHtml(error)}</p>` : "";
}

const SITE_BUTTON = `<a class="button button-small" href="https://elora-entertainment.ru/ru">на сайт</a>`;

export function loginPage({ error = "", configured = true, cabinetAdminUrl = "" } = {}) {
  const cabinet = cabinetAdminUrl ? `<a class="button button-primary" href="${escapeHtml(cabinetAdminUrl)}" style="margin-top:28px">открыть админку кабинета</a>` : "";
  const password = configured
    ? `<form method="post" action="/admin/login" class="auth-form">
<div class="field"><label for="password">пароль</label><input class="input" id="password" name="password" type="password" autocomplete="current-password" required></div>
${errorBlock(error)}
<button class="button" type="submit">войти по паролю</button>
</form>`
    : errorBlock(error);
  return authPage({
    tab: "elora pay",
    label: "elora pay",
    title: "игры, товары,",
    accent: "платежи",
    lead: cabinetAdminUrl ? "вход через админку кабинета: откройте там пункт Elora Pay." : configured ? "войдите, чтобы управлять играми и товарами." : "вход ещё не настроен.",
    body: cabinet + password,
    top: SITE_BUTTON
  });
}

export function setupPage({ token, error = "" }) {
  return authPage({
    tab: "пароль",
    label: "elora pay",
    title: "задайте",
    accent: "пароль",
    lead: "им вы будете входить в Elora Pay.",
    body: `<form method="post" action="/admin/setup" class="auth-form">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<div class="field"><label for="password">новый пароль, не короче 8 символов</label><input class="input" id="password" name="password" type="password" autocomplete="new-password" required minlength="8"></div>
${errorBlock(error)}
<button class="button button-primary" type="submit">сохранить и войти</button>
</form>`,
    top: SITE_BUTTON
  });
}

export function messagePage({ title, accent, lead }) {
  return authPage({ tab: `${title} ${accent}`, label: "elora pay", title, accent, lead, body: `<p class="auth-foot"><a href="/admin/login">ко входу</a></p>`, top: SITE_BUTTON });
}

export function gamesPage({ games, error = "", draft = {}, cabinetAdminUrl = "" }) {
  const rows = games.length
    ? games.map((game) => `<tr><td><a href="/admin/games/${encodeURIComponent(game.id)}">${escapeHtml(game.title)}</a></td><td class="mono">${escapeHtml(game.id)}</td><td class="mono">${escapeHtml(game.shopId || "нет")}</td><td class="right">${game.products.size}</td></tr>`).join("\n")
    : `<tr><td colspan="4" class="is-empty">игр пока нет. добавьте первую ниже.</td></tr>`;
  return shell({
    tab: "игры",
    active: "games",
    cabinetAdminUrl,
    crumbs: [{ label: "elora pay" }, { label: "игры" }],
    title: "игры",
    body: `<p class="page-lead">Game ID из этой таблицы указывается в окне Elora SDK, в настройках провайдера YooKassa Payments.</p>
<section class="panel"><div class="table-scroll"><table class="data-table">
<tr><th>название</th><th>Game ID</th><th>магазин</th><th class="right">товаров</th></tr>
${rows}
</table></div></section>
<section class="page-block">
<h2 class="block-title">новая игра</h2>
${errorBlock(error)}
<form method="post" action="/admin/games" class="form-row">
<div class="field"><label for="title">название</label><input class="input" id="title" name="title" required maxlength="100" value="${escapeHtml(draft.title ?? "")}"></div>
<div class="field"><label for="id">Game ID, латиницей</label><input class="input" id="id" name="id" required maxlength="64" pattern="[A-Za-z0-9_.\\-]+" placeholder="my-game" value="${escapeHtml(draft.id ?? "")}"></div>
<button class="button button-primary" type="submit" style="min-height:52px">добавить</button>
</form>
</section>`
  });
}

function shopBlock({ game, path, draft, webhookUrl }) {
  const state = game.shopBroken
    ? `ключ магазина ${escapeHtml(game.shopId)} не читается. введите его заново, до этого игра не принимает платежи.`
    : game.shopId
      ? `платежи этой игры идут в магазин ${escapeHtml(game.shopId)}.`
      : "магазин не указан, игра не принимает платежи.";
  const webhook = webhookUrl ? ` в настройках магазина в ЮKassa укажите URL для уведомлений: <span class="mono" style="color:var(--color-text)">${escapeHtml(webhookUrl)}</span>` : "";
  const remove = game.shopId
    ? `\n<form method="post" action="${path}/shop/delete" onsubmit="return confirm('отвязать магазин от игры?')"><button class="button button-small button-danger" type="submit" style="padding-inline:0">отвязать магазин</button></form>`
    : "";
  return `<section class="page-block">
<h2 class="block-title">магазин ЮKassa</h2>
<p class="block-lead">у каждой игры свой магазин: ЮKassa разрешает один магазин на одну игру. ${state}${webhook}</p>
<form method="post" action="${path}/shop" class="form-row" autocomplete="off">
<div class="field is-medium"><label for="shop-id">Shop ID</label><input class="input" id="shop-id" name="shopId" required maxlength="20" inputmode="numeric" pattern="[0-9]+" value="${escapeHtml(draft.shopId ?? game.shopId ?? "")}"></div>
<div class="field"><label for="shop-key">секретный ключ</label><input class="input" id="shop-key" name="secretKey" type="password" maxlength="200" autocomplete="new-password"${game.shop ? ` placeholder="сохранён, впишите новый для замены"` : " required"}></div>
<button class="button button-primary" type="submit" style="min-height:52px">сохранить</button>
</form>${remove}
</section>`;
}

export function gamePage({ game, error = "", draft = {}, cabinetAdminUrl = "", webhookUrl = "" }) {
  const path = `/admin/games/${encodeURIComponent(game.id)}`;
  const products = [...game.products.values()];
  const rows = products.length
    ? products.map((product) => {
      const form = `p-${escapeHtml(product.id)}`;
      return `<tr>
<td class="mono">${escapeHtml(product.id)}<input form="${form}" type="hidden" name="id" value="${escapeHtml(product.id)}"></td>
<td class="is-form is-wide"><input class="input input-small" form="${form}" name="title" required maxlength="100" aria-label="название" value="${escapeHtml(product.title)}"></td>
<td class="is-form is-price"><input class="input input-small" form="${form}" name="price" required inputmode="decimal" aria-label="цена" value="${escapeHtml(formatAmount(product.amountMinor).replace(/\.00$/, ""))}"></td>
<td class="is-form is-type"><select class="input input-small" form="${form}" name="type" aria-label="тип"><option value="consumable"${product.consumable ? " selected" : ""}>расходуемый</option><option value="forever"${product.consumable ? "" : " selected"}>навсегда</option></select></td>
<td class="is-form is-actions"><form id="${form}" method="post" action="${path}/products"><button class="button button-small" type="submit">сохранить</button></form> <form method="post" action="${path}/products/${encodeURIComponent(product.id)}/delete" onsubmit="return confirm('удалить товар?')"><button class="button button-small button-danger" type="submit">удалить</button></form></td>
</tr>`;
    }).join("\n")
    : `<tr><td colspan="5" class="is-empty">товаров пока нет.</td></tr>`;
  return shell({
    tab: game.title,
    active: "games",
    cabinetAdminUrl,
    crumbs: [{ label: "elora pay" }, { label: "игры", href: "/admin" }, { label: game.title }],
    title: game.title,
    body: `<p class="page-lead">Game ID: <span class="mono" style="color:var(--color-text)">${escapeHtml(game.id)}</span></p>
${errorBlock(error)}
<section class="page-block" style="max-width:none">
<h2 class="block-title">товары</h2>
<p class="block-lead">ID товара должен совпадать с идентификатором товара в окне Elora SDK. цены в рублях.</p>
<div class="panel"><div class="table-scroll"><table class="data-table">
<tr><th>ID товара</th><th>название</th><th>цена, ₽</th><th>тип</th><th></th></tr>
${rows}
</table></div></div>
</section>
<section class="page-block">
<h2 class="block-title">новый товар</h2>
<form method="post" action="${path}/products" class="form-row">
<input type="hidden" name="mode" value="new">
<div class="field"><label for="new-id">ID товара, латиницей</label><input class="input" id="new-id" name="id" required maxlength="64" pattern="[A-Za-z0-9_.\\-]+" placeholder="coins_100" value="${escapeHtml(draft.id ?? "")}"></div>
<div class="field"><label for="new-title">название</label><input class="input" id="new-title" name="title" required maxlength="100" placeholder="100 монет" value="${escapeHtml(draft.title ?? "")}"></div>
<div class="field is-short"><label for="new-price">цена, ₽</label><input class="input" id="new-price" name="price" required inputmode="decimal" placeholder="99" value="${escapeHtml(draft.price ?? "")}"></div>
<div class="field is-medium"><label for="new-type">тип</label><select class="input" id="new-type" name="type"><option value="consumable">расходуемый</option><option value="forever"${draft.type === "forever" ? " selected" : ""}>навсегда</option></select></div>
<button class="button button-primary" type="submit" style="min-height:52px">добавить</button>
</form>
</section>
${shopBlock({ game, path, draft, webhookUrl })}
<section class="page-block">
<h2 class="block-title">игра</h2>
<form method="post" action="${path}" class="form-row">
<div class="field"><label for="game-title">название</label><input class="input" id="game-title" name="title" required maxlength="100" value="${escapeHtml(game.title)}"></div>
<button class="button" type="submit" style="min-height:52px">переименовать</button>
</form>
<form method="post" action="${path}/delete" onsubmit="return confirm('удалить игру и все её товары?')"><button class="button button-small button-danger" type="submit" style="padding-inline:0">удалить игру</button></form>
</section>`
  });
}

export function ordersPage({ orders, titles, cabinetAdminUrl = "" }) {
  const rows = orders.length
    ? orders.map((order) => `<tr><td>${escapeHtml(formatTime(order.createdAt))}</td><td>${escapeHtml(titles.get(order.gameId) ?? order.gameId)}</td><td>${escapeHtml(order.title)}</td><td class="right">${escapeHtml(priceLabel(order.amountMinor))}</td><td><span class="status s-${escapeHtml(order.status)}">${escapeHtml(STATUSES[order.status] ?? order.status)}</span></td></tr>`).join("\n")
    : `<tr><td colspan="5" class="is-empty">платежей пока нет.</td></tr>`;
  return shell({
    tab: "платежи",
    active: "orders",
    cabinetAdminUrl,
    crumbs: [{ label: "elora pay" }, { label: "платежи" }],
    title: "платежи",
    body: `<p class="page-lead">последние 200 заказов, время московское.</p>
<section class="panel"><div class="table-scroll"><table class="data-table">
<tr><th>когда</th><th>игра</th><th>товар</th><th class="right">сумма</th><th>статус</th></tr>
${rows}
</table></div></section>`
  });
}

function formatTime(value) {
  return new Date(value).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
