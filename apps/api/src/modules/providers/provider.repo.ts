import type { Prisma } from '@prisma/client';
import {
  BASE_TOWN_MESSAGE,
  CATEGORY_MESSAGE,
  computeStartingPrice,
  providerSearchText,
  serviceNameKey,
  type AreasBody,
  type ServiceBody,
} from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';

type Db = Prisma.TransactionClient;

/** ARCH §7.4 / D-4: every listing write starts with this row lock. */
export async function lockProvider(tx: Db, providerId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "ProviderProfile" WHERE id = ${providerId} FOR UPDATE`;
}

/** Services in display order (insertion order, as in the mock). */
export const SERVICES_ORDER = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];

/** D-3: BR-10 starting price and BR-03 searchText from the rows as they are now in `tx`. */
export async function refreshDerived(tx: Db, providerId: string): Promise<void> {
  const p = await tx.providerProfile.findUniqueOrThrow({
    where: { id: providerId },
    select: {
      businessName: true,
      category: { select: { name: true } },
      services: { select: { name: true, price: true, unit: true }, orderBy: SERVICES_ORDER },
    },
  });
  const starting = computeStartingPrice(p.services);
  await tx.providerProfile.update({
    where: { id: providerId },
    data: {
      startingPrice: starting?.amount ?? null,
      startingUnit: starting?.unit ?? null,
      searchText: providerSearchText({
        businessName: p.businessName,
        categoryName: p.category?.name ?? null,
        serviceNames: p.services.map((s) => s.name),
      }),
    },
  });
}

/** BR-13: the category must exist and be active (hidden categories can't be chosen). */
export async function assertActiveCategory(tx: Db, categoryId: string): Promise<void> {
  const found = await tx.category.count({ where: { id: categoryId, active: true } });
  if (found === 0) throw AppError.validation({ categoryId: [CATEGORY_MESSAGE] });
}

/** S19 step 4 and S25 (A25, BR-14). Unknown or hidden towns → 400 with the mock's field messages. */
export async function replaceAreas(tx: Db, providerId: string, body: AreasBody): Promise<void> {
  const active = await tx.town.findMany({
    where: { id: { in: [body.baseTownId, ...body.otherTownIds] }, active: true },
    select: { id: true },
  });
  const ok = new Set(active.map((t) => t.id));
  if (!ok.has(body.baseTownId)) throw AppError.validation({ baseTownId: [BASE_TOWN_MESSAGE] });
  if (!body.otherTownIds.every((id) => ok.has(id)))
    throw AppError.validation({ otherTownIds: [BASE_TOWN_MESSAGE] });
  await tx.serviceArea.deleteMany({ where: { providerId } });
  await tx.serviceArea.createMany({
    data: [
      { providerId, townId: body.baseTownId, isBase: true },
      ...body.otherTownIds.map((townId) => ({ providerId, townId, isBase: false })),
    ],
  });
  await tx.providerProfile.update({ where: { id: providerId }, data: { baseTownId: body.baseTownId } });
}

/** S19 step 3: replaces the draft's services. Names are already unique (OnboardingStep3Body). */
export async function replaceServices(
  tx: Db,
  providerId: string,
  services: readonly ServiceBody[],
  now: Date,
): Promise<void> {
  await tx.service.deleteMany({ where: { providerId } });
  await tx.service.createMany({
    data: services.map((s, i) => ({
      providerId,
      name: s.name,
      nameKey: serviceNameKey(s.name),
      price: s.price,
      unit: s.unit,
      createdAt: new Date(now.getTime() + i), // keeps the submitted order
    })),
  });
}
