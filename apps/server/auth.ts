import { digest, Fault, secret } from "@twiggy/commerce";
import type { RequestHandler } from "express";
import type { z } from "zod";
import { db } from "@twiggy/database";
import { paise, type profile } from "@twiggy/contracts";

export async function issue({ budget, ...data }: z.infer<typeof profile>) {
  const token = secret();
  await db.evalUser.create({
    data: {
      ...data,
      budgetPaise: paise(budget),
      tokens: {
        create: {
          digest: digest(token),
          expiresAt: new Date(Date.now() + 3600000),
        },
      },
    },
  });
  return { token };
}
export function revoke(token: string) {
  return db.accessToken.updateMany({
    where: { digest: digest(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
export async function authenticate(header?: string) {
  const token = /^Bearer ([\w-]{43})$/i.exec(header ?? "")?.[1];
  if (!token) return null;
  const record = await db.accessToken.findUnique({
    where: { digest: digest(token) },
    include: { owner: { include: { account: { select: { ownerId: true } } } } },
  });
  return record && !record.revokedAt && record.expiresAt > new Date()
    ? record.owner
    : null;
}
import { parseCookie } from "cookie";
import type { Request, Response } from "express";

const secure = process.env.NODE_ENV === "production";
const cookieName = secure ? "__Host-twiggy" : "twiggy";
const options = {
  httpOnly: true,
  secure,
  sameSite: "strict" as const,
  path: "/",
};
const sid = (req: Request) => parseCookie(req.headers.cookie ?? "")[cookieName];
export async function logout(req: Request, res: Response, clear = true) {
  const raw = sid(req);
  if (raw)
    await db.session.updateMany({
      where: { digest: digest(raw), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  if (clear) res.clearCookie(cookieName, options);
}
export async function rotate(req: Request, res: Response, ownerId: string) {
  await logout(req, res, false);
  const raw = secret(),
    maxAge = 86400000;
  await db.session.create({
    data: {
      ownerId,
      digest: digest(raw),
      expiresAt: new Date(Date.now() + maxAge),
    },
  });
  res.cookie(cookieName, raw, { ...options, maxAge });
}
export async function resolve(req: Request) {
  if (req.headers.authorization !== undefined)
    return { owner: await authenticate(req.headers.authorization), csrf: null };
  const raw = sid(req);
  if (!raw) return { owner: null, csrf: null };
  const row = await db.session.findUnique({
    where: { digest: digest(raw) },
    include: { owner: { include: { account: { select: { ownerId: true } } } } },
  });
  if (!row || row.revokedAt || row.expiresAt <= new Date())
    return { owner: null, csrf: null };
  return { owner: row.owner, csrf: digest("csrf:" + raw) };
}
export const requireToken: RequestHandler = async (req, res, next) => {
  const { owner, csrf } = await resolve(req);
  if (!owner) {
    res.set("WWW-Authenticate", "Bearer");
    throw new Fault("UNAUTHORIZED", {}, 401);
  }
  if (
    csrf &&
    !["GET", "HEAD"].includes(req.method) &&
    req.get("X-CSRF-Token") !== csrf
  )
    throw new Fault("CSRF_INVALID", {}, 403);
  res.locals.owner = owner;
  res.locals.csrf = csrf;
  next();
};

// Per-turn credentials never enter browser sessions or model context.
export async function issueInternal(ownerId: string) {
  const token = secret();
  const hash = digest(token);
  await db.accessToken.create({
    data: { digest: hash, ownerId, expiresAt: new Date(Date.now() + 90000) },
  });
  return {
    token,
    dispose: () => db.accessToken.deleteMany({ where: { digest: hash } }),
  };
}
