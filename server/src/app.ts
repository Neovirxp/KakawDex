import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import { z, ZodError } from "zod";
import type { Config } from "./config.js";
import type { DB } from "./db.js";
import { today } from "./db.js";
import {
  HttpError,
  accountInput,
  accountPatch,
  categoryInput,
  categoryPatch,
  createAccount,
  createCategory,
  createTransaction,
  deleteAccount,
  deleteTransaction,
  getTransaction,
  listAccounts,
  listCategories,
  listPayees,
  listTransactions,
  mergeCategory,
  mergeInput,
  setTransactionStatus,
  TRANSACTION_SORTS,
  transactionInput,
  updateAccount,
  updateCategory,
  updateTransaction,
} from "./ledger.js";
import { backupNow, listBackups } from "./backup.js";
import { budgetInput, budgetLine, budgetMonth, budgetTrend, deleteBudget, listBudgets, monthParam, setBudget } from "./budget.js";
import { createSchedule, deleteSchedule, enterInput, enterSchedule, getSchedule, listSchedules, scheduleInput, skipSchedule, updateSchedule } from "./schedules.js";
import { bulkStatusInput, finishInput, finishReconcile, reconcileQuery, reconcileState, setStatuses } from "./reconcile.js";
import { matchStatement, parseStatement, pdfRows } from "./statement.js";
import { categorizeInput, categorizeMany, countUncategorized, listUncategorized } from "./categorize.js";
import {
  createSavedReport,
  customReportDefinition,
  deleteSavedReport,
  getSavedReport,
  listSavedReports,
  runCustomReport,
  savedReportInput,
  updateSavedReport,
} from "./custom-reports.js";
import { accountBalances, byPayee, cashflow, defaultRange, netWorth, spendingByCategory } from "./reports.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const idParam = z.object({ id: z.coerce.number().int().positive() });
const rangeQuery = z.object({ from: isoDate.optional(), to: isoDate.optional(), months: z.coerce.number().int().min(1).max(600).optional() });

function range(q: z.infer<typeof rangeQuery>) {
  const d = defaultRange(q.months ?? 12, q.to ?? today());
  return { from: q.from ?? d.from, to: q.to ?? d.to };
}

