// The administrator's tasks: users and organisations. Backups are in routes.ts. Everything here is for the admin role only.
import express, { Router, type Request, type Response } from 'express';
import type { Role } from '../../shared/types.ts';
import { userOf } from './auth.ts';
import { brandColour, linkColour, MAX_LOGO_BYTES, organisationName, type OrganisationStore } from './organisations.ts';
import type { Backups } from './snapshot.ts';
import type { Stores } from './stores.ts';
import { generatePassword, hashPassword, passwordProblem, PERMISSIONS, ROLES, validUsername, type Assignment, type UserStore } from './users.ts';
import { HttpError, id as idOf, text } from './validate.ts';

type Body = Record<string, unknown>;
const body = (req: Request): Body => (req.body && typeof req.body === 'object' ? (req.body as Body) : {});
const bad = (message: string) => new HttpError(400, message);

function roleFrom(value: unknown): Role {
  if (typeof value !== 'string' || !(ROLES as readonly string[]).includes(value)) throw bad('The role must be superuser, admin or user');
  return value as Role;
}

function assignmentsFrom(value: unknown): Assignment[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 200) throw bad('The organisations must be a list');
  return value.map((raw) => {
    const a = raw && typeof raw === 'object' ? (raw as Body) : {};
    if (typeof a.slug !== 'string' || a.slug === '') throw bad('Each organisation needs a name');
    if (typeof a.permission !== 'string' || !(PERMISSIONS as readonly string[]).includes(a.permission)) throw bad('The permission must be view or full');
    return { slug: a.slug, permission: a.permission as Assignment['permission'] };
  });
}

export function adminRoutes(users: UserStore, orgs: OrganisationStore, stores: Stores, backups: Backups): Router {
  const router = Router();

  const summary = (userId: number) => users.list().find((u) => u.id === userId)!;
  const notYou = (req: Request, res: Response, message: string) => {
    if (idOf(req.params.id) === userOf(res).id) throw new HttpError(409, message);
  };

  // --- Users ---------------------------------------------------------------------------------------------------------
  router.get('/users', (_req, res) => {
    res.json(users.list());
  });

  // A password is given to the person once, here, and they must choose their own at first sign-in.
  router.post('/users', async (req, res) => {
    const b = body(req);
    const username = validUsername(b.username);
    const role = roleFrom(b.role);
    const password = b.password === undefined || b.password === '' ? generatePassword() : b.password;
    const problem = passwordProblem(password, username);
    if (problem) throw bad(problem);
    const created = users.create({
      username,
      displayName: text(b.displayName, 'name', 100) || username,
      role,
      passwordHash: await hashPassword(password as string),
      mustChangePassword: true,
      assignments: assignmentsFrom(b.organisations),
    });
    res.status(201).json({ user: summary(created.id), temporaryPassword: password });
  });

  router.put('/users/:id', (req, res) => {
    const b = body(req);
    const userId = idOf(req.params.id);
    const role = roleFrom(b.role);
    if (userId === userOf(res).id && role !== userOf(res).role) throw new HttpError(409, 'You cannot change your own role');
    users.update(userId, {
      username: validUsername(b.username),
      displayName: text(b.displayName, 'name', 100) || validUsername(b.username),
      role,
      assignments: assignmentsFrom(b.organisations),
    });
    res.json(summary(userId));
  });

  router.post('/users/:id/disable', (req, res) => {
    notYou(req, res, 'You cannot disable your own account');
    users.setActive(idOf(req.params.id), false);
    res.json(summary(idOf(req.params.id)));
  });

  router.post('/users/:id/enable', (req, res) => {
    users.setActive(idOf(req.params.id), true);
    res.json(summary(idOf(req.params.id)));
  });

  router.post('/users/:id/reset-password', async (req, res) => {
    notYou(req, res, 'Use Change password for your own account');
    const userId = idOf(req.params.id);
    const user = users.find(userId);
    if (!user) throw new HttpError(404, 'User not found');
    const given = body(req).password;
    const password = given === undefined || given === '' ? generatePassword() : given;
    const problem = passwordProblem(password, user.username);
    if (problem) throw bad(problem);
    users.setPassword(userId, await hashPassword(password as string), true);
    res.json({ user: summary(userId), temporaryPassword: password });
  });

  router.delete('/users/:id', (req, res) => {
    notYou(req, res, 'You cannot delete your own account');
    users.delete(idOf(req.params.id));
    res.status(204).end();
  });

  // --- Organisations ---------------------------------------------------------------------------------------------------
  router.get('/organisations', (_req, res) => {
    res.json(stores.organisations);
  });

  const organisationFields = (b: Body) => ({ name: organisationName(b.name), color: brandColour(b.color), linkColor: linkColour(b.linkColor) });

  router.post('/organisations', (req, res) => {
    const created = orgs.create(organisationFields(body(req)));
    stores.refresh();
    res.status(201).json(created);
  });

  router.put('/organisations/:id', (req, res) => {
    const updated = orgs.update(idOf(req.params.id), organisationFields(body(req)));
    stores.refresh();
    res.json(updated);
  });

  // Deleting removes the company's weeks, costs, riders, prices, recurring costs and actuals, and everyone's access to it.
  // The administrator must type its name, and a copy of everything is saved first so the deletion can be undone by restoring it.
  router.delete('/organisations/:id', (req, res) => {
    const found = stores.organisations.find((o) => o.id === idOf(req.params.id));
    if (!found) throw new HttpError(404, 'Organisation not found');
    if (typeof body(req).confirmName !== 'string' || (body(req).confirmName as string).trim() !== found.name) {
      throw bad(`Type the name of the organisation (${found.name}) to confirm`);
    }
    if (stores.organisations.length <= 1) throw new HttpError(409, 'There must always be at least one organisation');
    const safetyCopy = backups.saveCopy(`before-delete-${found.slug}`);
    orgs.delete(found.id);
    stores.refresh();
    res.json({ safetyCopy });
  });

  router.put('/organisations/:id/logo', express.raw({ type: () => true, limit: MAX_LOGO_BYTES + 1024 }), (req, res) => {
    const updated = orgs.setLogo(idOf(req.params.id), req.body);
    stores.refresh();
    res.json(updated);
  });

  router.delete('/organisations/:id/logo', (req, res) => {
    const updated = orgs.removeLogo(idOf(req.params.id));
    stores.refresh();
    res.json(updated);
  });

  return router;
}
