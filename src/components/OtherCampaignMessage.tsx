interface OtherCampaignMessageProps {
  kind: 'note' | 'map';
  onOpenCampaign: () => void;
}

/**
 * Shown when the URL (e.g. the back button after switching campaigns) leads
 * to a note or map in a campaign that isn't the open one.
 */
export function OtherCampaignMessage({ kind, onOpenCampaign }: OtherCampaignMessageProps) {
  return (
    <div className="page-message">
      <h1>This {kind} is in another campaign</h1>
      <p>Open that campaign to see it.</p>
      <button type="button" className="primary-button" onClick={onOpenCampaign}>
        Open its campaign
      </button>
    </div>
  );
}
