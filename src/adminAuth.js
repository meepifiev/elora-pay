import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const SESSION_DAYS = 30;
const SETUP_MINUTES = 60;
const ATTEMPTS = 5;
const ATTEMPTS_WINDOW = 10 * 60 * 1000;
const SHORTEST_PASSWORD = 8;
const LONGEST_SSO_LIFE = 5 * 60 * 1000;

export const COOKIE = "elora_pay_admin";

export class AdminAuth {
  constructor(store, now = () => Date.now(), ssoSecret = "") {
    this.store = store;
    this.now = now;
    this.ssoSecret = ssoSecret;
    this.failures = new Map();
    this.usedLinks = new Map();
  }

  acceptSso(token) {
    const [expires, nonce, signature] = String(token ?? "").split(".");
    const time = this.now();

    for (const [used, until] of this.usedLinks) {
      if (until <= time) {
        this.usedLinks.delete(used);
      }
    }

    if (!this.ssoSecret || !/^\d+$/.test(expires ?? "") || !/^[a-f0-9]{16,64}$/.test(nonce ?? "") || !signature) {
      return false;
    }

    const until = Number(expires);

    if (time >= until || until - time > LONGEST_SSO_LIFE || this.usedLinks.has(nonce)) {
      return false;
    }

    if (!same(signature, createHmac("sha256", this.ssoSecret).update(`${expires}.${nonce}`).digest("hex"))) {
      return false;
    }

    this.usedLinks.set(nonce, until);
    return true;
  }

  async hasPassword() {
    return (await this.store.getSetting("admin_password")) !== null;
  }

  async createSetupToken() {
    const token = randomBytes(32).toString("hex");
    await this.store.setSetting("admin_setup", JSON.stringify({ hash: sha256(token), expires: this.now() + SETUP_MINUTES * 60 * 1000 }));
    return token;
  }

  async isSetupToken(token) {
    const stored = await this.store.getSetting("admin_setup");

    if (!stored || typeof token !== "string" || !token) {
      return false;
    }

    const { hash, expires } = JSON.parse(stored);
    return this.now() < expires && same(hash, sha256(token));
  }

  async setPassword(token, password) {
    if (!(await this.isSetupToken(token))) {
      return "ссылка устарела. попросите новую.";
    }

    if (typeof password !== "string" || password.length < SHORTEST_PASSWORD) {
      return `пароль: не короче ${SHORTEST_PASSWORD} символов`;
    }

    const salt = randomBytes(16).toString("hex");
    await this.store.setSetting("admin_password", `${salt}:${scryptSync(password, salt, 64).toString("hex")}`);
    await this.store.setSetting("admin_setup", null);
    return null;
  }

  async login(password, address) {
    if (this.isBlocked(address)) {
      return "blocked";
    }

    const stored = await this.store.getSetting("admin_password");

    if (stored && typeof password === "string") {
      const [salt, hash] = stored.split(":");

      if (same(hash, scryptSync(password, salt, 64).toString("hex"))) {
        this.failures.delete(address);
        return "ok";
      }
    }

    const recent = (this.failures.get(address) ?? []).filter((time) => this.now() - time < ATTEMPTS_WINDOW);
    recent.push(this.now());
    this.failures.set(address, recent);
    return "wrong";
  }

  isBlocked(address) {
    return (this.failures.get(address) ?? []).filter((time) => this.now() - time < ATTEMPTS_WINDOW).length >= ATTEMPTS;
  }

  async openSession() {
    const expires = String(this.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
    return { value: `${expires}.${await this.sign(expires)}`, maxAge: SESSION_DAYS * 24 * 60 * 60 };
  }

  async isSession(value) {
    const [expires, signature] = String(value ?? "").split(".");

    if (!expires || !signature || !/^\d+$/.test(expires) || this.now() >= Number(expires)) {
      return false;
    }

    return same(signature, await this.sign(expires));
  }

  async sign(text) {
    let secret = await this.store.getSetting("admin_secret");

    if (!secret) {
      secret = randomBytes(32).toString("hex");
      await this.store.setSetting("admin_secret", secret);
    }

    return createHmac("sha256", secret).update(text).digest("hex");
  }
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function same(left, right) {
  const first = Buffer.from(String(left));
  const second = Buffer.from(String(right));
  return first.length === second.length && first.length > 0 && timingSafeEqual(first, second);
}
