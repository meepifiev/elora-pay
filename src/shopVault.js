import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";

export class ShopVault {
  constructor(secret) {
    this.key = secret ? Buffer.from(hkdfSync("sha256", secret, "", "elora-pay shop keys", 32)) : null;
  }

  get ready() {
    return this.key !== null;
  }

  seal(text) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const sealed = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
    return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), sealed.toString("base64url")].join(".");
  }

  open(sealed) {
    const [version, iv, tag, body] = String(sealed ?? "").split(".");

    if (this.key === null || version !== VERSION || !iv || !tag || !body) {
      return null;
    }

    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
