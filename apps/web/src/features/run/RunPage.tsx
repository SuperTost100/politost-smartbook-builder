import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { RunView } from './RunView';

export default function RunPage() {
  const { id, runId } = useParams();
  const { key } = useLocation();
  const [search] = useSearchParams();
  // `run/<id>` is the page of one job. Links written before it name the job in `?run=`.
  const asked = runId ?? search.get('run');
  return (
    <div className="ui-page ui-page--narrow">
      <RunView key={asked ?? key} projectId={id!} asked={asked} page />
    </div>
  );
}
