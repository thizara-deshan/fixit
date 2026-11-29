import type { $Enums } from '@prisma/client';
import type { CategoryIcon } from '@fixit/contracts';

const TO_PRISMA = {
  wrench: 'wrench',
  zap: 'zap',
  'spray-can': 'spray_can',
  sprout: 'sprout',
  'paint-roller': 'paint_roller',
  hammer: 'hammer',
  drill: 'drill',
  'washing-machine': 'washing_machine',
} as const satisfies Record<CategoryIcon, $Enums.CategoryIcon>;

const FROM_PRISMA = {
  wrench: 'wrench',
  zap: 'zap',
  spray_can: 'spray-can',
  sprout: 'sprout',
  paint_roller: 'paint-roller',
  hammer: 'hammer',
  drill: 'drill',
  washing_machine: 'washing-machine',
} as const satisfies Record<$Enums.CategoryIcon, CategoryIcon>;

export const toPrismaIcon = (icon: CategoryIcon): $Enums.CategoryIcon => TO_PRISMA[icon];
export const fromPrismaIcon = (icon: $Enums.CategoryIcon): CategoryIcon => FROM_PRISMA[icon];
