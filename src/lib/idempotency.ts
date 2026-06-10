import { prisma } from '@/lib/prisma';

type TransferResponse = { success: true; transferId: string } | { success: false; error: string };

// Гарантує, що операція з даним ключем виконається лише один раз.
// Викликається з обробника черги переказів (at-least-once), де одне й те саме
// повідомлення може прийти повторно — напр. при ретраї продюсера або ребалансі
// консюмера.
//
// Якщо ключ уже зустрічався — повертаємо збережений результат і не виконуємо
// операцію вдруге.
export async function runOnce<T extends TransferResponse>(key: string, fn: () => Promise<T>): Promise<T> {
  try {
    await prisma.idempotencyRecord.create({
      data: {
        key,
        status: 'PROCESSING',
      },
    });
  } catch (error: any) {
    if (error.code === 'P2002') {
      const existing = await prisma.idempotencyRecord.findUnique({ where: { key } });

      if (existing && 'status' in existing && existing.status === 'COMPLETED' && existing.result) {
        return JSON.parse(existing.result) as T;
      }

      throw new Error(`Operation with key ${key} is already in progress by another worker`);
    }

    throw error;
  }

  try {
    const result = await fn();

    await prisma.idempotencyRecord.update({
      where: { key },
      data: {
        status: 'COMPLETED',
        result: JSON.stringify(result),
      },
    });

    return result;
  } catch (businessError) {
    await prisma.idempotencyRecord.delete({ where: { key } }).catch(() => {});

    throw businessError;
  }
}
