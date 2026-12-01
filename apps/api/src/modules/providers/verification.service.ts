import { Injectable } from '@nestjs/common';
import {
  Id,
  isVerificationEditable,
  missingRequiredDocuments,
  type DocumentMeta,
  type DocumentType,
  type VerificationState,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import type { CheckedUpload } from '../../common/pipes/upload.pipe';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService, type StoredFile } from '../../infra/storage/storage.service';
import { BlobsService, newDocumentStorageKey } from './blobs.service';
import { DOC_SELECT, toDocumentMeta, toVerificationState } from './mappers';
import { requireProviderId } from './own-provider.service';
import { lockProvider } from './provider.repo';
import { nextAttempt } from './verification.repo';

/** S26 (F-16, BR-17, BR-18) and the private document stream (BR-17, D-9). */
@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly blobs: BlobsService,
    private readonly storage: StorageService,
  ) {}

  get(user: AuthUser): Promise<VerificationState> {
    return this.state(requireProviderId(user));
  }

  async state(providerId: string): Promise<VerificationState> {
    const p = await this.prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: {
        verificationStatus: true,
        verifiedAt: true,
        submissions: {
          orderBy: { attempt: 'desc' },
          select: { status: true, rejectionReason: true, documents: { select: DOC_SELECT } },
        },
      },
    });
    if (p === null) throw AppError.notFound('Provider');
    const docs = isVerificationEditable(p.verificationStatus)
      ? await this.prisma.verificationDocument.findMany({
          where: { providerId, submissionId: null },
          select: DOC_SELECT,
        })
      : (p.submissions[0]?.documents ?? []);
    const rejected = p.submissions.find((s) => s.status === 'rejected');
    return toVerificationState(
      {
        verificationStatus: p.verificationStatus,
        verifiedAt: p.verifiedAt,
        rejectionReason: rejected?.rejectionReason ?? null,
      },
      docs,
    );
  }

  /** S26.E1: stages a document; replaces a staged one of the same type. Not editable → 422 (D-8). */
  async upload(user: AuthUser, type: DocumentType, file: CheckedUpload): Promise<DocumentMeta> {
    const id = requireProviderId(user);
    const key = newDocumentStorageKey(id, file.ext);
    const now = this.clock.now();
    const { doc, replacedKeys } = await this.blobs.withNewBlob(key, file.buffer, file.mimeType, () =>
      this.prisma.$transaction(async (tx) => {
        await lockProvider(tx, id);
        const p = await tx.providerProfile.findUniqueOrThrow({
          where: { id },
          select: { verificationStatus: true },
        });
        if (!isVerificationEditable(p.verificationStatus)) throw AppError.rule('verification_not_editable');
        const old = await tx.verificationDocument.findMany({
          where: { providerId: id, submissionId: null, type },
          select: { id: true, storageKey: true },
        });
        await tx.verificationDocument.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
        const created = await tx.verificationDocument.create({
          data: {
            providerId: id,
            type,
            storageKey: key,
            fileName: file.fileName,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            createdAt: now,
          },
          select: DOC_SELECT,
        });
        return { doc: created, replacedKeys: old.map((o) => o.storageKey) };
      }),
    );
    await this.blobs.discardUnreferencedDocuments(replacedKeys);
    return toDocumentMeta(doc);
  }

  /** S26.E1 remove: only my staged document (else 404), only while editable (else 422). */
  async unstage(user: AuthUser, docId: string): Promise<void> {
    const id = requireProviderId(user);
    if (!Id.safeParse(docId).success) throw AppError.notFound('Document');
    const key = await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      const doc = await tx.verificationDocument.findFirst({
        where: { id: docId, providerId: id, submissionId: null },
        select: { storageKey: true },
      });
      if (doc === null) throw AppError.notFound('Document');
      const p = await tx.providerProfile.findUniqueOrThrow({
        where: { id },
        select: { verificationStatus: true },
      });
      if (!isVerificationEditable(p.verificationStatus)) throw AppError.rule('verification_not_editable');
      await tx.verificationDocument.delete({ where: { id: docId } });
      return doc.storageKey;
    });
    await this.blobs.discardUnreferencedDocuments([key]);
  }

  /** A27: staged → new attempt (trigger provider), status pending_review (BR-18). */
  async submit(user: AuthUser): Promise<VerificationState> {
    const id = requireProviderId(user);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      const p = await tx.providerProfile.findUniqueOrThrow({
        where: { id },
        select: { verificationStatus: true },
      });
      if (!isVerificationEditable(p.verificationStatus)) throw AppError.rule('verification_not_editable');
      const staged = await tx.verificationDocument.findMany({
        where: { providerId: id, submissionId: null },
        select: { id: true, type: true },
      });
      if (missingRequiredDocuments(staged.map((d) => d.type)).length > 0)
        throw AppError.rule('documents_missing');
      const submission = await tx.verificationSubmission.create({
        data: {
          providerId: id,
          attempt: await nextAttempt(tx, id),
          trigger: 'provider',
          status: 'pending_review',
          submittedAt: now,
        },
        select: { id: true },
      });
      await tx.verificationDocument.updateMany({
        where: { id: { in: staged.map((d) => d.id) } },
        data: { submissionId: submission.id },
      });
      await tx.providerProfile.update({
        where: { id },
        data: { verificationStatus: 'pending_review', reverificationReason: null },
      });
    });
    return this.state(id);
  }

  /** D-9: the owner provider or any admin. Another provider, unknown id or a missing blob → 404. */
  async openDocument(user: AuthUser, docId: string): Promise<StoredFile & { fileName: string }> {
    if (!Id.safeParse(docId).success) throw AppError.notFound('Document');
    const where = user.roles.includes('admin')
      ? { id: docId }
      : { id: docId, providerId: requireProviderId(user) };
    const doc = await this.prisma.verificationDocument.findFirst({
      where,
      select: { storageKey: true, fileName: true },
    });
    if (doc === null) throw AppError.notFound('Document');
    const file = await this.storage.get(doc.storageKey);
    if (file === null) throw AppError.notFound('Document');
    return { ...file, fileName: doc.fileName };
  }
}
