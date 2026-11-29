import { Injectable, RequestMethod, type OnApplicationBootstrap } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { ENDPOINTS, type EndpointDef } from '@fixit/contracts';
import { IS_PUBLIC_KEY } from '../decorators/public';
import { ROLES_KEY } from '../decorators/roles';
import { auditRoutes, normalizePath, routedIds, type RouteInfo } from './audit-routes';

const asList = (v: string | string[] | undefined): string[] =>
  v === undefined ? [''] : Array.isArray(v) ? v : [v];

/** ARCH §7.1: walks every controller route on bootstrap; any problem throws, so app.init()/listen() fails. */
@Injectable()
export class RouteAuditService implements OnApplicationBootstrap {
  private routes: RouteInfo[] = [];
  private readonly endpoints: readonly EndpointDef[] = Object.values(ENDPOINTS);

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    this.routes = this.collect();
    const errors = auditRoutes(this.routes, this.endpoints);
    if (errors.length > 0)
      throw new Error(`Route audit failed (ARCHITECTURE §7.1):\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  }

  routedEndpointIds(): string[] {
    return routedIds(this.routes, this.endpoints);
  }

  private collect(): RouteInfo[] {
    const out: RouteInfo[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const metatype = wrapper.metatype;
      const instance: unknown = wrapper.instance;
      if (typeof metatype !== 'function' || typeof instance !== 'object' || instance === null) continue;
      const proto: unknown = Object.getPrototypeOf(instance);
      if (typeof proto !== 'object' || proto === null) continue;
      const bases = asList(this.reflector.get<string | string[] | undefined>(PATH_METADATA, metatype));
      for (const name of this.scanner.getAllMethodNames(proto)) {
        const handler: unknown = Reflect.get(proto, name);
        if (typeof handler !== 'function') continue;
        const method = this.reflector.get<RequestMethod | undefined>(METHOD_METADATA, handler);
        if (method === undefined) continue; // not a route handler
        const subs = asList(this.reflector.get<string | string[] | undefined>(PATH_METADATA, handler));
        const isPublic =
          this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [handler, metatype]) === true;
        const roles = this.reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, [handler, metatype]);
        for (const base of bases)
          for (const sub of subs)
            out.push({
              method: RequestMethod[method],
              path: normalizePath(base, sub),
              isPublic,
              roles,
              handler: `${metatype.name}.${name}`,
            });
      }
    }
    return out;
  }
}
