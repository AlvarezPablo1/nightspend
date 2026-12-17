"use server";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect, RedirectType } from "next/navigation";
import { db } from "@/db";
import * as s from "@/db/schema";
import type { Currency } from "@/db/schema";
import { currentSession, currentUserId, requireSession } from "@/lib/auth";
import { newCaptureToken } from "@/lib/capture";
import { createStarterData } from "@/lib/starter-data";
import { createGuest, destroyGuest, GuestLimitError, guestModeEnabled } from "@/lib/guest";
import { isDollarType, lookupRate, type RateSide } from "@/lib/dollar";
import { addMonths, currentMonth, isDate, isMonth, money, parseMoney, today } from "@/lib/format";
import { claimOwnerData, isUnclaimedOwnerEmail } from "@/lib/owner-claim";
import { hashPassword, normalizeEmail, passwordProblem, verifyAgainstNothing, verifyPassword } from "@/lib/password";
import { clearAttempts, clientIp, isLimited, recordAttempt } from "@/lib/rate-limit";
import {
  GUEST_SESSION_HOURS,
  SESSION_COOKIE,
  SESSION_DAYS,
  signGuestSession,
  signUserSession,
} from "@/lib/session";

export type ActionResult = { error?: string; ok?: boolean; notice?: string } | void;

/** Lo que una acción puede devolver: una ruta a la que ir, o un aviso para mostrar. */
type ActionOutcome = string | { notice: string } | void;

class FormError extends Error {}

/**
 * Envuelve una acción: exige sesión, le pasa el usuario dueño de los datos, traduce
 * errores, refresca la UI y redirige si la acción devuelve una ruta.
 */
function action(fn: (form: FormData, userId: number) => Promise<ActionOutcome>) {
  return async (form: FormData): Promise<ActionResult> => {
    const userId = await currentUserId();
    let outcome: ActionOutcome;
    try {
      outcome = await fn(form, userId);
    } catch (e) {
      if (e instanceof FormError) return { error: e.message };
      throw e;
    }
    revalidatePath("/", "layout");
    // Si la acción borró lo que se estaba viendo, hay que salir de esa página.
    if (typeof outcome === "string") redirect(outcome, RedirectType.replace);
    return { ok: true, notice: outcome?.notice };
  };
}

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const optional = (f: FormData, k: string) => str(f, k) || null;

function required(f: FormData, k: string, label: string) {
  const v = str(f, k);
  if (!v) throw new FormError(`Falta ${label}`);
  return v;
}

function id(f: FormData, k = "id") {
  const n = Number(str(f, k));
  if (!Number.isInteger(n) || n <= 0) throw new FormError("Dato inválido");
  return n;
}

const optionalId = (f: FormData, k: string) => (str(f, k) ? id(f, k) : null);

function amount(f: FormData, k = "amount") {
  const cents = parseMoney(str(f, k));
  if (cents == null || cents <= 0) throw new FormError("Ingresá un monto válido");
  return cents;
}

type OwnedTable =
  | typeof s.categories
  | typeof s.paymentMethods
  | typeof s.expenses
  | typeof s.installmentPlans
  | typeof s.recurringIncomes
  | typeof s.incomes
  | typeof s.recurrings
  | typeof s.recurringPayments
  | typeof s.debts
  | typeof s.debtPayments
  | typeof s.wishProjects
  | typeof s.wishItems
  | typeof s.wishSteps
  | typeof s.capturedExpenses;

/** Condición para tocar una fila por id: además tiene que ser del usuario. */
const mine = (table: OwnedTable, rowId: number, userId: number) =>
  and(eq(table.id, rowId), eq(table.userId, userId));

/**
 * Un id que llega del formulario y apunta a otra tabla (categoría, deuda, proyecto…)
 * tiene que ser del mismo usuario: si no, se rechaza como si no existiera.
 */
async function ownedRef(table: OwnedTable, rowId: number, userId: number, message: string) {
  const [row] = await db.select({ id: table.id }).from(table as typeof s.categories).where(mine(table, rowId, userId));
  if (!row) throw new FormError(message);
  return rowId;
}

async function requiredMethod(f: FormData, userId: number) {
  const methodId = optionalId(f, "paymentMethodId");
  if (!methodId) throw new FormError("Elegí el medio de pago");
  return ownedRef(s.paymentMethods, methodId, userId, "Elegí el medio de pago");
}

const requiredCategory = (f: FormData, userId: number) =>
  ownedRef(s.categories, id(f, "categoryId"), userId, "Elegí la categoría");

const optionalAmount = (f: FormData, k: string) => (str(f, k) ? amount(f, k) : null);

