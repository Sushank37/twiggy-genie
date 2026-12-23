import { Router, type RequestHandler } from "express";
import { hash, verify } from "@node-rs/argon2";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { db } from "@twiggy/database";
import { register, login, paise, address, settings } from "@twiggy/contracts";
import { Fault, identity, profileEdit, secret, digest } from "@twiggy/commerce";
import { logout, requireToken, rotate } from "./auth";
export const accounts = Router();
const gate = rateLimit({
  windowMs: 60000,
  limit: 25,
  legacyHeaders: false,
  standardHeaders: "draft-7",
  message: { error: { code: "RATE_LIMITED" } },
});
const passwordOptions = {
  algorithm: 2,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
};
const dummy = hash(secret(), passwordOptions);
// Limit simultaneous 64 MiB Argon2 jobs on the free instance.
let active = 0;
async function passwordJob<T>(fn: () => Promise<T>) {
  if (process.env.NODE_ENV === "production" && active >= 2)
    throw new Fault("RATE_LIMITED", {}, 429);
  active++;
  try {
    return await fn();
  } finally {
    active--;
  }
}
const origin: RequestHandler = (req, res, next) => {
  if (!req.is("application/json") || req.get("Sec-Fetch-Site") === "cross-site")
    throw new Fault("INVALID_ORIGIN", {}, 403);
  next();
};
accounts.post("/auth/register", gate, origin, async (req, res) => {
  const {
    email,
    password,
    fullName,
    address: a,
    diet,
    allergens,
    budget,
  } = register.parse(req.body);
  const passwordHash = await passwordJob(() => hash(password, passwordOptions));
  const user = await db.evalUser.create({
    data: {
      diet,
      allergens,
      budgetPaise: paise(budget),
      city: a.city,
      lat: a.lat,
      lng: a.lng,
      account: { create: { email, passwordHash, fullName, cuisines: [] } },
      addresses: { create: { ...a, selected: true } },
    },
  });
  await rotate(req, res, user.id);
  res.status(201).json({ ok: true });
});
accounts.post("/auth/login", gate, origin, async (req, res) => {
  const { email, password } = login.parse(req.body);
  const account = await db.account.findUnique({ where: { email } });
  const valid = await passwordJob(async () =>
    verify(account?.passwordHash ?? (await dummy), password),
  );
  if (!account || !valid) throw new Fault("INVALID_CREDENTIALS", {}, 401);
  await rotate(req, res, account.ownerId);
  res.json({ ok: true });
});
const session: RequestHandler = (_, res, next) => {
  if (!res.locals.csrf) throw new Fault("SESSION_REQUIRED", {}, 403);
  next();
};
accounts.post("/auth/logout", requireToken, session, async (req, res) => {
  await logout(req, res);
  res.json({ ok: true });
});
accounts.get(["/auth/me", "/profile"], requireToken, async (_, res) => {
  res.json({ ...(await identity(res.locals.owner.id)), csrf: res.locals.csrf });
});
accounts.patch("/profile", requireToken, async (req, res) => {
  res.json(
    await profileEdit(res.locals.owner.id, {
      settings: settings.parse(req.body),
    }),
  );
});
accounts.post("/addresses", requireToken, async (req, res) => {
  res.json(
    await profileEdit(res.locals.owner.id, { add: address.parse(req.body) }),
  );
});
accounts.put("/addresses/:id", requireToken, async (req, res) => {
  res.json(
    await profileEdit(res.locals.owner.id, {
      replace: z.uuid().parse(req.params.id),
      add: address.parse(req.body),
    }),
  );
});
accounts.post("/addresses/:id/select", requireToken, async (req, res) => {
  res.json(
    await profileEdit(res.locals.owner.id, {
      select: z.uuid().parse(req.params.id),
    }),
  );
});
accounts.delete("/addresses/:id", requireToken, async (req, res) => {
  res.json(
    await profileEdit(res.locals.owner.id, {
      remove: z.uuid().parse(req.params.id),
    }),
  );
});
accounts.get("/tokens", requireToken, session, async (_, res) => {
  res.json(
    await db.accessToken.findMany({
      where: {
        ownerId: res.locals.owner.id,
        personal: true,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, createdAt: true, expiresAt: true },
    }),
  );
});
accounts.post("/tokens", requireToken, session, gate, async (req, res) => {
  z.strictObject({}).parse(req.body ?? {});
  const token = secret();
  const record = await db.accessToken.create({
    data: {
      digest: digest(token),
      ownerId: res.locals.owner.id,
      personal: true,
      expiresAt: new Date(Date.now() + 30 * 86400000),
    },
    select: { id: true, expiresAt: true },
  });
  res.json({ ...record, token });
});
accounts.delete("/tokens/:id", requireToken, session, async (req, res) => {
  const result = await db.accessToken.updateMany({
    where: {
      id: z.uuid().parse(req.params.id),
      ownerId: res.locals.owner.id,
      personal: true,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
  if (!result.count) throw new Fault("NOT_FOUND", {}, 404);
  res.json({ ok: true });
});
accounts.post("/auth/logout-all", requireToken, session, async (req, res) => {
  z.strictObject({}).parse(req.body ?? {});
  await db.session.updateMany({
    where: { ownerId: res.locals.owner.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await logout(req, res);
  res.json({ ok: true });
});
accounts.patch("/auth/email", requireToken, session, gate, async (req, res) => {
  const { email, password } = login.parse(req.body);
  const ownerId = res.locals.owner.id;
  const record = await db.account.findUniqueOrThrow({ where: { ownerId } });
  if (!(await verify(record.passwordHash, password)))
    throw new Fault("INVALID_CREDENTIALS", {}, 401);
  await db.$transaction([
    db.account.update({ where: { ownerId }, data: { email } }),
    db.session.updateMany({
      where: { ownerId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
  await rotate(req, res, ownerId);
  res.json({ ok: true });
});
