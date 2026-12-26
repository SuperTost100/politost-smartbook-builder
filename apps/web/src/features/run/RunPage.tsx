import { useParams, useSearchParams } from 'react-router-dom';
import { useDocumentTitle } from '../../lib/hooks';
import { RunView } from './RunView';

export default function RunPage() {
  const { id } = useParams();
  // "Open run" after a fix names its run, which is not always the newest one: a fix can join a run that was already going.
  const asked = useSearchParams()[0].get('run');
  useDocumentTitle('Run');
  return (
    <div className="ui-page ui-page--narrow">
      <h1 className="ui-screen-title">Run</h1>
      <RunView key={asked} projectId={id!} asked={asked} />
    </div>
  );
}
