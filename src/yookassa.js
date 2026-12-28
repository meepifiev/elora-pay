export class YooKassa {
  constructor(apiUrl, request = fetch) {
    this.apiUrl = apiUrl;
    this.request = request;
  }

  async createPayment(shop, { orderId, amountMinor, currency, description, returnUrl, metadata, receipt }) {
    const body = {
      amount: { value: formatAmount(amountMinor), currency },
      capture: true,
      confirmation: { type: "redirect", return_url: returnUrl },
      description: description.slice(0, 128),
      metadata
    };

    if (receipt) {
      body.receipt = receipt;
    }

    return this.call(shop, "POST", "/payments", orderId, body);
  }

  async getPayment(shop, paymentId) {
    return this.call(shop, "GET", `/payments/${encodeURIComponent(paymentId)}`);
  }

  async accepts(shop) {
    try {
      await this.call(shop, "GET", "/me");
      return true;
    } catch (error) {
      return !(error instanceof YooKassaError && error.status === 401);
    }
  }

  async call(shop, method, path, idempotenceKey, body) {
    const headers = { Authorization: "Basic " + Buffer.from(`${shop.shopId}:${shop.secretKey}`).toString("base64") };

    if (idempotenceKey) {
      headers["Idempotence-Key"] = idempotenceKey;
    }

    if (body) {
      headers["Content-Type"] = "application/json";
    }

    const response = await this.request(this.apiUrl + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000)
    });
    const text = await response.text();

    if (!response.ok) {
      throw new YooKassaError(response.status, text.slice(0, 500));
    }

    return JSON.parse(text);
  }
}

export class YooKassaError extends Error {
  constructor(status, body) {
    super(`YooKassa answered ${status}: ${body}`);
    this.status = status;
  }
}

export function buildReceipt(settings, { email, title, amountMinor, currency }) {
  const receipt = {
    customer: { email },
    items: [
      {
        description: title.slice(0, 128),
        quantity: 1,
        amount: { value: formatAmount(amountMinor), currency },
        vat_code: settings.vatCode,
        payment_mode: settings.paymentMode,
        payment_subject: settings.paymentSubject
      }
    ]
  };

  if (settings.taxSystemCode) {
    receipt.tax_system_code = settings.taxSystemCode;
  }

  return receipt;
}

export function formatAmount(amountMinor) {
  return (amountMinor / 100).toFixed(2);
}
