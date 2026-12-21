import crypto from 'node:crypto';
import { prisma } from './core.js';
import { emailConfigured, sendMail } from './mailer.js';

export type DeliveryTarget = { id: string; email: string; employee?: { name: string } | null };
export type DeliveryInput = { kind: string; batchId?: string; subject: string; title: string; html: string; text: string };

export async function deliverTrackedEmail(target: DeliveryTarget, input: DeliveryInput) {
  const batchId = input.batchId ?? crypto.randomUUID();
  const row = await prisma.emailDelivery.create({
    data: { batchId, kind: input.kind, recipientUserId: target.id, recipientEmail: target.email, recipientName: target.employee?.name, subject: input.subject },
  });
  if (!emailConfigured()) {
    return prisma.emailDelivery.update({ where: { id: row.id }, data: { status: 'NOT_CONFIGURED', error: 'Email delivery is not configured.' } });
  }
  try {
    const sent = await sendMail(target.email, input.subject, input.title, input.html, input.text);
    return prisma.emailDelivery.update({ where: { id: row.id }, data: sent ? { status: 'SENT', sentAt: new Date() } : { status: 'FAILED', error: 'Mail provider did not accept the message.' } });
  } catch (e: any) {
    return prisma.emailDelivery.update({ where: { id: row.id }, data: { status: 'FAILED', error: String(e?.message || e).slice(0, 1000) } });
  }
}

export const escapeEmailHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
