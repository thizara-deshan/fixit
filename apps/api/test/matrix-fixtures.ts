import { randomUUID } from 'node:crypto';
import type { EndpointId } from '@fixit/contracts';
import { solidPng } from './files';
import { TEST_ENV_VARS } from './env';
import { MATRIX_PASSWORD, type MatrixWorld } from './world';

export const SAME_ORIGIN = { Origin: TEST_ENV_VARS.APP_ORIGIN };

export interface MatrixUpload {
  field: string;
  buffer: Buffer;
  filename: string;
  contentType: string;
}
export interface MatrixCall {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Multipart text fields (sent with `upload`). */
  fields?: Record<string, string>;
  /** Multipart file part; when set the call is multipart and `body` is ignored. */
  upload?: MatrixUpload;
}
export type MatrixFixture = (world: MatrixWorld) => MatrixCall | Promise<MatrixCall>;

/**
 * One row per ENDPOINTS id that has a Nest route: a VALID call for the owning persona (ARCH §9.3).
 * Each backend milestone adds its rows together with its routes; the matrix test fails otherwise (D-2).
 */
export const matrixFixtures: Partial<Record<EndpointId, MatrixFixture>> = {
  health: () => ({}),
  auth_admin_login: (w) => ({ body: { email: w.admin.email, password: w.admin.password } }),
  auth_me: () => ({}),
  auth_register: () => ({
    body: {
      fullName: 'Matrix Signup',
      email: `m-reg-${randomUUID().slice(0, 8)}@matrix.test`,
      password: 'demo1234',
    },
  }),
  auth_confirm_email: async (w) => ({
    body: { token: await w.mintEmailToken(w.users.customer.id, 'confirm_email') },
  }),
  auth_resend_confirmation: () => ({}),
  auth_refresh: async (w) => ({
    headers: { ...SAME_ORIGIN, Cookie: `fx_rt=${await w.mintRefreshToken(w.users.customer.id)}` },
  }),
  auth_logout: async (w) => ({
    headers: { ...SAME_ORIGIN, Cookie: `fx_rt=${await w.mintRefreshToken(w.users.customer.id)}` },
  }),
  auth_forgot_password: (w) => ({ body: { email: w.login.email } }),
  auth_reset_password: async (w) => ({
    body: { token: await w.mintEmailToken(w.login.id, 'reset_password'), password: w.login.password },
  }),
  me_update: () => ({ body: { fullName: 'Matrix Person' } }),
  me_password: () => ({ body: { currentPassword: MATRIX_PASSWORD, newPassword: 'demo5678' } }),
  auth_google: () => ({ query: { next: '/requests' } }),
  auth_google_callback: () => ({ query: { code: 'matrix', state: 'matrix' } }),
  auth_login: (w) => ({ body: { email: w.login.email, password: w.login.password } }),
  catalog_get: () => ({}),
  providers_search: () => ({ query: { q: 'plumbing', loc: 'colombo' } }),
  providers_featured: () => ({}),
  providers_get: (w) => ({ params: { id: w.listings.provider } }),
  providers_reviews: (w) => ({ params: { id: w.listings.provider }, query: { page: '1' } }),
  provider_me: () => ({}),
  provider_onboarding_save: () => ({
    params: { step: '1' },
    body: {
      businessName: 'Matrix Draft',
      bio: 'Matrix draft bio, long enough to pass validation.',
      yearsExperience: 3,
    },
  }),
  provider_publish: () => ({}),
  provider_service_create: () => ({
    body: { name: `Matrix service ${randomUUID().slice(0, 8)}`, price: 1500, unit: 'per_visit' },
  }),
  provider_service_update: async (w) => ({
    params: { id: await w.mintService() },
    body: { name: `Matrix edit ${randomUUID().slice(0, 8)}`, price: 2000, unit: 'per_hour' },
  }),
  provider_service_delete: async (w) => ({ params: { id: await w.mintService() } }),
  provider_areas_put: () => ({ body: { baseTownId: 'colombo', otherTownIds: ['dehiwala-mount-lavinia'] } }),
  provider_business_update: () => ({
    body: {
      businessName: 'Matrix Plumbing Co',
      bio: 'Matrix test listing with a bio long enough to pass.',
      yearsExperience: 5,
      categoryId: 'plumbing',
    },
  }),
  provider_photo_put: () => ({
    upload: { field: 'file', buffer: solidPng(400, 400), filename: 'photo.png', contentType: 'image/png' },
  }),
  provider_photo_delete: () => ({}),
  files_photo: async (w) => ({ params: { key: await w.mintPhoto() } }),
  provider_dashboard: () => ({}),
  verification_get: () => ({}),
  verification_document_upload: () => ({
    fields: { type: 'nic_front' },
    upload: {
      field: 'file',
      buffer: solidPng(400, 400),
      filename: 'nic-front.png',
      contentType: 'image/png',
    },
  }),
  verification_document_delete: async (w) => ({ params: { id: await w.mintDocument() } }),
  verification_submit: () => ({}),
  files_document: async (w) => ({ params: { id: await w.mintDocument() } }),
  requests_eligibility: (w) => ({ params: { providerId: w.listings.otherProvider } }),
  requests_create: () => ({
    body: {
      providerId: 'm-l2',
      serviceId: 'm-l2-s1',
      preferredDate: '2026-11-25',
      slot: 'morning',
      townId: 'colombo',
      addressLine1: '12 Matrix Lane',
      description: 'Matrix request: the kitchen tap is leaking.',
    },
  }),
  requests_list: () => ({ query: { status: 'all', page: '1' } }),
  requests_get: (w) => ({ params: { ref: w.r1.ref } }),
  requests_cancel: async (w) => ({
    params: { ref: await w.mintRequest('pending') },
    body: { reason: 'Plans changed.' },
  }),
  requests_inbox_list: () => ({ query: { status: 'all', q: '', page: '1' } }),
  requests_inbox_get: (w) => ({ params: { ref: w.r1.ref } }),
  requests_accept: async (w) => ({
    params: { ref: await w.mintRequest('pending') },
    body: { agreedPrice: 6500 },
  }),
  requests_decline: async (w) => ({
    params: { ref: await w.mintRequest('pending') },
    body: { reason: 'Fully booked.' },
  }),
  requests_complete: async (w) => ({
    params: { ref: await w.mintRequest('accepted', '2026-11-22') },
    body: {},
  }),
  requests_agreed_price: async (w) => ({
    params: { ref: await w.mintRequest('accepted') },
    body: { agreedPrice: 7000 },
  }),
  reviews_create: async (w) => ({
    params: { ref: await w.mintRequest('completed') },
    body: { rating: 4, text: 'Matrix review: quick and tidy work.' },
  }),
};
