import { PrismaClient } from '@prisma/client';
import { transferMoney } from '../src/app/actions/transfer';

const prisma = new PrismaClient();

type TransferResult = { success: true; transferId: string } | { success: false; error: string };

async function main() {
  console.log('=== [REPRO] Initial data settings ===');

  await prisma.transfer.deleteMany({});
  await prisma.account.deleteMany({});

  const currentUserId = 'user-1';

  const accFrom = await prisma.account.create({
    data: {
      id: 'acc-from-alice',
      userId: currentUserId,
      ownerName: 'Alice',
      balance: 1500,
      currency: 'USD',
    },
  });

  const accTo = await prisma.account.create({
    data: {
      id: 'acc-to-bob',
      userId: 'user-2',
      ownerName: 'Bob',
      balance: 0,
      currency: 'USD',
    },
  });

  console.log(`Initial balance Alice: $${accFrom.balance / 100}`);
  console.log(`Initial balance Bob: $${accTo.balance / 100}`);
  console.log('\n Starting 5 parallel transfers of $5.00 each...');
  console.log('The total requested amount ($25.00) exceeds the available balance of $15.00.\n');

  const promises = Array.from({ length: 5 }).map((_, index) =>
    (
      transferMoney({
        fromAccountId: 'acc-from-alice',
        toAccountId: 'acc-to-bob',
        amount: 5.0,
      }) as Promise<TransferResult>
    ).then((res) => ({ index: index + 1, ...res })),
  );

  const results = await Promise.all(promises);

  console.log('=== [REPRO] Request execution results ===');
  results.forEach((res) => {
    if (res.success) {
      console.log(`Request #${res.index}: Transfer successful! (ID: ${res.transferId})`);
    } else {
      console.log(`Request #${res.index}: Rejected. Reason: ${res.error}`);
    }
  });

  // Зчитуємо фінальний стан з бази даних
  const finalFrom = await prisma.account.findUnique({ where: { id: 'acc-from-alice' } });
  const finalTo = await prisma.account.findUnique({ where: { id: 'acc-to-bob' } });
  const totalTransfersInDb = await prisma.transfer.count();

  console.log('\n=== [REPRO] FINAL DATABASE STATE ===');
  console.log(`Final Alice balance: $${finalFrom!.balance / 100} (expected $0.00)`);
  console.log(`Final Bob balance:   $${finalTo!.balance / 100} (expected $15.00)`);
  console.log(`Total successful transfer records in DB: ${totalTransfersInDb} (expected 3)`);

  if (finalFrom!.balance < 0) {
    console.error('\n CRITICAL ERROR: Balance went negative! Race condition occurred.');
  } else if (finalFrom!.balance === 0 && totalTransfersInDb === 3) {
    console.log('\n TEST PASSED SUCCESSFULLY: Funds are protected, concurrency handled correctly!');
  } else {
    console.log('\n Warning: Balance is not negative, but final values do not match expected test logic.');
  }
}

main()
  .catch((e) => {
    console.error('An error occurred while executing the script:', e);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
