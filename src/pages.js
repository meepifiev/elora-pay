const TEXTS = {
  paid: ["Оплата прошла", "Вернитесь в игру, покупка уже ждёт вас."],
  delivered: ["Оплата прошла", "Вернитесь в игру, покупка уже выдана."],
  pending: ["Платёж обрабатывается", "Вернитесь в игру. Покупка появится, как только банк подтвердит оплату."],
  canceled: ["Оплата не прошла", "Деньги не списаны. Вернитесь в игру и попробуйте ещё раз."],
  unknown: ["Заказ не найден", "Вернитесь в игру и попробуйте ещё раз."]
};

export function returnPage(status) {
  const [title, text] = TEXTS[status] ?? TEXTS.unknown;
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>
html,body{height:100%;margin:0}
body{display:flex;align-items:center;justify-content:center;background:#16181c;color:#f2f3f5;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:360px;padding:32px;text-align:center}
h1{margin:0 0 12px;font-size:26px;font-weight:600}
p{margin:0;color:#a3a8b3}
</style>
</head>
<body><main><h1>${title}</h1><p>${text}</p></main></body>
</html>
`;
}
