import type { BatchItem, InstallBatch } from '../../packages/contracts/library-setup';

// A batch is owned by the coordinator, independent of the window or tab.
// Never serialize the install request, credentials or abort controller.
export async function runBatch(
  batch: InstallBatch,
  signal: AbortSignal,
  save: () => void,
  install: (item: BatchItem) => Promise<void>,
  check?: (id: string) => Promise<NonNullable<BatchItem['check']>>,
) {
  for (const item of batch.items) {
    if (signal.aborted) break;
    if (item.state !== 'waiting') continue;
    item.state = 'installing';
    save();
    try {
      await install(item);
    } catch (error) {
      if (signal.aborted) {
        item.state = 'waiting';
        break;
      }
      item.state = (error as { code?: string }).code === 'PUBLISHER_ACCESS' ? 'access' : 'failed';
      item.detail = String((error as Error).message ?? error).slice(-1000);
      save();
      continue;
    }
    if (check && batch.verify && !signal.aborted) {
      item.state = 'checking';
      save();
      try {
        item.check = await check(item.id);
      } catch (error) {
        item.check = { state: 'failed', detail: String((error as Error).message ?? error).slice(-500) };
      }
    }
    item.state = 'ready';
    save();
  }
  batch.state = signal.aborted ? 'cancelled' : 'finished';
  save();
}