/** Constant-time bearer token check. */
function tokenMatches(header: string | undefined, token: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** The file under root that a URL path names, if it exists (never outside root). */
function webFile(root: string, urlPath: string): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const file = path.resolve(root, `.${rel}`);
  if (!file.startsWith(root + path.sep)) return null;
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

export function buildApp(db: DB, config: Pick<Config, "token" | "corsOrigins"> & Partial<Pick<Config, "backup" | "webDir">>, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ? { redact: ["req.headers.authorization"] } : false,
    bodyLimit: 1024 * 1024,
  });

  app.addContentTypeParser("application/pdf", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

  if (config.corsOrigins.length) {
    // @fastify/cors only allows GET/HEAD/POST by default; the app also edits, deletes and patches.
    app.register(cors, {
      origin: config.corsOrigins,
      methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type"],
    });
  }

  // The web app (desktop version) is served from the same origin, so it needs no CORS. Its files are
  // public (the data still needs the token). A browser navigating to an app route such as /accounts
  // gets index.html; the same path called by the app with its token reaches the API.
  // Files are looked up per request, so rebuilding the app (npm run build:web) needs no restart.
  const webDir = config.webDir ? path.resolve(config.webDir) : null;
  if (webDir && fs.existsSync(webDir)) app.register(fastifyStatic, { root: webDir, index: false });
  const isPage = (req: { method: string; headers: Record<string, unknown> }) =>
    (req.method === "GET" || req.method === "HEAD") && !req.headers.authorization && String(req.headers.accept ?? "").includes("text/html");

  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS" || req.url === "/health") return;
    if (webDir && fs.existsSync(path.join(webDir, "index.html"))) {
      const urlPath = req.url.split("?")[0];
      if ((req.method === "GET" || req.method === "HEAD") && urlPath !== "/" && webFile(webDir, urlPath)) return;
      if (isPage(req)) return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-cache").send(fs.createReadStream(path.join(webDir, "index.html")));
    }
    if (!tokenMatches(req.headers.authorization, config.token)) {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: "invalid request", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
    const status = (err as any).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: (err as Error).message });
    app.log.error(err);
    return reply.code(500).send({ error: "internal error" });
  });

  app.get("/health", async () => ({ ok: true, name: "kakawdex", version: "0.1.0" }));

  // --- accounts ---------------------------------------------------------------
  app.get("/accounts", async (req) => {
    const q = z.object({ as_of: isoDate.optional() }).parse(req.query);
    const accounts = listAccounts(db, q.as_of);
    return { as_of: q.as_of ?? today(), accounts };
  });
  app.post("/accounts", async (req, reply) => reply.code(201).send(createAccount(db, accountInput.parse(req.body))));
  app.patch("/accounts/:id", async (req) => updateAccount(db, idParam.parse(req.params).id, accountPatch.parse(req.body)));
  app.delete("/accounts/:id", async (req, reply) => {
    deleteAccount(db, idParam.parse(req.params).id);
    return reply.code(204).send();
  });

  // --- categories & payees -----------------------------------------------------
  app.get("/accounts/:id/reconcile", async (req) =>
    reconcileState(db, idParam.parse(req.params).id, reconcileQuery.parse(req.query).through),
  );
  app.post("/accounts/:id/reconcile", async (req) => finishReconcile(db, idParam.parse(req.params).id, finishInput.parse(req.body)));
  // Reads a statement PDF and pairs its lines with the account's transactions. Changes nothing; the PDF isn't kept.
  app.post("/accounts/:id/statement", { bodyLimit: 20 * 1024 * 1024 }, async (req) => {
    const id = idParam.parse(req.params).id;
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, "send the PDF as the request body (Content-Type: application/pdf)");
    return matchStatement(db, id, parseStatement(await pdfRows(new Uint8Array(req.body))));
  });
  app.post("/accounts/:id/status", async (req) => setStatuses(db, idParam.parse(req.params).id, bulkStatusInput.parse(req.body)));
  app.get("/categories", async () => ({ categories: listCategories(db) }));
  app.post("/categories", async (req, reply) => reply.code(201).send(createCategory(db, categoryInput.parse(req.body))));
  app.patch("/categories/:id", async (req) => updateCategory(db, idParam.parse(req.params).id, categoryPatch.parse(req.body)));
  app.post("/categories/:id/merge", async (req) => mergeCategory(db, idParam.parse(req.params).id, mergeInput.parse(req.body).into_id));
  app.get("/budget", async (req) => {
    const q = z.object({ month: monthParam.optional() }).parse(req.query);
    return budgetMonth(db, q.month ?? today().slice(0, 7));
  });
  app.get("/budget/trend", async (req) => {
    const q = z.object({ month: monthParam.optional() }).parse(req.query);
    return budgetTrend(db, q.month ?? today().slice(0, 7));
  });
  app.get("/budget/:id", async (req) => {
    const q = z.object({ month: monthParam.optional() }).parse(req.query);
    return budgetLine(db, idParam.parse(req.params).id, q.month ?? today().slice(0, 7));
  });
  app.get("/budgets", async () => ({ budgets: listBudgets(db) }));
  app.put("/budgets/:id", async (req) => setBudget(db, idParam.parse(req.params).id, budgetInput.parse(req.body).amount));
  app.delete("/budgets/:id", async (req, reply) => {
    deleteBudget(db, idParam.parse(req.params).id);
    return reply.code(204).send();
  });

  app.get("/schedules", async () => ({ schedules: listSchedules(db) }));
  app.get("/schedules/:id", async (req) => getSchedule(db, idParam.parse(req.params).id));
  app.post("/schedules", async (req, reply) => reply.code(201).send(createSchedule(db, scheduleInput.parse(req.body))));
  app.put("/schedules/:id", async (req) => updateSchedule(db, idParam.parse(req.params).id, scheduleInput.parse(req.body)));
  app.delete("/schedules/:id", async (req, reply) => {
    deleteSchedule(db, idParam.parse(req.params).id);
    return reply.code(204).send();
  });
  app.post("/schedules/:id/skip", async (req) => skipSchedule(db, idParam.parse(req.params).id));
  app.post("/schedules/:id/enter", async (req, reply) => {
    const r = enterSchedule(db, idParam.parse(req.params).id, enterInput.parse(req.body ?? {}));
    return reply.code(r.created ? 201 : 200).send(r);
  });

  const backup = config.backup ?? { dir: null, keep: 30, everyHours: 24 };
  app.get("/backup", async () => {
    const files = listBackups(backup.dir);
    // Only the folder's name: the app has no use for the server's full path.
    return { enabled: !!backup.dir, folder: backup.dir ? path.basename(backup.dir) : null, keep: backup.keep, count: files.length, last: files[0] ?? null };
  });
  app.post("/backup", async () => {
    if (!backup.dir) throw new HttpError(409, "backups are not configured on the server (KAKAWDEX_BACKUP_DIR)");
    const r = await backupNow(db, backup);
    return { file: r.file, at: r.at, bytes: r.bytes, transactions: r.transactions };
  });
  app.get("/payees", async (req) => {
    const q = z.object({ q: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(500).optional() }).parse(req.query);
    return { payees: listPayees(db, q.q, q.limit) };
  });

  // --- transactions --------------------------------------------------------------
  app.get("/transactions", async (req) => {
    const q = z
      .object({
        account_id: z.coerce.number().int().positive().optional(),
        category_id: z.coerce.number().int().positive().optional(),
        payee_id: z.coerce.number().int().positive().optional(),
        from: isoDate.optional(),
        to: isoDate.optional(),
        q: z.string().max(200).optional(),
        status: z.enum(["uncleared", "cleared", "reconciled"]).optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
        sort: z.enum(TRANSACTION_SORTS).optional(),
        cursor: z.string().regex(/^(\d{4}-\d{2}-\d{2}_\d+|o\d+)$/).optional(),
      })
      .parse(req.query);
    return listTransactions(db, q);
  });
  app.get("/transactions/uncategorized", async () => listUncategorized(db));
  app.get("/transactions/uncategorized/count", async () => countUncategorized(db));
  app.post("/transactions/categorize", async (req) => categorizeMany(db, categorizeInput.parse(req.body)));
  app.get("/transactions/:id", async (req, reply) => {
    const tx = getTransaction(db, idParam.parse(req.params).id);
    return tx ?? reply.code(404).send({ error: "transaction not found" });
  });
  app.post("/transactions", async (req, reply) => {
    const { created, transaction } = createTransaction(db, transactionInput.parse(req.body));
    return reply.code(created ? 201 : 200).send(transaction);
  });
  app.put("/transactions/:id", async (req) => updateTransaction(db, idParam.parse(req.params).id, transactionInput.parse(req.body)));
  app.patch("/transactions/:id/status", async (req) => {
    const body = z.object({ status: z.enum(["uncleared", "cleared", "reconciled"]) }).parse(req.body);
    return setTransactionStatus(db, idParam.parse(req.params).id, body.status);
  });
  app.delete("/transactions/:id", async (req, reply) => {
    deleteTransaction(db, idParam.parse(req.params).id);
    return reply.code(204).send();
  });

  // --- reports --------------------------------------------------------------------
  app.get("/reports/spending", async (req) => {
    const q = rangeQuery
      .extend({
        type: z.enum(["expense", "income"]).default("expense"),
        level: z.enum(["top", "leaf"]).default("top"),
        account_id: z.coerce.number().int().positive().optional(),
      })
      .parse(req.query);
    return spendingByCategory(db, { ...range(q), type: q.type, level: q.level, account_id: q.account_id });
  });
  app.get("/reports/payees", async (req) => {
    const q = rangeQuery
      .extend({
        type: z.enum(["expense", "income"]).default("expense"),
        account_id: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
      })
      .parse(req.query);
    return byPayee(db, { ...range(q), type: q.type, account_id: q.account_id, limit: q.limit });
  });
  app.get("/reports/cashflow", async (req) => cashflow(db, range(rangeQuery.parse(req.query))));
  app.get("/reports/balances", async (req) => {
    const q = rangeQuery
      .extend({ include_hidden: z.enum(["true", "false"]).optional(), account_id: z.coerce.number().int().positive().optional() })
      .parse(req.query);
    return accountBalances(db, { ...range(q), include_hidden: q.include_hidden === "true", account_id: q.account_id });
  });
  app.get("/reports/net-worth", async (req) => {
    const q = rangeQuery.extend({ include_hidden: z.enum(["true", "false"]).optional() }).parse(req.query);
    return netWorth(db, { ...range(q), include_hidden: q.include_hidden === "true" });
  });

  // A report built in the app, saved or not: the definition travels in the body.
  app.post("/reports/custom", async (req) => runCustomReport(db, customReportDefinition.parse(req.body)));
  app.get("/saved-reports", async () => ({ reports: listSavedReports(db) }));
  app.get("/saved-reports/:id", async (req) => getSavedReport(db, idParam.parse(req.params).id));
  app.post("/saved-reports", async (req, reply) => reply.code(201).send(createSavedReport(db, savedReportInput.parse(req.body))));
  app.put("/saved-reports/:id", async (req) => updateSavedReport(db, idParam.parse(req.params).id, savedReportInput.parse(req.body)));
  app.delete("/saved-reports/:id", async (req, reply) => {
    deleteSavedReport(db, idParam.parse(req.params).id);
    return reply.code(204).send();
  });

  return app;
}
