import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { Env } from './env.schema';

/** Injection token for the parsed Env: `constructor(@Inject(ENV) env: Env)`. */
export const ENV = Symbol.for('fixit.env');

@Global()
@Module({})
export class AppConfigModule {
  static forRoot(env: Env): DynamicModule {
    return { module: AppConfigModule, providers: [{ provide: ENV, useValue: env }], exports: [ENV] };
  }
}
