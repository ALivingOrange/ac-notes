import type { CampaignBackup } from '../../db/backup';
import { countCampaignRecords, getCampaign } from '../../db/campaigns';
import { formatDate, plural } from '../../lib/format';
import type { Confirm } from '../common/ConfirmDialog';

/**
 * Asks (with `confirm`, from `useConfirm`) before importing or restoring a
 * backup replaces a campaign that is already here.
 */
export async function confirmImport(backup: CampaignBackup, confirm: Confirm): Promise<boolean> {
  const existing = await getCampaign(backup.campaign.id);
  if (!existing) return true;
  const counts = await countCampaignRecords(existing.id);
  return confirm({
    title: `Replace “${existing.name || 'Untitled campaign'}” with the backup from ${formatDate(backup.exportedAt)}?`,
    message:
      `The ${plural(counts.notes, 'note')} and ${plural(counts.maps, 'map')} here will be replaced by the ` +
      `${plural(backup.notes.length, 'note')} and ${plural(backup.maps.length, 'map')} in the backup.`,
    confirmLabel: 'Replace campaign',
    danger: true,
  });
}
