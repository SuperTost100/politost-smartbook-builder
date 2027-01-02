import { useQueryClient } from '@tanstack/react-query';
import { errorText, isNotFound } from '../../lib/api';

/** A part of Write that did not load, with the way to ask again. */
export function LoadError({ error }: { error: unknown }) {
  const qc = useQueryClient();
  return (
    <div className="ui-banner ui-banner--danger" role="alert">
      <div className="ui-banner__body">
        <span>{errorText(error)}</span>
        {/* Everything on screen is asked again, so the book's name in the header comes back too. */}
        {!isNotFound(error) && <div className="ui-banner__actions"><button type="button" className="ui-btn ui-btn--sm" onClick={() => void qc.refetchQueries({ type: 'active' })}>Try again</button></div>}
      </div>
    </div>
  );
}