function dateField(f: FormData, k = "date") {
  const v = str(f, k);
  if (!isDate(v)) throw new FormError("Ingresá una fecha válida");
  return v;
}

function currency(f: FormData): Currency {
  return str(f, "currency") === "USD" ? "USD" : "ARS";
}

type SavedRate = { date: string; currency: Currency; rate: string | null };

/**
 * Pasa el monto a pesos. Prioridad: cotización escrita a mano, la ya guardada si la
 * fecha no cambió (editar un gasto viejo no debe alterar su valor), y si no, la del día.
 */
async function convert(
  f: FormData,
  userId: number,
  cents: number,
  cur: Currency,
  date: string,
  side: RateSide,
  saved?: SavedRate,
) {
  if (cur === "ARS") return { rate: null, amountArs: cents };

  let rate: number | null = null;
  if (str(f, "rate")) {
    const typed = parseMoney(str(f, "rate"));
    if (!typed) throw new FormError("La cotización no es válida");
    rate = typed / 100;
  } else if (saved?.rate && saved.currency === "USD" && saved.date === date) {
    rate = Number(saved.rate);
  } else {
    rate = (await lookupRate(userId, date, side))?.rate ?? null;
    if (!rate) throw new FormError("No pude obtener la cotización. Tocá \"Usar otra cotización\" y cargala a mano.");
  }
  return { rate: String(rate), amountArs: Math.round(cents * rate) };
}

// ---------- Sesión ----------

// La contraseña no se recorta: los espacios son parte de ella.
const password = (f: FormData, k = "password") => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};

const TOO_MANY = "Demasiados intentos. Probá de nuevo en un rato.";

/** Solo rutas internas: un link armado no puede mandar a otro sitio después del login. */
function safeReturn(form: FormData) {
  const target = str(form, "volver");
  return /^\/(?![/\\])/.test(target) && !target.startsWith("/login") ? target : "/";
}

export async function login(form: FormData): Promise<ActionResult> {
  const email = normalizeEmail(str(form, "email"));
  const ip = await clientIp();
  if (!email) return { error: "Revisá el email" };
  if ((await isLimited("login-email", email)) || (await isLimited("login-ip", ip))) return { error: TOO_MANY };

  const [user] = await db.select().from(s.users).where(eq(s.users.email, email));
  if (!user) {
    // El dueño de antes de los usuarios entra con su contraseña de siempre y recupera sus datos.
    const claimedId = await claimOwnerData(email, password(form));
    if (claimedId) {
      await setSessionCookie(await signUserSession(claimedId), SESSION_DAYS * 86_400);
      redirect(safeReturn(form));
    }
  }
  const valid = user
    ? await verifyPassword(password(form), user.passwordHash)
    : await verifyAgainstNothing(password(form));
  if (!user || !valid) {
    await recordAttempt("login-email", email);
    await recordAttempt("login-ip", ip);
    // El mismo mensaje en los dos casos, para no revelar qué emails tienen cuenta.
    return { error: "Email o contraseña incorrectos" };
  }
  await clearAttempts("login-email", email);
  await setSessionCookie(await signUserSession(user.id), SESSION_DAYS * 86_400);
  redirect(safeReturn(form));
}

export async function register(form: FormData): Promise<ActionResult> {
  const email = normalizeEmail(str(form, "email"));
  if (!email) return { error: "Revisá el email" };
  const problem = passwordProblem(password(form));
  if (problem) return { error: problem };
  const ip = await clientIp();
  if (await isLimited("register-ip", ip)) return { error: TOO_MANY };
  if (await isUnclaimedOwnerEmail(email)) return { error: "Ya hay una cuenta con ese email. Entrá con tu contraseña." };

  const passwordHash = await hashPassword(password(form));
  const user = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(s.users)
      .values({ email, passwordHash })
      .onConflictDoNothing({ target: s.users.email })
      .returning({ id: s.users.id });
    if (created) await createStarterData(tx, created.id);
    return created;
  });
  if (!user) return { error: "Ya hay una cuenta con ese email. Entrá o recuperá tu contraseña." };
  await recordAttempt("register-ip", ip);
  await setSessionCookie(await signUserSession(user.id), SESSION_DAYS * 86_400);
  redirect("/");
}

async function setSessionCookie(token: string, maxAge: number) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

export async function enterAsGuest(): Promise<ActionResult> {
  if (!guestModeEnabled()) return { error: "El modo invitado no está disponible." };
  let guestId: string;
  try {
    guestId = await createGuest();
  } catch (error) {
    if (error instanceof GuestLimitError) return { error: error.message };
    console.error("No se pudo crear el espacio de invitado", error);
    return { error: "No se pudo preparar el modo invitado. Probá de nuevo." };
  }
  await setSessionCookie(await signGuestSession(guestId), GUEST_SESSION_HOURS * 3_600);
  redirect("/");
}

