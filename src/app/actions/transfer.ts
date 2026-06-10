'use server';

import { prisma } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';

export type TransferInput = {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
};

export async function transferMoney(input: TransferInput) {
  const session = await auth();
  if (!session || !session.userId) {
    throw new Error('Unauthorized');
  }

  const { fromAccountId, toAccountId, amount } = input;

  if (amount <= 0 || !Number.isFinite(amount)) {
    throw new Error('Invalid amount');
  }

  if (fromAccountId === toAccountId) {
    throw new Error('Cannot transfer to the same account');
  }

  const amountInCents = Math.round(amount * 100);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const [firstId, secondId] = [fromAccountId, toAccountId].sort();
      await tx.$queryRaw`SELECT id FROM "Account" WHERE id IN (${firstId}, ${secondId}) FOR UPDATE`;

      const fromAccount = await tx.account.findUnique({ where: { id: fromAccountId } });
      const toAccount = await tx.account.findUnique({ where: { id: toAccountId } });

      if (!fromAccount || !toAccount) {
        throw new Error('Account not found');
      }

      if (fromAccount.userId !== session.userId) {
        throw new Error('Forbidden: You do not own this account');
      }

      if (fromAccount.balance < amountInCents) {
        throw new Error('Insufficient funds');
      }

      if (fromAccount.currency !== toAccount.currency) {
        throw new Error('Currency mismatch: Accounts must have the same currency');
      }

      await tx.account.update({
        where: { id: fromAccountId },
        data: { balance: { decrement: amountInCents } },
      });

      await tx.account.update({
        where: { id: toAccountId },
        data: { balance: { increment: amountInCents } },
      });

      const transfer = await tx.transfer.create({
        data: {
          fromAccountId,
          toAccountId,
          amount: amountInCents,
        },
      });

      return { success: true as const, transferId: transfer.id };
    });

    revalidatePath('/');
    return { success: true as const, transferId: result.transferId };
  } catch (e: any) {
    console.error('Transfer failed:', e.message);
    return { success: false as const, error: e.message };
  }
}
