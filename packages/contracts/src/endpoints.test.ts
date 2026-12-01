import { describe, expect, it } from 'vitest';
import { ENDPOINTS } from './endpoints';

describe('ENDPOINTS', () => {
  const defs = Object.entries(ENDPOINTS);
  it('every key equals its id', () => {
    for (const [key, def] of defs) expect(def.id).toBe(key);
  });
  it('method + path pairs are unique', () => {
    const pairs = defs.map(([, d]) => `${d.method} ${d.path}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });
  it('auth rows match ARCHITECTURE §3.1', () => {
    expect(ENDPOINTS.auth_login.access).toEqual(['public']);
    expect(ENDPOINTS.auth_refresh.access).toEqual(['public']);
    expect(ENDPOINTS.auth_logout.access).toEqual(['public']);
    expect(ENDPOINTS.auth_me.access).toEqual(['user', 'admin']);
    expect('response' in ENDPOINTS.auth_logout).toBe(false); // 204
  });
  it('M04 auth rows match ARCHITECTURE §3.1', () => {
    const rows = Object.fromEntries(Object.values(ENDPOINTS).map((d) => [`${d.method} ${d.path}`, d.access]));
    expect(rows).toMatchObject({
      'POST /auth/register': ['public'],
      'POST /auth/admin/login': ['public'],
      'GET /auth/google': ['public'],
      'GET /auth/google/callback': ['public'],
      'POST /auth/confirm-email': ['public'],
      'POST /auth/resend-confirmation': ['user'],
      'POST /auth/forgot-password': ['public'],
      'POST /auth/reset-password': ['public'],
      'PATCH /me': ['user'],
      'POST /me/password': ['user'],
    });
    for (const id of [
      'auth_register',
      'auth_resend_confirmation',
      'auth_forgot_password',
      'auth_reset_password',
      'me_password',
    ] as const)
      expect('response' in ENDPOINTS[id]).toBe(false); // 204
  });
  it('M05 catalog rows match ARCHITECTURE §3.2', () => {
    expect(ENDPOINTS.catalog_get).toMatchObject({
      method: 'GET',
      path: '/catalog',
      access: ['public'],
      domain: 'catalog',
    });
    expect(ENDPOINTS.providers_featured).toMatchObject({
      method: 'GET',
      path: '/providers/featured',
      access: ['public'],
      domain: 'catalog',
    });
  });
  it('M06 discover row matches ARCHITECTURE §3.2', () => {
    expect(ENDPOINTS.providers_search).toMatchObject({
      method: 'GET',
      path: '/providers',
      access: ['public'],
      domain: 'catalog',
      owner: 'none',
    });
  });
  it('M07 rows match ARCHITECTURE §3.2/§3.4', () => {
    const rows = Object.fromEntries(
      Object.values(ENDPOINTS).map((d) => [`${d.method} ${d.path}`, [d.domain, d.access]]),
    );
    expect(rows).toMatchObject({
      'GET /providers/:id': ['catalog', ['public']],
      'GET /providers/:id/reviews': ['catalog', ['public']],
      'GET /me/request-eligibility/:providerId': ['requests', ['user']],
    });
  });
  it('M08 request rows match ARCHITECTURE §3.4', () => {
    expect(ENDPOINTS.requests_create).toMatchObject({
      method: 'POST',
      path: '/me/requests',
      access: ['user'],
      owner: 'self',
      domain: 'requests',
    });
    expect(ENDPOINTS.requests_get).toMatchObject({
      method: 'GET',
      path: '/me/requests/:ref',
      access: ['user'],
      owner: 'request_customer',
      domain: 'requests',
    });
  });
  it('M09 rows match ARCHITECTURE §3.4/§3.5', () => {
    expect(ENDPOINTS.requests_list).toMatchObject({
      method: 'GET',
      path: '/me/requests',
      access: ['user'],
      domain: 'requests',
    });
    expect(ENDPOINTS.requests_cancel).toMatchObject({
      method: 'POST',
      path: '/me/requests/:ref/cancel',
      access: ['user'],
      owner: 'request_customer',
    });
    expect(ENDPOINTS.reviews_create).toMatchObject({
      method: 'POST',
      path: '/me/requests/:ref/review',
      access: ['user'],
      owner: 'request_customer',
      domain: 'reviews',
    });
  });
  it('M10 provider rows match ARCHITECTURE §3.3 / §3.4', () => {
    const rows = Object.fromEntries(
      Object.values(ENDPOINTS).map((d) => [
        `${d.method} ${d.path}`,
        `${d.domain} ${d.access.join(',')} ${d.owner}`,
      ]),
    );
    expect(rows).toMatchObject({
      'GET /me/provider/dashboard': 'providers provider self',
      'GET /me/provider/requests': 'requests provider self',
      'GET /me/provider/requests/:ref': 'requests provider request_provider',
      'POST /me/provider/requests/:ref/accept': 'requests provider request_provider',
      'POST /me/provider/requests/:ref/decline': 'requests provider request_provider',
      'POST /me/provider/requests/:ref/complete': 'requests provider request_provider',
      'PUT /me/provider/requests/:ref/agreed-price': 'requests provider request_provider',
    });
  });
  it('M11 provider rows match ARCHITECTURE §3.3', () => {
    const rows = Object.fromEntries(Object.values(ENDPOINTS).map((d) => [`${d.method} ${d.path}`, d.access]));
    expect(rows).toMatchObject({
      'GET /me/provider': ['user'],
      'PUT /me/provider/onboarding/:step': ['user'],
      'POST /me/provider/publish': ['user'],
      'PUT /me/provider/photo': ['user'],
      'DELETE /me/provider/photo': ['user'],
      'GET /me/provider/verification': ['provider'],
      'POST /me/provider/verification/documents': ['provider'],
      'DELETE /me/provider/verification/documents/:id': ['provider'],
      'POST /me/provider/verification/submit': ['provider'],
      'GET /files/documents/:id': ['provider', 'admin'],
      'GET /files/photos/:key': ['public'],
    });
    expect(ENDPOINTS.provider_photo_put.multipart).toBe(true);
    expect(ENDPOINTS.verification_document_upload.multipart).toBe(true);
    for (const id of [
      'provider_photo_delete',
      'verification_document_delete',
      'files_document',
      'files_photo',
    ] as const)
      expect('response' in ENDPOINTS[id]).toBe(false);
  });
  it('M12 own-listing rows match ARCHITECTURE §3.3', () => {
    const rows = Object.fromEntries(Object.values(ENDPOINTS).map((d) => [`${d.method} ${d.path}`, d.access]));
    expect(rows).toMatchObject({
      'PATCH /me/provider/business': ['provider'],
      'POST /me/provider/services': ['provider'],
      'PATCH /me/provider/services/:id': ['provider'],
      'DELETE /me/provider/services/:id': ['provider'],
      'PUT /me/provider/areas': ['provider'],
    });
    expect('response' in ENDPOINTS.provider_service_delete).toBe(false); // 204
    expect(ENDPOINTS.provider_service_update.owner).toBe('resource_provider');
    expect(ENDPOINTS.provider_service_delete.owner).toBe('resource_provider');
    expect(ENDPOINTS.verification_document_delete.owner).toBe('resource_provider'); // decision 010 §10
  });
  it('M13 admin rows match ARCHITECTURE §3.6', () => {
    const admin = Object.values(ENDPOINTS).filter((d) => d.domain === 'admin');
    expect(admin.map((d) => `${d.method} ${d.path}`).sort()).toEqual(
      [
        'GET /admin/overview',
        'GET /admin/verifications',
        'GET /admin/verifications/:id',
        'POST /admin/verifications/:id/approve',
        'POST /admin/verifications/:id/reject',
        'GET /admin/users',
        'GET /admin/users/:id',
        'POST /admin/users/:id/suspend',
        'POST /admin/users/:id/reactivate',
        'GET /admin/reviews',
        'POST /admin/reviews/:id/hide',
        'POST /admin/reviews/:id/restore',
      ].sort(),
    );
    for (const d of admin) expect(d.access).toEqual(['admin']);
  });
  it('M14 infra row matches ARCHITECTURE §3.7', () => {
    expect(ENDPOINTS.health).toMatchObject({
      method: 'GET',
      path: '/health',
      access: ['public'],
      owner: 'none',
      domain: 'infra',
    });
    expect(ENDPOINTS.health.response.parse({ ok: true, db: false })).toEqual({ ok: true, db: false });
  });
});