export async function logout() {
  const session = await currentSession();
  if (session?.role === "guest") await destroyGuest(session.guestId);
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

// ---------- Gastos ----------

async function expenseValues(f: FormData, userId: number, saved?: SavedRate) {
  const cents = amount(f);
  const cur = currency(f);
  const date = dateField(f);
  return {
    date,
    description: required(f, "description", "la descripción"),
    categoryId: await requiredCategory(f, userId),
    paymentMethodId: await requiredMethod(f, userId),
    amount: cents,
    currency: cur,
    note: optional(f, "note"),
    ...(await convert(f, userId, cents, cur, date, "venta", saved)),
  };
}

function installmentCount(f: FormData) {
  const n = Number(str(f, "installments") || "1");
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new FormError("Las cuotas van de 1 a 60");
  return n;
}

function planValues(f: FormData, values: Awaited<ReturnType<typeof expenseValues>>, n: number) {
  const first = str(f, "firstMonth");
  return {
    description: values.description,
    paymentMethodId: values.paymentMethodId,
    totalAmount: values.amount,
    currency: values.currency,
    installments: n,
    firstMonth: isMonth(first) ? first : addMonths(values.date.slice(0, 7), 1),
  };
}

type DbOrTx = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

function otherOwner(f: FormData) {
  if (str(f, "isMine") !== "no") return null;
  return {
    person: required(f, "otherPerson", "quién te tiene que pasar la plata"),
    owed: str(f, "debtAmount") ? amount(f, "debtAmount") : null,
  };
}

function createDebtFor(tx: DbOrTx, userId: number, person: string, concept: string, owed: number, cur: Currency) {
  return tx
    .insert(s.debts)
    .values({ userId, direction: "me_deben", person, concept, amount: owed, currency: cur })
    .returning({ id: s.debts.id });
}

export const saveExpense = action(async (f, userId) => {
  const existing = str(f, "id") ? id(f) : null;

  // Compra para otra persona: no es un gasto propio, solo cuotas por pagar y una deuda a favor.
  const owner = existing ? null : otherOwner(f);
  if (owner) {
    const total = amount(f);
    const cur = currency(f);
    const date = dateField(f);
    const description = required(f, "description", "la descripción");
    const paymentMethodId = await requiredMethod(f, userId);
    const n = installmentCount(f);
    const first = str(f, "firstMonth");
    await db.transaction(async (tx) => {
      const [debt] = await createDebtFor(tx, userId, owner.person, description, owner.owed ?? total, cur);
      await tx.insert(s.installmentPlans).values({
        userId,
        description,
        paymentMethodId,
        totalAmount: total,
        currency: cur,
        installments: n,
        firstMonth: isMonth(first) ? first : addMonths(date.slice(0, 7), 1),
        note: optional(f, "note"),
        otherPerson: owner.person,
        debtId: debt.id,
      });
    });
    return;
  }

  const [saved] = existing ? await db.select().from(s.expenses).where(mine(s.expenses, existing, userId)) : [];
  if (existing && !saved) throw new FormError("No se encontró el gasto");
  const values = await expenseValues(f, userId, saved);
  const n = installmentCount(f);
  await db.transaction(async (tx) => {
    if (existing) {
      await tx
        .update(s.expenses)
        .set({ ...values, installments: n })
        .where(mine(s.expenses, existing, userId));
      if (n > 1) {
        // El gasto ya se comprobó que es del usuario, así que su plan también.
        const plan = planValues(f, values, n);
        await tx
          .insert(s.installmentPlans)
          .values({ ...plan, userId, expenseId: existing })
          .onConflictDoUpdate({ target: s.installmentPlans.expenseId, set: plan });
      } else {
        await tx
          .delete(s.installmentPlans)
          .where(and(eq(s.installmentPlans.expenseId, existing), eq(s.installmentPlans.userId, userId)));
      }
    } else {
      const [created] = await tx
        .insert(s.expenses)
        .values({ ...values, userId, installments: n })
        .returning();
      if (n > 1) {
        await tx.insert(s.installmentPlans).values({ ...planValues(f, values, n), userId, expenseId: created.id });
      }
    }
  });
});

export const deleteExpense = action(async (f, userId) => {
  const [deleted] = await db
    .delete(s.expenses)
    .where(mine(s.expenses, id(f), userId))
    .returning({ date: s.expenses.date });
  // Vuelve a la pantalla de origen, si es una ruta interna y no la del gasto recién borrado.
  const returnTo = str(f, "returnTo");
  if (/^\/(?!\/)/.test(returnTo) && !/^\/gastos\/\d/.test(returnTo)) return returnTo;
  return deleted ? `/gastos?mes=${deleted.date.slice(0, 7)}` : "/gastos";
});

// ---------- Cuotas de compras anteriores a la app ----------

export const savePlan = action(async (f, userId) => {
  const firstMonth = str(f, "firstMonth");
  if (!isMonth(firstMonth)) throw new FormError("Elegí el mes de la primera cuota");
  const owner = otherOwner(f);
  const values = {
    description: required(f, "description", "la descripción"),
    paymentMethodId: await requiredMethod(f, userId),
    totalAmount: optionalAmount(f, "totalAmount"),
    installments: installmentCount(f),
    firstMonth,
    note: optional(f, "note"),
    otherPerson: owner?.person ?? null,
  };
  const owed = owner?.owed ?? values.totalAmount;
  if (owner && owed == null) throw new FormError("Para crear la deuda hace falta el monto");

  const planId = str(f, "id") ? id(f) : null;
  const [saved] = planId
    ? await db.select().from(s.installmentPlans).where(mine(s.installmentPlans, planId, userId))
    : [];
  if (planId && !saved) throw new FormError("No se encontró la compra en cuotas");

  await db.transaction(async (tx) => {
    let debtId = saved?.debtId ?? null;
    if (owner) {
      if (debtId) {
        await tx
          .update(s.debts)
          .set({ person: owner.person, concept: values.description, amount: owed! })
          .where(mine(s.debts, debtId, userId));
      } else if (!saved?.otherPerson) {
        // Pasó a ser de otra persona. Si ya era y borraste la deuda a mano, no se vuelve a crear.
        const [debt] = await createDebtFor(
          tx,
          userId,
          owner.person,
          values.description,
          owed!,
          saved?.currency ?? "ARS",
        );
        debtId = debt.id;
      }
    } else if (debtId) {
      // Pasó a ser propia: la deuda se va, salvo que ya tenga pagos registrados.
      const payments = await tx
        .select({ id: s.debtPayments.id })
        .from(s.debtPayments)
        .where(and(eq(s.debtPayments.debtId, debtId), eq(s.debtPayments.userId, userId)));
      if (payments.length === 0) await tx.delete(s.debts).where(mine(s.debts, debtId, userId));
      debtId = null;
    }

    if (planId) {
      await tx
        .update(s.installmentPlans)
        .set({ ...values, debtId })
        .where(mine(s.installmentPlans, planId, userId));
    } else {
      await tx.insert(s.installmentPlans).values({ ...values, userId, debtId });
    }
  });
});

export const deletePlan = action(async (f, userId) => {
  const [plan] = await db.select().from(s.installmentPlans).where(mine(s.installmentPlans, id(f), userId));
  if (!plan) return;
  await db.transaction(async (tx) => {
    await tx.delete(s.installmentPlans).where(mine(s.installmentPlans, plan.id, userId));
    if (str(f, "alsoDebt") === "1" && plan.debtId) {
      await tx.delete(s.debts).where(mine(s.debts, plan.debtId, userId));
    }
  });
});

// ---------- Ingresos ----------

export const saveIncome = action(async (f, userId) => {
  const cents = amount(f);
  const cur = currency(f);
  const date = dateField(f);
  const incomeId = str(f, "id") ? id(f) : null;
  const [saved] = incomeId ? await db.select().from(s.incomes).where(mine(s.incomes, incomeId, userId)) : [];
  if (incomeId && !saved) throw new FormError("No se encontró el ingreso");
  const values = {
    date,
    description: required(f, "description", "de dónde viene el ingreso"),
    // Lo que se carga a mano es variable; lo fijo lo registran los trabajos fijos.
    type: saved?.type ?? ("variable" as const),
    amount: cents,
    currency: cur,
    note: optional(f, "note"),
    ...(await convert(f, userId, cents, cur, date, "compra", saved)),
  };
  if (incomeId) await db.update(s.incomes).set(values).where(mine(s.incomes, incomeId, userId));
  else await db.insert(s.incomes).values({ ...values, userId });
});

export const deleteIncome = action(async (f, userId) => {
  await db.delete(s.incomes).where(mine(s.incomes, id(f), userId));
});

// ---------- Trabajos fijos ----------

function payDayField(f: FormData) {
  const day = Number(str(f, "payDay"));
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new FormError("El día de cobro va de 1 a 31");
  return day;
}

export const saveRecurringIncome = action(async (f, userId) => {
  const values = {
    name: required(f, "name", "de dónde viene el ingreso"),
    amount: amount(f),
    currency: currency(f),
    payDay: payDayField(f),
  };
  if (str(f, "id")) {
    // El cambio aplica de acá en adelante: los cobros ya registrados no se tocan.
    await db
      .update(s.recurringIncomes)
      .set(values)
      .where(mine(s.recurringIncomes, id(f), userId));
    return;
  }
  const firstMonth = str(f, "firstMonth");
  if (!isMonth(firstMonth)) throw new FormError("Elegí desde qué mes cobrás");
  if (firstMonth < addMonths(currentMonth(), -24)) throw new FormError("El primer mes puede ser de hasta 2 años atrás");
  await db.insert(s.recurringIncomes).values({ ...values, userId, nextMonth: firstMonth });
});

export const toggleRecurringIncome = action(async (f, userId) => {
  const [job] = await db.select().from(s.recurringIncomes).where(mine(s.recurringIncomes, id(f), userId));
  if (!job) return;
  // Al reactivar no se cobran los meses en pausa: sigue desde el mes actual.
  const now = currentMonth();
  await db
    .update(s.recurringIncomes)
    .set({
      active: !job.active,
      nextMonth: !job.active && job.nextMonth < now ? now : job.nextMonth,
    })
    .where(mine(s.recurringIncomes, job.id, userId));
});

export const deleteRecurringIncome = action(async (f, userId) => {
  await db.delete(s.recurringIncomes).where(mine(s.recurringIncomes, id(f), userId));
});

// ---------- Fijos ----------

export const saveRecurring = action(async (f, userId) => {
  const frequency = str(f, "frequency") === "anual" ? ("anual" as const) : ("mensual" as const);
  const dueDay = str(f, "dueDay") ? Number(str(f, "dueDay")) : null;
  const dueMonth = frequency === "anual" && str(f, "dueMonth") ? Number(str(f, "dueMonth")) : null;
  if (dueDay != null && !(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31)) {
    throw new FormError("El día de vencimiento va de 1 a 31");
  }
  if (dueMonth != null && !(Number.isInteger(dueMonth) && dueMonth >= 1 && dueMonth <= 12)) {
    throw new FormError("Elegí un mes válido");
  }
  const values = {
    name: required(f, "name", "el nombre"),
    amount: amount(f),
    currency: currency(f),
    categoryId: await requiredCategory(f, userId),
    paymentMethodId: await requiredMethod(f, userId),
    frequency,
    dueDay,
    dueMonth,
    dueNote: optional(f, "dueNote"),
    createsExpense: str(f, "reminderOnly") !== "on",
    cardStatement: str(f, "cardStatement") === "on",
  };
  if (str(f, "id")) await db.update(s.recurrings).set(values).where(mine(s.recurrings, id(f), userId));
  else await db.insert(s.recurrings).values({ ...values, userId });
});

export const deleteRecurring = action(async (f, userId) => {
  await db
    .update(s.recurrings)
    .set({ active: false })
    .where(mine(s.recurrings, id(f), userId));
});

export const payRecurring = action(async (f, userId) => {
  const recurringId = id(f);
  const period = str(f, "period");
  if (!isMonth(period) && !/^\d{4}$/.test(period)) throw new FormError("Período inválido");
  const cents = amount(f);
  const paidOn = dateField(f);
  const [rec] = await db.select().from(s.recurrings).where(mine(s.recurrings, recurringId, userId));
  if (!rec) throw new FormError("No se encontró el fijo");
  const conv = await convert(f, userId, cents, rec.currency, paidOn, "venta");
  // El resumen de tarjeta no genera gasto, así que no necesita elegir medio de pago.
  const paymentMethodId = rec.createsExpense ? await requiredMethod(f, userId) : rec.paymentMethodId;

  await db.transaction(async (tx) => {
    let expenseId: number | null = null;
    if (rec.createsExpense) {
      const [expense] = await tx
        .insert(s.expenses)
        .values({
          userId,
          date: paidOn,
          description: rec.name,
          categoryId: rec.categoryId,
          paymentMethodId,
          amount: cents,
          currency: rec.currency,
          ...conv,
        })
        .returning();
      expenseId = expense.id;
    }
    await tx.insert(s.recurringPayments).values({ userId, recurringId, period, paidOn, amount: cents, expenseId });
    // Queda como predeterminado para los próximos pagos.
    if (paymentMethodId !== rec.paymentMethodId) {
      await tx
        .update(s.recurrings)
        .set({ paymentMethodId })
        .where(mine(s.recurrings, recurringId, userId));
    }
  });

  // Pagar el resumen de una tarjeta baja una cuota de cada compra en cuotas de esa tarjeta.
  // Las que terminan dejan de cobrarse: su cuota se descuenta del monto del resumen.
  // Un "solo recordatorio" es, por cómo se usa, el resumen de la tarjeta.
  if ((rec.cardStatement || !rec.createsExpense) && paymentMethodId) {
    const { due, finished } = await statementPlans(userId, paymentMethodId, period);
    // Nunca por debajo de cero; lo que se descuenta de verdad queda anotado en el pago.
    const relief = Math.min(rec.amount, statementRelief(finished, rec.currency));
    let newAmount: number | null = null;
    if (relief > 0) {
      newAmount = rec.amount - relief;
      await db.transaction(async (tx) => {
        await tx.update(s.recurrings).set({ amount: newAmount! }).where(mine(s.recurrings, recurringId, userId));
        await tx
          .update(s.recurringPayments)
          .set({ statementRelief: relief })
          .where(and(eq(s.recurringPayments.recurringId, recurringId), eq(s.recurringPayments.period, period)));
      });
    }
    const notice = statementNotice(due.length, finished, newAmount, rec.currency);
    if (notice) return { notice };
  }
});

/** Junta "A", "A y B", "A, B y C". */
const listOf = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;

/**
 * Las compras en cuotas de una tarjeta que tienen una cuota en el mes del resumen, y entre
 * ellas las que pagan ahí su última cuota.
 */
async function statementPlans(userId: number, methodId: number, period: string) {
  if (!isMonth(period)) return { due: [], finished: [] };
  const plans = await db
    .select()
    .from(s.installmentPlans)
    .where(and(eq(s.installmentPlans.userId, userId), eq(s.installmentPlans.paymentMethodId, methodId)));
  const lastMonth = (p: (typeof plans)[number]) => addMonths(p.firstMonth, p.installments - 1);
  const due = plans.filter((p) => p.firstMonth <= period && lastMonth(p) >= period);
  return { due, finished: due.filter((p) => lastMonth(p) === period) };
}

/** Lo que deja de cobrarse en el resumen: la cuota de cada compra que terminó, en su moneda. */
const statementRelief = (finished: (typeof s.installmentPlans.$inferSelect)[], currency: Currency) =>
  finished
    .filter((p) => p.totalAmount != null && p.currency === currency)
    .reduce((sum, p) => sum + Math.round(p.totalAmount! / p.installments), 0);

/** Aviso al pagar un resumen: cuántas compras bajaron una cuota, cuáles terminaron y cuánto queda el resumen. */
function statementNotice(
  dueCount: number,
  finished: (typeof s.installmentPlans.$inferSelect)[],
  newAmount: number | null,
  currency: Currency,
) {
  if (dueCount === 0) return null;
  const lowered = dueCount - finished.length;
  const parts: string[] = [];
  if (lowered > 0) parts.push(lowered === 1 ? "Bajó una cuota de 1 compra." : `Bajó una cuota de ${lowered} compras.`);
  if (finished.length > 0) parts.push(`Terminaste de pagar ${listOf(finished.map((p) => p.description))}.`);
  if (newAmount != null) parts.push(`Desde el mes que viene, el resumen baja a ${money(newAmount, currency)}.`);
  return parts.join(" ");
}

export const undoRecurringPayment = action(async (f, userId) => {
  const [payment] = await db
    .select()
    .from(s.recurringPayments)
    .where(mine(s.recurringPayments, id(f), userId));
  if (!payment) return;
  await db.transaction(async (tx) => {
    await tx.delete(s.recurringPayments).where(mine(s.recurringPayments, payment.id, userId));
    if (payment.expenseId) await tx.delete(s.expenses).where(mine(s.expenses, payment.expenseId, userId));
    // Si al pagar el resumen se le descontaron compras que terminaban, vuelven a sumarse.
    if (payment.statementRelief > 0) {
      await tx
        .update(s.recurrings)
        .set({ amount: sql`${s.recurrings.amount} + ${payment.statementRelief}` })
        .where(mine(s.recurrings, payment.recurringId, userId));
    }
  });
});

// ---------- Deudas ----------

export const saveDebt = action(async (f, userId) => {
  const values = {
    direction: str(f, "direction") === "debo" ? ("debo" as const) : ("me_deben" as const),
    person: required(f, "person", "la persona"),
    concept: optional(f, "concept"),
    amount: amount(f),
    currency: currency(f),
    note: optional(f, "note"),
  };
  if (str(f, "id")) await db.update(s.debts).set(values).where(mine(s.debts, id(f), userId));
  else await db.insert(s.debts).values({ ...values, userId });
});

export const deleteDebt = action(async (f, userId) => {
  await db.delete(s.debts).where(mine(s.debts, id(f), userId));
});

export const addDebtPayment = action(async (f, userId) => {
  const debtId = await ownedRef(s.debts, id(f), userId, "No se encontró la deuda");
  await db.insert(s.debtPayments).values({ userId, debtId, date: dateField(f), amount: amount(f) });
});

export const deleteDebtPayment = action(async (f, userId) => {
  await db.delete(s.debtPayments).where(mine(s.debtPayments, id(f), userId));
});

// ---------- Wishlist ----------

export const saveProject = action(async (f, userId) => {
  const name = required(f, "name", "el nombre");
  if (str(f, "id")) await db.update(s.wishProjects).set({ name }).where(mine(s.wishProjects, id(f), userId));
  else await db.insert(s.wishProjects).values({ userId, name, sortOrder: 99 });
});

export const deleteProject = action(async (f, userId) => {
  await db.delete(s.wishProjects).where(mine(s.wishProjects, id(f), userId));
});

export const saveWishItem = action(async (f, userId) => {
  const link = optional(f, "link");
  if (link && !/^https?:\/\//i.test(link)) throw new FormError("El link tiene que empezar con http:// o https://");
  const rawPriority = str(f, "priority");
  const priority: "alta" | "media" | "baja" =
    rawPriority === "alta" || rawPriority === "baja" ? rawPriority : "media";
  const projectId = optionalId(f, "projectId");
  const values = {
    projectId: projectId && (await ownedRef(s.wishProjects, projectId, userId, "Elegí un proyecto válido")),
    name: required(f, "name", "el nombre"),
    estimatedPrice: optionalAmount(f, "estimatedPrice"),
    currency: currency(f),
    saved: str(f, "saved") ? (parseMoney(str(f, "saved")) ?? 0) : 0,
    priority,
    link,
    note: optional(f, "note"),
  };
  if (str(f, "id")) await db.update(s.wishItems).set(values).where(mine(s.wishItems, id(f), userId));
  else await db.insert(s.wishItems).values({ ...values, userId });
});

export const deleteWishItem = action(async (f, userId) => {
  await db.delete(s.wishItems).where(mine(s.wishItems, id(f), userId));
  return "/wishlist";
});

export const addWishStep = action(async (f, userId) => {
  await db.insert(s.wishSteps).values({
    userId,
    itemId: await ownedRef(s.wishItems, id(f), userId, "No se encontró el deseo"),
    text: required(f, "text", "el paso"),
    sortOrder: Date.now() % 2_000_000_000,
  });
});

export const toggleWishStep = action(async (f, userId) => {
  await db
    .update(s.wishSteps)
    .set({ done: sql`not ${s.wishSteps.done}` })
    .where(mine(s.wishSteps, id(f), userId));
});

export const deleteWishStep = action(async (f, userId) => {
  await db.delete(s.wishSteps).where(mine(s.wishSteps, id(f), userId));
});

/** Marca el deseo como comprado y lo convierte en un gasto real. */
export const purchaseWishItem = action(async (f, userId) => {
  const itemId = await ownedRef(s.wishItems, id(f), userId, "No se encontró el deseo");
  const values = await expenseValues(f, userId);
  const n = installmentCount(f);
  await db.transaction(async (tx) => {
    const [expense] = await tx
      .insert(s.expenses)
      .values({ ...values, userId, installments: n })
      .returning();
    if (n > 1) {
      await tx.insert(s.installmentPlans).values({ ...planValues(f, values, n), userId, expenseId: expense.id });
    }
    await tx
      .update(s.wishItems)
      .set({ purchasedExpenseId: expense.id, purchasedOn: values.date })
      .where(mine(s.wishItems, itemId, userId));
  });
});

// ---------- Ajustes ----------

export const saveCategory = action(async (f, userId) => {
  const values = { name: required(f, "name", "el nombre") };
  try {
    if (str(f, "id")) await db.update(s.categories).set(values).where(mine(s.categories, id(f), userId));
    else await db.insert(s.categories).values({ ...values, userId, sortOrder: 99 });
  } catch {
    throw new FormError("Ya existe una categoría con ese nombre");
  }
});

export const toggleCategoryArchived = action(async (f, userId) => {
  await db
    .update(s.categories)
    .set({ archived: sql`not ${s.categories.archived}` })
    .where(mine(s.categories, id(f), userId));
});

export const saveMethod = action(async (f, userId) => {
  const type = str(f, "type");
  if (type !== "efectivo" && type !== "debito" && type !== "transferencia" && type !== "credito") {
    throw new FormError("Elegí un tipo");
  }
  const values = { name: required(f, "name", "el nombre"), type: type as typeof s.paymentMethods.$inferInsert.type };
  try {
    if (str(f, "id")) await db.update(s.paymentMethods).set(values).where(mine(s.paymentMethods, id(f), userId));
    else await db.insert(s.paymentMethods).values({ ...values, userId });
  } catch {
    throw new FormError("Ya existe un medio de pago con ese nombre");
  }
});

export const saveDollarType = action(async (f, userId) => {
  const type = str(f, "dollarType");
  if (!isDollarType(type)) throw new FormError("Elegí un tipo de dólar");
  await db
    .insert(s.settings)
    .values({ userId, key: "dollar_type", value: type })
    .onConflictDoUpdate({ target: [s.settings.userId, s.settings.key], set: { value: type } });
});

export const toggleMethodArchived = action(async (f, userId) => {
  await db
    .update(s.paymentMethods)
    .set({ archived: sql`not ${s.paymentMethods.archived}` })
    .where(mine(s.paymentMethods, id(f), userId));
});

// ---------- Compras por confirmar (atajo del iPhone) ----------

/** Crea el gasto con lo que completaste y marca la compra como confirmada. */
export const confirmCapture = action(async (f, userId) => {
  const captureId = id(f);
  const [captured] = await db
    .select()
    .from(s.capturedExpenses)
    .where(and(mine(s.capturedExpenses, captureId, userId), eq(s.capturedExpenses.status, "pendiente")));
  if (!captured) throw new FormError("Esta compra ya se confirmó o se descartó");
  const values = await expenseValues(f, userId);
  const n = installmentCount(f);
  await db.transaction(async (tx) => {
    const [expense] = await tx
      .insert(s.expenses)
      .values({ ...values, userId, installments: n })
      .returning();
    if (n > 1) {
      await tx.insert(s.installmentPlans).values({ ...planValues(f, values, n), userId, expenseId: expense.id });
    }
    // Si otra pestaña la confirmó en el medio, se deshace todo: un comprobante, un gasto.
    const done = await tx
      .update(s.capturedExpenses)
      .set({ status: "confirmada", expenseId: expense.id })
      .where(and(mine(s.capturedExpenses, captureId, userId), eq(s.capturedExpenses.status, "pendiente")))
      .returning({ id: s.capturedExpenses.id });
    if (done.length === 0) throw new FormError("Esta compra ya se confirmó o se descartó");
  });
});

export const discardCapture = action(async (f, userId) => {
  await db
    .update(s.capturedExpenses)
    .set({ status: "descartada" })
    .where(and(mine(s.capturedExpenses, id(f), userId), eq(s.capturedExpenses.status, "pendiente")));
});

/**
 * Token nuevo para el atajo del iPhone. Reemplaza al anterior, que deja de funcionar.
 * Se devuelve una sola vez: en la base queda solo el hash.
 */
export async function createCaptureToken(): Promise<{ token?: string; error?: string }> {
  const session = await requireSession();
  // El invitado vive en otra base: el atajo no lo encontraría.
  if (session.role !== "user") return { error: "El atajo no está disponible en el modo invitado." };
  const { token, hash } = newCaptureToken();
  await db.update(s.users).set({ captureTokenHash: hash }).where(eq(s.users.id, session.userId));
  revalidatePath("/ajustes");
  return { token };
}

// ---------- Avisos push ----------

const pushSubscription = z.object({
  endpoint: z.string().url().startsWith("https://").max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
});

/** Guarda el dispositivo para mandarle avisos. Si ya era de otra cuenta, pasa a la actual. */
export async function savePushSubscription(input: unknown): Promise<{ error?: string }> {
  const session = await requireSession();
  if (session.role !== "user") return { error: "Los avisos no están disponibles en el modo invitado." };
  const parsed = pushSubscription.safeParse(input);
  if (!parsed.success) return { error: "No se pudo activar los avisos en este dispositivo." };
  const { endpoint, keys } = parsed.data;
  await db
    .insert(s.pushSubscriptions)
    .values({ userId: session.userId, endpoint, p256dh: keys.p256dh, auth: keys.auth })
    .onConflictDoUpdate({
      target: s.pushSubscriptions.endpoint,
      set: { userId: session.userId, p256dh: keys.p256dh, auth: keys.auth },
    });
  return {};
}

export async function removePushSubscription(endpoint: unknown): Promise<void> {
  const session = await requireSession();
  if (session.role !== "user" || typeof endpoint !== "string") return;
  await db
    .delete(s.pushSubscriptions)
    .where(and(eq(s.pushSubscriptions.endpoint, endpoint), eq(s.pushSubscriptions.userId, session.userId)));
}
