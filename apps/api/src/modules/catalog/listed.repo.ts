import { Prisma } from '@prisma/client';

/** BR-01 listed (decision 009 §1) as a Prisma filter. Spread it into a `where` with the id. */
export const LISTED_WHERE = {
  onboardingComplete: true,
  publishedAt: { not: null },
  user: { status: 'active' },
  businessName: { not: null },
  categoryId: { not: null },
  baseTownId: { not: null },
  startingPrice: { not: null },
  startingUnit: { not: null },
} satisfies Prisma.ProviderProfileWhereInput;

/** FROM clause every raw catalog query uses: `p` = provider, `u` = its owner. */
export const LISTED_FROM = Prisma.sql`"ProviderProfile" p JOIN "User" u ON u.id = p."userId"`;

/** The same predicate as LISTED_WHERE, for raw SQL over LISTED_FROM. */
export const LISTED_SQL = Prisma.sql`p."onboardingComplete" AND p."publishedAt" IS NOT NULL AND u.status = 'active'
  AND p."businessName" IS NOT NULL AND p."categoryId" IS NOT NULL AND p."baseTownId" IS NOT NULL
  AND p."startingPrice" IS NOT NULL AND p."startingUnit" IS NOT NULL`;
