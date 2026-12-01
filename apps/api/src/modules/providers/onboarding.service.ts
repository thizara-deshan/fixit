import { Injectable } from '@nestjs/common';
import {
  nextOnboardingStep,
  OnboardingStepParam,
  parseOnboardingBody,
  toFieldErrors,
  type OnboardingBody,
  type OwnProvider,
} from '@fixit/contracts';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { OwnProviderService } from './own-provider.service';
import {
  assertActiveCategory,
  lockProvider,
  refreshDerived,
  replaceAreas,
  replaceServices,
} from './provider.repo';

/** `:step` 1–4, else 404 (M11 D-3); the body schema depends on the step; a bad body → 400 with SPEC copy. */
function parseStep(stepRaw: string, raw: unknown): OnboardingBody {
  const step = OnboardingStepParam.safeParse(stepRaw);
  if (!step.success) throw AppError.notFound('Onboarding step');
  try {
    // safe: OnboardingStepParam only accepts the integers 1–4
    return parseOnboardingBody(step.data as OnboardingStepParam, raw);
  } catch (e) {
    if (e instanceof z.ZodError) throw AppError.validation(toFieldErrors(e));
    throw e;
  }
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly own: OwnProviderService,
  ) {}

  /** A21. Error order = the M11 mock (D-8). Step 1 creates the draft. */
  async saveStep(user: AuthUser, stepRaw: string, raw: unknown): Promise<OwnProvider> {
    const input = parseStep(stepRaw, raw);
    if (!user.emailConfirmed) throw AppError.rule('email_unconfirmed');
    const now = this.clock.now();
    const providerId = await this.prisma.$transaction(async (tx) => {
      let id = user.providerId;
      if (id === null) {
        if (input.step !== 1) throw AppError.rule('onboarding_incomplete');
        id = (
          await tx.providerProfile.create({ data: { userId: user.id, createdAt: now }, select: { id: true } })
        ).id;
      }
      await lockProvider(tx, id);
      const p = await tx.providerProfile.findUniqueOrThrow({
        where: { id },
        select: { onboardingStep: true, onboardingComplete: true },
      });
      if (p.onboardingComplete) throw AppError.conflict('already_in_state');
      if (input.step > p.onboardingStep) throw AppError.rule('onboarding_incomplete');
      switch (input.step) {
        case 1:
          await tx.providerProfile.update({ where: { id }, data: input.body });
          break;
        case 2:
          await assertActiveCategory(tx, input.body.categoryId);
          await tx.providerProfile.update({ where: { id }, data: { categoryId: input.body.categoryId } });
          break;
        case 3:
          await replaceServices(tx, id, input.body.services, now);
          break;
        case 4:
          await replaceAreas(tx, id, input.body);
          break;
      }
      await tx.providerProfile.update({
        where: { id },
        data: { onboardingStep: nextOnboardingStep(p.onboardingStep, input.step) },
      });
      await refreshDerived(tx, id);
      return id;
    });
    return this.own.load(providerId);
  }
}
